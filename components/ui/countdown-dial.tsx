import { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Easing } from 'react-native-reanimated';

import { DialHand, RadialMark } from '@/components/ui/day-dial';
import { getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

const MARKS = 60;
const HAND_CLEARANCE = 7;
const tickTiming = { duration: 900, easing: Easing.bezier(0, 0, 1, 1) };

/** The check-in window as a dial. The lit part is the time left, and the hand eats into it. */
export function CountdownDial({
  children,
  color,
  /** 1 when the window opens, 0 when it closes. */
  remaining,
  size,
}: {
  children?: ReactNode;
  color: string;
  remaining: number;
  size: number;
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
        <DialHand angle={elapsed * 360} color={color} length={Math.min(44, size * 0.125)} radius={radius} size={size} timing={tickTiming} />
      </View>
      <View style={styles.centre}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  centre: { alignItems: 'center', flex: 1, justifyContent: 'center' },
});
