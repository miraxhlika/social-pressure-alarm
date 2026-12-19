import { memo, ReactNode, useEffect, useState } from 'react';
import {
  GestureResponderEvent,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
  type ViewInstance,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import { PlotStatus } from '@/components/ui/plot';
import { handTiming, plotTiming, pressInTiming, settleTiming } from '@/constants/motion';
import { AppColors, Numerals, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  getDayScaleMinutes,
  getDialAngle,
  getDialMarks,
  isDayScaleTickActive,
  isNightMinute,
  isWithinLitSpan,
} from '@/lib/day-scale-plan';
import { useMaterialPreferences } from '@/providers/material-preferences';
import type { Alarm } from '@/types/alarm';

export type DayDialEventStatus = 'completed' | 'missed' | 'upcoming' | 'ringing';

export type DayDialEvent = {
  id: string;
  alarmId: string;
  minutesOfDay: number;
  status: DayDialEventStatus;
  /** Holds the lume back on a cleared mark, so several can light one after another. */
  chargeDelayMs?: number;
};

type DayDialProps = {
  /** Read out for the whole face when it can be pressed. */
  accessibilityHint?: string;
  accessibilityLabel?: string;
  /** The checkpoint the dial is about. The track is lit from now until it is due. */
  alarm?: Alarm | null;
  children?: ReactNode;
  dialRef?: React.Ref<ViewInstance>;
  handSweep?: typeof handTiming;
  events?: DayDialEvent[];
  /** The event this screen is about. Its mark is drawn larger. */
  focusId?: string;
  isLive?: boolean;
  now?: Date;
  /** Pressing the rim next to a mark picks out that checkpoint. */
  onMarkPress?: (alarmId: string, minutesOfDay: number) => void;
  onPress?: () => void;
  /** The mark picked out on the rim, if it is not the next one. */
  selected?: { alarmId: string; minutesOfDay: number } | null;
  size: number;
  style?: StyleProp<ViewStyle>;
};

const MINUTES_PER_DAY = 1440;
const STEP = 15;
const TRACK = Array.from({ length: MINUTES_PER_DAY / STEP }, (_, index) => index * STEP);
const HOURS = [0, 6, 12, 18] as const;
/** Room outside the track for the checkpoint marks. */
const RIM = 20;
/** Marks closer to the hand than this are left out. */
const HAND_CLEARANCE = 5.9;
/** How far in from the edge a press still belongs to the rim, and how far round it reaches for a mark. */
const RIM_TOUCH = 46;
const MARK_TOUCH_MINUTES = 40;

const PLOT_STATUS: Record<DayDialEventStatus, PlotStatus> = {
  completed: 'cleared',
  missed: 'missed',
  ringing: 'live',
  upcoming: 'upcoming',
};

function getMinutesOfDay(date: Date) {
  return date.getHours() * 60 + date.getMinutes();
}

/** The short way round the dial between two times. */
function getMinutesApart(left: number, right: number) {
  const gap = Math.abs(left - right) % MINUTES_PER_DAY;
  return Math.min(gap, MINUTES_PER_DAY - gap);
}

function isOnLaterDay(alarm: Alarm | null | undefined, now: Date) {
  const scheduled = alarm?.scheduledFor ? new Date(alarm.scheduledFor) : null;
  return Boolean(
    scheduled && scheduled.getTime() > now.getTime() && scheduled.toDateString() !== now.toDateString()
  );
}

/**
 * The whole day on one face, read like a 24-hour watch with a single hand. Noon is at the top and
 * midnight at the bottom, so the hand follows the sun. Daytime quarter hours are printed as lines and
 * night ones as dots. Checkpoints sit on the rim, and what is left until the next one is lit.
 *
 * Everything on it is also written out in text nearby, so it is hidden from screen readers.
 */
export function DayDial({
  accessibilityHint,
  accessibilityLabel,
  alarm,
  children,
  dialRef,
  events = [],
  focusId,
  handSweep,
  isLive = false,
  now,
  onMarkPress,
  onPress,
  selected,
  size,
  style,
}: DayDialProps) {
  const colors = getAppColors(useColorScheme());
  const [localTime, setLocalTime] = useState(() => new Date());
  useEffect(() => {
    if (now) return;
    const timer = setInterval(() => setLocalTime(new Date()), 15000);
    return () => clearInterval(timer);
  }, [now]);

  const currentTime = now ?? localTime;
  const nowMinutes = getMinutesOfDay(currentTime);
  const targetMinutes = getDayScaleMinutes(alarm ?? null, currentTime, isLive);
  const isResolved = !alarm?.isActive && events.some((event) => event.alarmId === alarm?.id);
  const showSpan =
    Boolean(alarm?.isActive) &&
    targetMinutes !== null &&
    (isLive || isWithinLitSpan(nowMinutes, targetMinutes));
  const laterDay = isOnLaterDay(alarm, currentTime);
  // Below this size only the hours are printed, as on a subsidiary dial.
  const isSmall = size < 220;
  const radius = size / 2 - (isSmall ? 14 : RIM);
  const track = (isSmall ? TRACK.filter((minutes) => minutes % 60 === 0) : TRACK).filter(
    // The hand stands in for the mark it covers. Drawn together, the two never quite line up.
    (minutes) => (getMinutesApart(minutes, nowMinutes) / MINUTES_PER_DAY) * 2 * Math.PI * radius > HAND_CLEARANCE
  );

  const isTarget = (event: DayDialEvent) =>
    targetMinutes !== null &&
    event.alarmId === alarm?.id &&
    (event.status === 'upcoming' || event.status === 'ringing');
  const shown = events.filter((event) => !isTarget(event));
  if (alarm && targetMinutes !== null && !isResolved) {
    shown.push({
      id: 'target',
      alarmId: alarm.id,
      minutesOfDay: targetMinutes,
      status: isLive ? 'ringing' : 'upcoming',
    });
  }
  const marks = getDialMarks(shown).map((event) => ({
    id: event.id,
    alarmId: event.alarmId,
    chargeDelayMs: event.chargeDelayMs,
    minutes: event.minutesOfDay,
    status: PLOT_STATUS[event.status],
  }));

  // The mark this face is about right now stands a little taller than the rest.
  const isRaised = (mark: (typeof marks)[number]) =>
    selected
      ? mark.alarmId === selected.alarmId && mark.minutes === selected.minutesOfDay
      : mark.id === 'target';

  const pressure = useSharedValue(0);
  const centreStyle = useAnimatedStyle(() => ({ opacity: 1 - pressure.get() * 0.45 }));

  const handlePress = (event: GestureResponderEvent) => {
    const x = event.nativeEvent.locationX - size / 2;
    const y = event.nativeEvent.locationY - size / 2;

    if (onMarkPress && Math.hypot(x, y) > size / 2 - RIM_TOUCH) {
      // Noon is at the top, and a full turn is a day.
      const pressed = ((Math.atan2(x, -y) / (2 * Math.PI)) * MINUTES_PER_DAY + MINUTES_PER_DAY * 1.5) % MINUTES_PER_DAY;
      const nearest = [...marks].sort(
        (left, right) => getMinutesApart(left.minutes, pressed) - getMinutesApart(right.minutes, pressed)
      )[0];
      if (nearest && getMinutesApart(nearest.minutes, pressed) <= MARK_TOUCH_MINUTES) {
        onMarkPress(nearest.alarmId, nearest.minutes);
        return;
      }
    }

    onPress?.();
  };

  return (
    <View collapsable={false} ref={dialRef} style={[{ height: size, width: size }, styles.dial, style]}>
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={StyleSheet.absoluteFill}>
        {track.map((minutes) => (
          <TrackMark
            colors={colors}
            key={minutes}
            lit={
              showSpan && targetMinutes !== null && isDayScaleTickActive(minutes, nowMinutes, targetMinutes, isLive, laterDay)
                ? isLive ? colors.warning : colors.accent
                : undefined
            }
            minutes={minutes}
            radius={radius}
            size={size}
          />
        ))}
        {(isSmall ? [] : HOURS).map((hour) => {
          // The hand passes over the printed hours, so step the number it would cover out of the way.
          if (getMinutesApart(nowMinutes, hour * 60) < 42) return null;
          const turn = ((getDialAngle(hour * 60) - 90) * Math.PI) / 180;
          const reach = radius - 31;
          return (
            <Text
              allowFontScaling={false}
              key={hour}
              style={[
                styles.hour,
                {
                  color: colors.textSoft,
                  left: size / 2 + Math.cos(turn) * reach - 16,
                  top: size / 2 + Math.sin(turn) * reach - 10,
                },
              ]}>
              {String(hour).padStart(2, '0')}
            </Text>
          );
        })}
        {marks.map((mark) => (
          <RimPlot
            chargeDelayMs={mark.chargeDelayMs}
            colors={colors}
            key={mark.id}
            minutes={mark.minutes}
            radius={radius}
            scale={mark.id === focusId ? 1.7 : isRaised(mark) ? 1.3 : 1}
            size={size}
            status={mark.status}
          />
        ))}
        <DialHand angle={getDialAngle(nowMinutes)} color={colors.accent} length={isSmall ? size * 0.2 : undefined} radius={radius} size={size} timing={handSweep} />
      </View>
      {children ? (
        <Animated.View
          accessibilityElementsHidden={Boolean(onPress)}
          importantForAccessibility={onPress ? 'no-hide-descendants' : 'auto'}
          pointerEvents={onPress ? 'none' : 'auto'}
          style={[styles.centre, centreStyle]}>
          {children}
        </Animated.View>
      ) : null}
      {onPress ? (
        <Pressable
          accessibilityHint={accessibilityHint}
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="button"
          onPress={handlePress}
          onPressIn={() => pressure.set(withTiming(1, pressInTiming))}
          onPressOut={() => pressure.set(withTiming(0, settleTiming))}
          style={[StyleSheet.absoluteFill, { borderRadius: size / 2 }]}
        />
      ) : null}
    </View>
  );
}

const TrackMark = memo(function TrackMark({
  colors,
  lit,
  minutes,
  radius,
  size,
}: {
  colors: AppColors;
  lit?: string;
  minutes: number;
  radius: number;
  size: number;
}) {
  const isQuarterDay = minutes % 360 === 0;
  const isHour = minutes % 60 === 0;
  const isDot = !isHour && isNightMinute(minutes);
  // Lit marks are cut to nearly one height, so what is left reads as a band and not as coloured ticks.
  const length = isDot ? (lit ? 3.5 : 2) : isQuarterDay ? 15 : isHour ? (lit ? 11 : 10) : lit ? 9 : 5.5;
  const width = isDot ? (lit ? 3.5 : 2) : lit ? 2.5 : 1.25;

  return (
    <RadialMark
      angle={getDialAngle(minutes)}
      color={lit ?? (isQuarterDay ? colors.text : isHour ? colors.trackStrong : colors.track)}
      length={length}
      radius={radius - (isDot ? 1.5 : 0)}
      size={size}
      width={width}
    />
  );
});

/** One printed mark, its outer end on `radius`. */
export function RadialMark({
  angle,
  color,
  length,
  radius,
  size,
  width,
}: {
  angle: number;
  color: string;
  length: number;
  radius: number;
  size: number;
  width: number;
}) {
  return (
    <View
      style={{
        backgroundColor: color,
        borderRadius: width / 2,
        height: length,
        left: size / 2 - width / 2,
        position: 'absolute',
        top: size / 2 - length / 2,
        transform: [{ rotate: `${angle}deg` }, { translateY: -(radius - length / 2) }],
        width,
      }}
    />
  );
}

function RimPlot({
  chargeDelayMs = 0,
  colors,
  minutes,
  radius,
  scale,
  size,
  status,
}: {
  chargeDelayMs?: number;
  colors: AppColors;
  minutes: number;
  radius: number;
  scale: number;
  size: number;
  status: PlotStatus;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const isMissed = status === 'missed';
  const height = (isMissed ? 3 : 13) * scale;
  const width = (isMissed ? 10 : 8) * scale;
  const corner = isMissed ? 1 : 2 * scale;
  const charge = useSharedValue(status === 'cleared' && !reduceMotion ? 0 : 1);

  useEffect(() => {
    if (reduceMotion || status !== 'cleared') {
      charge.set(1);
      return;
    }
    charge.set(0);
    charge.set(withDelay(chargeDelayMs, withTiming(1, plotTiming)));
  }, [charge, chargeDelayMs, reduceMotion, status]);

  const fillStyle = useAnimatedStyle(() => ({ opacity: charge.get() }));

  return (
    <View
      style={{
        height,
        left: size / 2 - width / 2,
        position: 'absolute',
        top: size / 2 - height / 2,
        transform: [{ rotate: `${getDialAngle(minutes)}deg` }, { translateY: -(radius + 5 + (13 * scale) / 2) }],
        width,
      }}>
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { borderRadius: corner },
          status === 'cleared' || isMissed || status === 'live' ? fillStyle : undefined,
          {
            backgroundColor:
              status === 'cleared' ? colors.lume : isMissed ? colors.danger : status === 'live' ? colors.warning : undefined,
          },
        ]}
      />
      {isMissed ? null : (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              borderColor:
                status === 'live' ? colors.warning : status === 'cleared' ? colors.lumeEdge : colors.indexEdge,
              borderRadius: corner,
              borderWidth: scale > 1.5 ? 2 : 1.5,
            },
          ]}
        />
      )}
    </View>
  );
}

/** The single hand. It only ever moves clockwise, and settles into place when the dial appears. */
export function DialHand({
  angle,
  color,
  length = 52,
  radius,
  size,
  timing = handTiming,
}: {
  angle: number;
  color: string;
  length?: number;
  radius: number;
  size: number;
  timing?: typeof handTiming;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const turn = useSharedValue(reduceMotion ? angle : angle - 14);

  useEffect(() => {
    if (reduceMotion) {
      turn.set(angle);
      return;
    }
    const current = turn.get();
    const ahead = angle + Math.ceil((current - angle) / 360 - 0.02) * 360;
    turn.set(withTiming(ahead, timing));
  }, [angle, reduceMotion, timing, turn]);

  const turnStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get()}deg` }] }));
  const ring = length < 40 ? 10 : 12;

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.hand, turnStyle]}>
      <View style={{ alignItems: 'center', height: length, top: size / 2 - radius - 4 }}>
        <View style={{ backgroundColor: color, borderRadius: 1.25, flex: 1, width: 2.5 }} />
        <View style={{ borderColor: color, borderRadius: ring / 2, borderWidth: 2.5, height: ring, marginTop: -0.5, width: ring }} />
      </View>
    </Animated.View>
  );
}

/** A time as a small watch: which part of the day it falls in, before you read the figures. */
export function TimeGlyph({ active = true, minutes, size = 34 }: { active?: boolean; minutes: number; size?: number }) {
  const colors = getAppColors(useColorScheme());
  const radius = size / 2;

  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ height: size, width: size }}>
      {Array.from({ length: 24 }, (_, hour) => (
        <RadialMark
          angle={hour * 15}
          color={hour % 6 === 0 ? colors.trackStrong : colors.track}
          key={hour}
          length={hour % 6 === 0 ? 4 : 2.5}
          radius={radius}
          size={size}
          width={1}
        />
      ))}
      <RadialMark
        angle={getDialAngle(minutes)}
        color={active ? colors.accent : colors.trackStrong}
        length={radius - 4}
        radius={radius}
        size={size}
        width={2.5}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  dial: { alignSelf: 'center', direction: 'ltr' },
  centre: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  hand: { alignItems: 'center' },
  hour: { fontFamily: Numerals.medium, fontSize: 14, lineHeight: 20, position: 'absolute', textAlign: 'center', width: 32 },
});
