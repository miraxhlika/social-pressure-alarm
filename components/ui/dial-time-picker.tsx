import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { RollingClock } from '@/components/ui/clock-text';
import { RadialMark } from '@/components/ui/day-dial';
import { settleTiming } from '@/constants/motion';
import { AppColors, Numerals, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { getDialAngle, isNightMinute } from '@/lib/day-scale-plan';
import { haptics } from '@/lib/haptics';
import { useMaterialPreferences } from '@/providers/material-preferences';

type DialTimePickerProps = {
  onChange: (value: Date) => void;
  size: number;
  value: Date;
};

const MINUTES_PER_DAY = 1440;
/** A finger cannot hold a single minute on a 24-hour dial. The wheel below does the fine setting. */
const SNAP = 5;
const TRACK = Array.from({ length: 96 }, (_, index) => index * 15);
const HOURS = [0, 3, 6, 9, 12, 15, 18, 21] as const;

function toMinutes(date: Date) {
  return date.getHours() * 60 + date.getMinutes();
}

/**
 * Set a time the way you set a watch: take the hand and turn it. It is hidden from screen readers
 * because the native wheel beside it offers the same value with full support.
 */
export function DialTimePicker({ onChange, size, value }: DialTimePickerProps) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const minutes = toMinutes(value);
  const radius = size / 2 - 4;
  const [isTurning, setIsTurning] = useState(false);
  const turn = useSharedValue(getDialAngle(minutes));
  const held = useSharedValue(false);
  const lastStep = useSharedValue(minutes);

  useEffect(() => {
    if (held.get()) return;
    lastStep.set(minutes);
    const current = turn.get();
    const target = getDialAngle(minutes);
    // Go the short way round, so a nudge on the wheel is a nudge of the hand.
    const nearest = current + ((((target - current) % 360) + 540) % 360) - 180;
    turn.set(reduceMotion ? nearest : withTiming(nearest, settleTiming));
  }, [held, lastStep, minutes, reduceMotion, turn]);

  const handleStep = useCallback(
    (next: number) => {
      if (next % 15 === 0) haptics.selection();
      const date = new Date(value);
      date.setHours(Math.floor(next / 60), next % 60, 0, 0);
      onChange(date);
    },
    [onChange, value]
  );

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onBegin((event) => {
          held.set(true);
          scheduleOnRN(setIsTurning, true);
          const x = event.x - size / 2;
          const y = event.y - size / 2;
          turn.set((Math.atan2(y, x) * 180) / Math.PI + 90);
        })
        .onUpdate((event) => {
          const x = event.x - size / 2;
          const y = event.y - size / 2;
          // Too close to the centre for an angle to mean anything.
          if (x * x + y * y < 400) return;
          const angle = (Math.atan2(y, x) * 180) / Math.PI + 90;
          turn.set(angle);
          const raw = (((angle + 180) / 360) * MINUTES_PER_DAY + MINUTES_PER_DAY) % MINUTES_PER_DAY;
          const step = (Math.round(raw / SNAP) * SNAP) % MINUTES_PER_DAY;
          if (step !== lastStep.get()) {
            lastStep.set(step);
            scheduleOnRN(handleStep, step);
          }
        })
        .onFinalize((event) => {
          const x = event.x - size / 2;
          const y = event.y - size / 2;
          if (x * x + y * y >= 400) {
            const angle = (Math.atan2(y, x) * 180) / Math.PI + 90;
            const raw = (((angle + 180) / 360) * MINUTES_PER_DAY + MINUTES_PER_DAY) % MINUTES_PER_DAY;
            const step = (Math.round(raw / SNAP) * SNAP) % MINUTES_PER_DAY;
            turn.set((step / MINUTES_PER_DAY) * 360 + 180);
            if (step !== lastStep.get()) {
              lastStep.set(step);
              scheduleOnRN(handleStep, step);
            }
          }
          held.set(false);
          scheduleOnRN(setIsTurning, false);
        }),
    [handleStep, held, lastStep, size, turn]
  );

  const handStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get()}deg` }] }));

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.dial, { height: size, width: size }]}>
        <Face colors={colors} radius={radius} size={size} />
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.hand, handStyle]}>
          <View
            style={[
              styles.grip,
              { backgroundColor: isTurning ? colors.accent : colors.elevated, borderColor: colors.accent, top: 18 },
            ]}
          />
          <View style={[styles.tip, { backgroundColor: colors.accent, height: 20 }]} />
        </Animated.View>
        <View pointerEvents="none" style={styles.centre}>
          <RollingClock color={colors.text} maxFontScale={1} size={size * 0.2}>
            {value.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </RollingClock>
        </View>
      </View>
    </GestureDetector>
  );
}

const Face = memo(function Face({ colors, radius, size }: { colors: AppColors; radius: number; size: number }) {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {TRACK.map((tick) => {
        const isHour = tick % 60 === 0;
        const isPrinted = tick % 180 === 0;
        const isDot = !isHour && isNightMinute(tick);
        return (
          <RadialMark
            angle={getDialAngle(tick)}
            color={isPrinted ? colors.text : isHour ? colors.trackStrong : colors.track}
            key={tick}
            length={isDot ? 2 : isPrinted ? 13 : isHour ? 9 : 5}
            radius={radius}
            size={size}
            width={isDot ? 2 : 1.25}
          />
        );
      })}
      {HOURS.map((hour) => {
        const turn = ((getDialAngle(hour * 60) - 90) * Math.PI) / 180;
        const reach = radius - 56;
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
    </View>
  );
});

const styles = StyleSheet.create({
  dial: { alignSelf: 'center', direction: 'ltr' },
  centre: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  hand: { alignItems: 'center' },
  tip: { borderRadius: 1.25, position: 'absolute', top: 0, width: 2.5 },
  grip: { borderRadius: 13, borderWidth: 2.5, height: 26, position: 'absolute', width: 26 },
  hour: { fontFamily: Numerals.medium, fontSize: 14, lineHeight: 20, position: 'absolute', textAlign: 'center', width: 32 },
});
