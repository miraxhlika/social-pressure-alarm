import { ReactNode, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { DialHand, RadialMark } from '@/components/ui/day-dial';
import { progressFillTiming } from '@/constants/motion';
import { getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useMaterialPreferences } from '@/providers/material-preferences';

const MARKS = 60;
const HAND_CLEARANCE = 7;
const tickTiming = { duration: 900, easing: Easing.bezier(0, 0, 1, 1) };

/** One mark of the inner ring. It fills with lume, like an index whose checkpoint is cleared. */
function StepMark({
  angle,
  color,
  isLit,
  radius,
  size,
  track,
}: {
  angle: number;
  color: string;
  isLit: boolean;
  radius: number;
  size: number;
  track: string;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const target = isLit ? 1 : 0;
  const light = useSharedValue(target);

  useEffect(() => {
    light.set(reduceMotion ? target : withTiming(target, progressFillTiming));
  }, [light, reduceMotion, target]);

  const lightStyle = useAnimatedStyle(() => ({ opacity: light.get() }));
  const length = size * 0.042;

  return (
    <>
      <RadialMark angle={angle} color={track} length={length} radius={radius} size={size} width={1.25} />
      <Animated.View style={[StyleSheet.absoluteFill, lightStyle]}>
        <RadialMark angle={angle} color={color} length={length} radius={radius} size={size} width={size * 0.0145} />
      </Animated.View>
    </>
  );
}

/** The check-in window as a dial. The lit part is the time left, and the hand eats into it. */
export function CountdownDial({
  children,
  color,
  /** 1 when the window opens, 0 when it closes. */
  remaining,
  size,
  steps,
}: {
  children?: ReactNode;
  color: string;
  remaining: number;
  size: number;
  /** Adds an inner ring with a mark for each step, lit as they are walked. */
  steps?: { count: number; goal: number };
}) {
  const colors = getAppColors(useColorScheme());
  const radius = size / 2 - 8;
  const elapsed = Math.max(0, Math.min(1, 1 - remaining));

  return (
    <View style={{ height: size, width: size }}>
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={StyleSheet.absoluteFill}>
        {Array.from({ length: MARKS }, (_, index) => {
          const isLit = index / MARKS >= elapsed;
          const isMajor = index % 5 === 0;
          // The hand stands in for the mark it covers, so the two never sit side by side.
          const gap = Math.abs(index / MARKS - elapsed);
          if (Math.min(gap, 1 - gap) * 2 * Math.PI * radius < HAND_CLEARANCE) return null;
          return (
            <RadialMark
              angle={(index / MARKS) * 360}
              color={isLit ? color : colors.track}
              key={index}
              length={isMajor ? 18 : 11}
              radius={radius}
              size={size}
              width={isLit ? 3 : 1.25}
            />
          );
        })}
        {steps
          ? Array.from({ length: steps.goal }, (_, index) => (
              <StepMark
                angle={(index / steps.goal) * 360}
                color={colors.signal}
                isLit={index < steps.count}
                key={index}
                radius={radius - 18 - size * 0.065}
                size={size}
                track={colors.track}
              />
            ))
          : null}
        {/* Shorter next to the inner ring, so it never reaches into it. */}
        <DialHand
          angle={elapsed * 360}
          color={color}
          length={Math.min(44, size * (steps ? 0.072 : 0.125))}
          radius={radius}
          size={size}
          timing={tickTiming}
        />
      </View>
      <View style={styles.centre}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center', flex: 1, justifyContent: 'center' },
});
