import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { splashDialFadeDuration, splashRevealTiming } from '@/constants/motion';

/**
 * The bare face behind the splash screen's dial. The native splash fades onto it, and then it fades to
 * show the first screen. Touches pass through, so it never holds up a check-in.
 */
export function SplashCover({ color }: { color: string }) {
  const [isDone, setIsDone] = useState(false);
  const opacity = useSharedValue(1);

  useEffect(() => {
    opacity.set(
      withDelay(
        splashDialFadeDuration,
        withTiming(0, splashRevealTiming, (finished) => {
          if (finished) scheduleOnRN(setIsDone, true);
        })
      )
    );
  }, [opacity]);

  const coverStyle = useAnimatedStyle(() => ({ opacity: opacity.get() }));

  if (isDone) {
    return null;
  }

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: color }, coverStyle]}
    />
  );
}
