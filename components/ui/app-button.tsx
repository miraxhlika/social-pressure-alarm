import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { pressInTiming, settleTiming } from '@/constants/motion';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { GlassMaterial } from '@/components/ui/glass-surface';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleProp, StyleSheet, Text, TextStyle, ViewStyle } from 'react-native';

import { Fonts, getAppColors, Radius, Spacing, TextPresets } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type AppButtonVariant = 'primary' | 'tonal' | 'secondary' | 'ghost' | 'danger';
type AppButtonSize = 'default' | 'compact';

type AppButtonProps = {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  variant?: AppButtonVariant;
  size?: AppButtonSize;
  disabled?: boolean;
  haptic?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
};

function getVariantStyles(variant: AppButtonVariant, colors: ReturnType<typeof getAppColors>) {
  switch (variant) {
    case 'tonal':
      return {
        container: {
          backgroundColor: 'transparent',
          borderColor: colors.ring,
        },
        label: {
          color: colors.primary,
        },
      };
    case 'secondary':
      return {
        container: {
          backgroundColor: 'transparent',
          borderColor: colors.line,
        },
        label: {
          color: colors.text,
        },
      };
    case 'ghost':
      return {
        container: {
          backgroundColor: 'transparent',
          borderColor: colors.line,
        },
        label: {
          color: colors.textSoft,
        },
      };
    case 'danger':
      return {
        container: {
          backgroundColor: colors.dangerSurface,
          borderColor: colors.danger,
        },
        label: {
          color: colors.danger,
        },
      };
    default:
      return {
        container: {
          backgroundColor: colors.primary,
          borderColor: colors.primaryStrong,
        },
        label: {
          color: colors.primaryText,
        },
      };
  }
}

export function AppButton({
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
  const variantStyles = getVariantStyles(variant, colors);

  const { reduceMotion } = useMaterialPreferences();
  const pressure = useSharedValue(0);
  const feedback = useAnimatedStyle(() => ({
    opacity: disabled ? 0.45 : 1 - pressure.get() * 0.12,
    transform: [{ scale: reduceMotion || disabled ? 1 : 1 - pressure.get() * 0.016 }],
  }));

  return (
    <AnimatedPressable
      android_ripple={{ color: colors.ring }}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => {
        if (haptic && !disabled) {
          if (variant === 'primary' || variant === 'danger') {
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
        variantStyles.container,
        style,
        feedback,
      ]}>
      {variant === 'tonal' || variant === 'secondary' ? (
        <GlassMaterial material="control" radius={size === 'compact' ? Radius.md : Radius.lg} tone={variant === 'tonal' ? 'primary' : 'default'} />
      ) : null}
      {icon ? (
        <Ionicons
          color={variantStyles.label.color}
          name={icon}
          size={size === 'compact' ? 17 : 19}
        />
      ) : null}
      <Text style={[styles.label, size === 'compact' ? styles.compactLabel : null, variantStyles.label, textStyle]}>
        {label}
      </Text>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    borderRadius: Radius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    flexShrink: 1,
    justifyContent: 'center',
    minHeight: 52,
    minWidth: 0,
    paddingHorizontal: Spacing.xl,
    paddingVertical: 14,
  },
  compact: {
    borderRadius: Radius.md,
    minHeight: 42,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
  },
  label: {
    ...TextPresets.label,
    flexShrink: 1,
    fontFamily: Fonts.rounded,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.12,
    textAlign: 'center',
  },
  compactLabel: {
    fontSize: 13,
  },
});
