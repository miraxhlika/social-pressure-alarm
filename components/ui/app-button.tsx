import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { pressInTiming, settleTiming } from '@/constants/motion';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Ionicons } from '@expo/vector-icons';
import { GestureResponderEvent, Pressable, StyleProp, StyleSheet, Text, TextStyle, ViewStyle } from 'react-native';

import { Fonts, getAppColors, Radius, Spacing, TextPresets } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** `signal` is the lit button. Use it only for checking in while the window is open. */
type AppButtonVariant = 'primary' | 'signal' | 'tonal' | 'secondary' | 'ghost' | 'danger';
type AppButtonSize = 'default' | 'compact';

type AppButtonProps = {
  accessibilityLabel?: string;
  maxFontSizeMultiplier?: number;
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  onPress: (event: GestureResponderEvent) => void;
  variant?: AppButtonVariant;
  size?: AppButtonSize;
  disabled?: boolean;
  haptic?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
};

function getVariantColors(variant: AppButtonVariant, colors: ReturnType<typeof getAppColors>) {
  switch (variant) {
    case 'signal':
      return { fill: colors.signal, label: colors.signalText };
    case 'tonal':
    case 'secondary':
      return { fill: colors.primarySurface, label: colors.text };
    case 'ghost':
      return { fill: 'transparent', label: colors.textSoft };
    case 'danger':
      return { fill: colors.dangerSurface, label: colors.danger };
    default:
      return { fill: colors.primary, label: colors.primaryText };
  }
}

export function AppButton({
  accessibilityLabel,
  maxFontSizeMultiplier,
  label,
  icon,
  onPress,
  variant = 'primary',
  size = 'default',
  disabled = false,
  haptic = true,
  style,
  textStyle,
}: AppButtonProps) {
  const colors = getAppColors(useColorScheme());
  const palette = getVariantColors(variant, colors);

  const { reduceMotion } = useMaterialPreferences();
  const pressure = useSharedValue(0);
  const feedback = useAnimatedStyle(() => ({
    opacity: disabled ? 0.4 : 1 - pressure.get() * 0.1,
    // A key travels down, it does not shrink away.
    transform: [
      { translateY: reduceMotion || disabled ? 0 : pressure.get() * 1 },
      { scale: reduceMotion || disabled ? 1 : 1 - pressure.get() * 0.012 },
    ],
  }));

  return (
    <AnimatedPressable
      android_ripple={{ color: colors.ring }}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => {
        if (haptic && !disabled) {
          if (variant === 'primary' || variant === 'signal' || variant === 'danger') {
            haptics.tap();
          } else {
            haptics.selection();
          }
        }
        pressure.set(reduceMotion ? 1 : withTiming(1, pressInTiming));
      }}
      onPressOut={() => pressure.set(reduceMotion ? 0 : withTiming(0, settleTiming))}
      style={[
        styles.base,
        size === 'compact' ? styles.compact : null,
        { backgroundColor: palette.fill },
        style,
        feedback,
      ]}>
      {icon ? (
        <Ionicons
          color={palette.label}
          name={icon}
          size={size === 'compact' ? 16 : 18}
        />
      ) : null}
      <Text maxFontSizeMultiplier={maxFontSizeMultiplier} style={[styles.label, size === 'compact' ? styles.compactLabel : null, { color: palette.label }, textStyle]}>
        {label}
      </Text>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    flexDirection: 'row',
    gap: Spacing.sm,
    flexShrink: 1,
    justifyContent: 'center',
    minHeight: 54,
    minWidth: 0,
    paddingHorizontal: Spacing.xl,
    paddingVertical: 14,
  },
  compact: {
    borderRadius: Radius.md,
    minHeight: 44,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
  },
  label: {
    ...TextPresets.label,
    flexShrink: 1,
    fontFamily: Fonts.sans,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 22,
    textAlign: 'center',
  },
  compactLabel: {
    fontSize: 15,
    lineHeight: 20,
  },
});
