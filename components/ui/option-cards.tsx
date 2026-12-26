import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { Keyboard, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { settleTiming } from '@/constants/motion';
import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';
import { useMaterialPreferences } from '@/providers/material-preferences';

export type OptionCardItem<T extends string> = {
  value: T;
  title: string;
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
};

/** One choice out of a few that each need a line of explaining. `compact` shows only the names. */
export function OptionCards<T extends string>({
  blockedReasons,
  compact = false,
  label,
  onChange,
  options,
  value,
}: {
  /** Why some of them can't be picked now. */
  blockedReasons?: Partial<Record<T, string>>;
  compact?: boolean;
  /** The question, for VoiceOver. */
  label: string;
  onChange: (value: T) => void;
  options: readonly OptionCardItem<T>[];
  value: T;
}) {
  const { fontScale, width } = useWindowDimensions();
  // Two columns only while a description still gets a few words on each line.
  const isStacked = fontScale >= 1.3 || (!compact && width < 340);

  return (
    <View accessibilityLabel={label} accessibilityRole="radiogroup" style={[styles.options, isStacked && styles.optionsStacked]}>
      {options.map((option) => (
        <OptionCard
          blockedReason={blockedReasons?.[option.value] ?? ''}
          compact={compact}
          isSelected={option.value === value}
          isStacked={isStacked}
          key={option.value}
          onPress={() => {
            Keyboard.dismiss();
            haptics.selection();
            onChange(option.value);
          }}
          option={option}
        />
      ))}
    </View>
  );
}

function OptionCard({
  blockedReason,
  compact,
  isSelected,
  isStacked,
  onPress,
  option,
}: {
  blockedReason: string;
  compact: boolean;
  isSelected: boolean;
  isStacked: boolean;
  onPress: () => void;
  option: Omit<OptionCardItem<string>, 'value'>;
}) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const isBlocked = blockedReason !== '';
  const restingColor = isBlocked ? colors.textSoft : colors.text;
  const target = isSelected ? 1 : 0;
  const progress = useSharedValue(target);

  useEffect(() => {
    progress.set(reduceMotion ? target : withTiming(target, settleTiming));
  }, [progress, reduceMotion, target]);

  const fillStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const restingIconStyle = useAnimatedStyle(() => ({ opacity: 1 - progress.get() }));
  const titleStyle = useAnimatedStyle(() => ({
    color: interpolateColor(progress.get(), [0, 1], [restingColor, colors.primaryText]),
  }));
  const descriptionStyle = useAnimatedStyle(() => ({
    color: interpolateColor(progress.get(), [0, 1], [colors.textSoft, colors.primaryText]),
  }));
  const iconSize = compact ? 20 : 24;

  return (
    <Pressable
      accessibilityLabel={`${option.title}. ${blockedReason || option.description}`}
      accessibilityRole="radio"
      accessibilityState={{ checked: isSelected, disabled: isBlocked, selected: isSelected }}
      disabled={isBlocked}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        { backgroundColor: colors.card },
        !isStacked && styles.optionInRow,
        compact ? styles.optionCompact : isStacked && styles.optionWide,
        pressed && styles.pressed,
      ]}>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.primary }, fillStyle]}
      />
      <View>
        <Animated.View style={restingIconStyle}>
          <Ionicons color={restingColor} name={option.icon} size={iconSize} />
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, fillStyle]}>
          <Ionicons color={colors.primaryText} name={option.icon} size={iconSize} />
        </Animated.View>
      </View>
      <View style={[styles.copy, (compact || isStacked) && styles.copyBeside]}>
        <Animated.Text style={[styles.title, titleStyle]}>{option.title}</Animated.Text>
        {compact ? null : (
          <Animated.Text style={[styles.description, descriptionStyle]}>{option.description}</Animated.Text>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  options: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  optionsStacked: {
    flexDirection: 'column',
    flexWrap: 'nowrap',
  },
  option: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    gap: Spacing.sm,
    overflow: 'hidden',
    padding: Spacing.md + 2,
  },
  // Two in a row, and one that is left over takes the whole row.
  optionInRow: {
    flexBasis: '40%',
    flexGrow: 1,
  },
  optionWide: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  optionCompact: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    minHeight: 48,
    paddingVertical: Spacing.sm,
  },
  copy: {
    gap: 2,
    minWidth: 0,
  },
  copyBeside: {
    flexShrink: 1,
  },
  title: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
  },
  description: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.6,
  },
});
