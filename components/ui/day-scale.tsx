import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { dockSpring } from '@/constants/motion';
import { ClockType, Radius, Spacing, getAppColors, withAlpha } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useMaterialPreferences } from '@/providers/material-preferences';
import type { Alarm } from '@/types/alarm';

// Wide enough for "NOW" at the capped text size; the label is centered over the needle.
const NOW_LABEL_WIDTH = 40;

export type DayScaleEventStatus = 'completed' | 'missed' | 'upcoming' | 'ringing';

export type DayScaleEvent = {
  id: string;
  alarmId: string;
  minutesOfDay: number;
  status: DayScaleEventStatus;
};

type DayScaleProps = {
  activeAlarm?: Alarm | null;
  /** @deprecated Prefer `activeAlarm`. Supported for backwards compatibility. */
  alarm?: Alarm | null;
  events?: DayScaleEvent[];
  isEmptyPreview?: boolean;
  isLive?: boolean;
  now?: Date;
};

const MINUTES_PER_DAY = 1440;
const DIVISIONS = Array.from({ length: 49 }, (_, index) => index);
const HOUR_LABELS = ['00', '06', '12', '18', '24'] as const;

function clampRatio(value: number) {
  return Math.max(0, Math.min(1, value));
}

function getMinutesOfDay(date: Date) {
  return date.getHours() * 60 + date.getMinutes();
}

function getAlarmMinutesOfDay(alarm: Alarm | null) {
  if (!alarm) {
    return null;
  }

  const scheduled = alarm.scheduledFor ? new Date(alarm.scheduledFor) : null;
  if (scheduled && Number.isFinite(scheduled.getTime())) {
    return getMinutesOfDay(scheduled);
  }

  return alarm.hour * 60 + alarm.minute;
}

function isAlarmOnFutureLocalDay(alarm: Alarm | null, now: Date) {
  if (!alarm?.scheduledFor) {
    return false;
  }

  const scheduled = new Date(alarm.scheduledFor);
  if (Number.isNaN(scheduled.getTime())) {
    return false;
  }

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(
    scheduled.getFullYear(),
    scheduled.getMonth(),
    scheduled.getDate()
  ).getTime();

  return startOfTarget > startOfToday;
}

export function DayScale({
  activeAlarm,
  alarm,
  events = [],
  isEmptyPreview = false,
  isLive = false,
  now,
}: DayScaleProps) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const [trackWidth, setTrackWidth] = useState(0);

  const focusedAlarm = activeAlarm !== undefined ? activeAlarm : (alarm ?? null);
  const currentTime = useMemo(() => now ?? new Date(), [now]);
  const nowMinutes = getMinutesOfDay(currentTime);
  const nowRatio = clampRatio(nowMinutes / MINUTES_PER_DAY);

  const targetMinutes = getAlarmMinutesOfDay(focusedAlarm);
  const targetRatio = targetMinutes !== null ? clampRatio(targetMinutes / MINUTES_PER_DAY) : null;
  const wrapsMidnight = useMemo(() => {
    if (!focusedAlarm || targetMinutes === null || isLive) {
      return false;
    }
    if (isAlarmOnFutureLocalDay(focusedAlarm, currentTime)) {
      return true;
    }
    return targetMinutes < nowMinutes;
  }, [currentTime, focusedAlarm, isLive, nowMinutes, targetMinutes]);

  const showSpan = Boolean(focusedAlarm && focusedAlarm.isActive && targetRatio !== null);
  const needleX = useSharedValue(0);
  const needleVisible = useSharedValue(targetRatio !== null ? 1 : 0);
  const nowPulse = useSharedValue(0);

  const handleTrackLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setTrackWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    }
  }, []);

  useEffect(() => {
    if (trackWidth <= 0 || targetRatio === null) {
      needleVisible.set(0);
      return;
    }

    const nextX = targetRatio * trackWidth;
    const wasHidden = needleVisible.get() === 0;
    needleVisible.set(1);

    if (reduceMotion || wasHidden) {
      needleX.set(nextX);
    } else {
      needleX.set(withSpring(nextX, dockSpring));
    }
  }, [needleVisible, needleX, reduceMotion, targetRatio, trackWidth]);

  useEffect(() => {
    cancelAnimation(nowPulse);
    if (reduceMotion) {
      nowPulse.set(0);
      return;
    }

    nowPulse.set(
      withRepeat(
        withSequence(
          withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.sin) }),
          withTiming(0, { duration: 1500, easing: Easing.inOut(Easing.sin) })
        ),
        -1,
        false
      )
    );

    return () => cancelAnimation(nowPulse);
  }, [nowPulse, reduceMotion]);

  const focusedNeedleStyle = useAnimatedStyle(() => ({
    opacity: needleVisible.get(),
    transform: [{ translateX: needleX.get() - 5 }],
  }));

  const nowHaloStyle = useAnimatedStyle(() => {
    if (reduceMotion) {
      return { opacity: 0, transform: [{ scale: 1 }] };
    }

    const p = nowPulse.get();
    return {
      opacity: interpolate(p, [0, 1], [0.18, 0.56]),
      transform: [{ scale: interpolate(p, [0, 1], [0.95, 1.85]) }],
    };
  });

  const nowX = trackWidth * nowRatio;
  const nowLabelOffset = Math.max(0, Math.min(Math.max(0, trackWidth - NOW_LABEL_WIDTH), nowX - NOW_LABEL_WIDTH / 2));
  const needleAccent = isLive ? colors.warning : colors.primary;

  // Render spans between Now and focused next checkpoint
  const spanSegments = useMemo(() => {
    if (!showSpan || trackWidth <= 0 || targetRatio === null) {
      return [] as { key: string; left: number; width: number; leadingFade: boolean }[];
    }

    const targetX = targetRatio * trackWidth;

    if (isLive) {
      const start = Math.min(nowX, targetX);
      const width = Math.max(12, Math.abs(nowX - targetX));
      const clampedLeft = Math.max(0, Math.min(trackWidth - width, start));
      return [{ key: 'live', left: clampedLeft, width, leadingFade: false }];
    }

    if (wrapsMidnight) {
      const firstWidth = Math.max(2, trackWidth - nowX);
      const secondWidth = Math.max(2, targetX);
      return [
        { key: 'wrap-tail', left: nowX, width: firstWidth, leadingFade: true },
        { key: 'wrap-head', left: 0, width: secondWidth, leadingFade: false },
      ];
    }

    const width = Math.max(2, targetX - nowX);
    return [{ key: 'same-day', left: nowX, width, leadingFade: true }];
  }, [isLive, nowX, showSpan, targetRatio, trackWidth, wrapsMidnight]);

  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.scale}>
      {/* Subtle NOW floating indicator caption */}
      <View style={styles.nowCaptionRow}>
        {trackWidth > 0 ? (
          <View style={[styles.nowCaptionWrap, { transform: [{ translateX: nowLabelOffset }] }]}>
            <Text maxFontSizeMultiplier={1.2} numberOfLines={1} style={[styles.nowCaption, { color: colors.textSoft }]}>
              NOW
            </Text>
          </View>
        ) : null}
      </View>

      {/* Main 24-hour ruler horizon */}
      <View onLayout={handleTrackLayout} style={styles.rulerStage}>
        {/* Hairline baseline */}
        <View style={[styles.baseline, { backgroundColor: colors.line }]} />

        {/* Warm translucent terracotta time-to-next span */}
        {spanSegments.map((segment) => (
          <View
            key={segment.key}
            style={[
              styles.spanSegment,
              {
                left: segment.left,
                width: segment.width,
              },
            ]}>
            <LinearGradient
              colors={
                isLive
                  ? [withAlpha(colors.warning, '38'), withAlpha(colors.primary, '2E')]
                  : segment.leadingFade
                    ? [withAlpha(colors.primary, '12'), withAlpha(colors.primary, '3C')]
                    : [withAlpha(colors.primary, '24'), withAlpha(colors.primary, '40')]
              }
              end={{ x: 1, y: 0.5 }}
              start={{ x: 0, y: 0.5 }}
              style={StyleSheet.absoluteFillObject}
            />
            <View
              style={[
                styles.spanTopEdge,
                { backgroundColor: withAlpha(needleAccent, '88') },
              ]}
            />
          </View>
        ))}

        {/* Ruler ticks (every 30 minutes across 24 hours) */}
        <View style={styles.ticksRow}>
          {DIVISIONS.map((index) => {
            const isQuarter = index % 12 === 0;
            const isHour = index % 2 === 0;
            return (
              <View
                key={index}
                style={[
                  styles.tick,
                  {
                    backgroundColor: isQuarter
                      ? colors.borderStrong
                      : isHour
                        ? withAlpha(colors.borderStrong, 'B3')
                        : withAlpha(colors.borderStrong, '66'),
                    height: isQuarter ? 12 : isHour ? 7 : 4,
                  },
                ]}
              />
            );
          })}
        </View>

        {/* Empty-state subtle horizon preview markers */}
        {isEmptyPreview && trackWidth > 0 ? (
          <>
            {[7.5 * 60, 21 * 60].map((previewMin) => {
              const previewX = (previewMin / MINUTES_PER_DAY) * trackWidth;
              return (
                <View
                  key={previewMin}
                  style={[
                    styles.previewGhostTick,
                    {
                      backgroundColor: withAlpha(colors.primary, '4D'),
                      transform: [{ translateX: previewX - 1 }],
                    },
                  ]}
                />
              );
            })}
          </>
        ) : null}

        {/* Today's checkpoint status markers */}
        {trackWidth > 0
          ? events.map((event) => {
              const isHighlighted =
                focusedAlarm &&
                event.alarmId === focusedAlarm.id &&
                (event.status === 'upcoming' || event.status === 'ringing');
              if (isHighlighted) {
                return null;
              }

              const eventX = clampRatio(event.minutesOfDay / MINUTES_PER_DAY) * trackWidth;

              if (event.status === 'completed' || event.status === 'missed') {
                const dotColor =
                  event.status === 'completed'
                    ? colors.success
                    : withAlpha(colors.danger, 'CC');
                return (
                  <View
                    key={event.id}
                    style={[
                      styles.statusDotOuter,
                      {
                        backgroundColor: colors.card,
                        transform: [{ translateX: eventX - 5 }],
                      },
                    ]}>
                    <View style={[styles.statusDot, { backgroundColor: dotColor }]} />
                  </View>
                );
              }

              return (
                <View
                  key={event.id}
                  style={[
                    styles.upcomingMarker,
                    {
                      backgroundColor:
                        event.status === 'ringing'
                          ? colors.warning
                          : withAlpha(colors.primary, 'A6'),
                      transform: [{ translateX: eventX - 1 }],
                    },
                  ]}
                />
              );
            })
          : null}

        {/* Crisp "Now" indicator needle with soft pulse */}
        {trackWidth > 0 ? (
          <View style={[styles.nowMarkerWrap, { transform: [{ translateX: nowX - 6 }] }]}>
            <View style={styles.nowCapStage}>
              <Animated.View
                style={[
                  styles.nowHalo,
                  { backgroundColor: withAlpha(colors.text, '36') },
                  nowHaloStyle,
                ]}
              />
              <View
                style={[
                  styles.nowDot,
                  {
                    backgroundColor: colors.text,
                    borderColor: colors.card,
                  },
                ]}
              />
            </View>
            <View style={[styles.nowStem, { backgroundColor: withAlpha(colors.text, 'B0') }]} />
          </View>
        ) : null}

        {/* Highlighted checkpoint primary needle (springs smoothly on focus change) */}
        {trackWidth > 0 && targetRatio !== null ? (
          <Animated.View style={[styles.focusedNeedleWrap, focusedNeedleStyle]}>
            <View
              style={[
                styles.focusedNeedleCap,
                {
                  backgroundColor: needleAccent,
                  borderColor: colors.card,
                },
              ]}
            />
            <View style={[styles.focusedNeedleStem, { backgroundColor: needleAccent }]} />
          </Animated.View>
        ) : null}
      </View>

      {/* Hour labels (11px tabular numerals) */}
      <View style={styles.labelsRow}>
        {HOUR_LABELS.map((label) => (
          <Text key={label} maxFontSizeMultiplier={1.2} style={[styles.label, { color: colors.textSoft }]}>
            {label}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scale: {
    gap: 4,
    marginTop: Spacing.md,
  },
  nowCaptionRow: {
    height: 12,
    position: 'relative',
    width: '100%',
  },
  nowCaptionWrap: {
    alignItems: 'center',
    position: 'absolute',
    top: 0,
    width: NOW_LABEL_WIDTH,
  },
  nowCaption: {
    ...ClockType,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
    lineHeight: 11,
  },
  rulerStage: {
    height: 24,
    justifyContent: 'flex-end',
    position: 'relative',
    width: '100%',
  },
  baseline: {
    bottom: 0,
    height: StyleSheet.hairlineWidth,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  spanSegment: {
    borderRadius: 3,
    bottom: 0,
    height: 14,
    overflow: 'hidden',
    position: 'absolute',
  },
  spanTopEdge: {
    height: 1.5,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  ticksRow: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    height: 14,
    justifyContent: 'space-between',
    width: '100%',
  },
  tick: {
    borderRadius: 1,
    width: 1,
  },
  previewGhostTick: {
    borderRadius: 1.5,
    bottom: 0,
    height: 14,
    position: 'absolute',
    width: 2,
  },
  statusDotOuter: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    bottom: 3,
    height: 10,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    width: 10,
  },
  statusDot: {
    borderRadius: Radius.pill,
    height: 6,
    width: 6,
  },
  upcomingMarker: {
    borderRadius: 1.5,
    bottom: 0,
    height: 13,
    left: 0,
    position: 'absolute',
    width: 2,
  },
  nowMarkerWrap: {
    alignItems: 'center',
    bottom: 0,
    height: 21,
    justifyContent: 'flex-end',
    left: 0,
    position: 'absolute',
    width: 12,
  },
  nowCapStage: {
    alignItems: 'center',
    height: 8,
    justifyContent: 'center',
    marginBottom: -1,
    width: 8,
  },
  nowHalo: {
    borderRadius: Radius.pill,
    height: 8,
    position: 'absolute',
    width: 8,
  },
  nowDot: {
    borderRadius: Radius.pill,
    borderWidth: 1.5,
    height: 7,
    width: 7,
  },
  nowStem: {
    borderRadius: 1,
    height: 14,
    width: 1.5,
  },
  focusedNeedleWrap: {
    alignItems: 'center',
    bottom: 0,
    height: 24,
    justifyContent: 'flex-end',
    left: 0,
    position: 'absolute',
    width: 10,
  },
  focusedNeedleCap: {
    borderRadius: Radius.pill,
    borderWidth: 1.5,
    height: 8,
    marginBottom: -2,
    width: 8,
  },
  focusedNeedleStem: {
    borderRadius: 1.5,
    height: 18,
    width: 3,
  },
  labelsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  label: {
    ...ClockType,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
});
