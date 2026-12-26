import { useEffect } from 'react';
import { Image, StyleProp, StyleSheet, Text, TextStyle, View, ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  Keyframe,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { spinnerFadeTiming, spinnerTurnTiming } from '@/constants/motion';
import { Spacing, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useMaterialPreferences } from '@/providers/material-preferences';

/** How far the comet runs ahead of an even pace, then falls back, so it moves with some life. */
const SURGE_DEGREES = 32;

type SpinnerProps = {
  color?: string;
  size?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * The app's one sign that something is under way: a comet gliding round, its tail thinning into nothing.
 * On its own it is blue, like the dial's hand; on a filled button, pass the label's colour. With Reduce
 * Motion on it stays put and breathes. It is silent to screen readers, so whatever holds it has to say
 * what is happening.
 */
export function Spinner({ color, size = 20, style }: SpinnerProps) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const turn = useSharedValue(0);
  const fade = useSharedValue(1);

  useEffect(() => {
    turn.set(0);
    fade.set(1);
    if (reduceMotion) {
      // Reanimated would otherwise skip this too, and a still comet looks stuck.
      fade.set(withRepeat(withTiming(0.4, { ...spinnerFadeTiming, reduceMotion: ReduceMotion.Never }), -1, true, undefined, ReduceMotion.Never));
    } else {
      turn.set(withRepeat(withTiming(1, spinnerTurnTiming), -1));
    }

    return () => {
      cancelAnimation(turn);
      cancelAnimation(fade);
    };
  }, [fade, reduceMotion, turn]);

  // Two whole turns to each surge, so the loop has no seam.
  const cometStyle = useAnimatedStyle(() => ({
    opacity: fade.get(),
    transform: [{ rotate: `${turn.get() * 720 + SURGE_DEGREES * Math.sin(turn.get() * 2 * Math.PI)}deg` }],
  }));

  return (
    <Animated.View
      accessibilityElementsHidden
      entering={reduceMotion ? undefined : spinnerEntering}
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[{ height: size, width: size }, style]}>
      <Animated.View style={cometStyle}>
        <Image
          fadeDuration={0}
          source={require('@/assets/images/spinner.png')}
          style={{ height: size, tintColor: color ?? colors.accent, width: size }}
        />
      </Animated.View>
    </Animated.View>
  );
}

const spinnerEntering = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.6 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: Easing.out(Easing.cubic) },
}).duration(240);

/** A spinner with a few words, for waits that have no button or row to sit in. */
export function SpinnerText({
  label,
  maxFontSizeMultiplier,
  style,
  textStyle,
}: {
  label: string;
  maxFontSizeMultiplier?: number;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      accessible
      style={[styles.row, style]}>
      <Spinner size={16} />
      <Text maxFontSizeMultiplier={maxFontSizeMultiplier} style={[styles.text, { color: colors.textSoft }, textStyle]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  text: {
    flexShrink: 1,
  },
});
