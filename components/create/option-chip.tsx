import { Keyboard, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';

export function OptionChip({
  description,
  onPress,
  selected,
  style,
  title,
}: {
  description?: string;
  onPress: () => void;
  selected: boolean;
  style?: StyleProp<ViewStyle>;
  title: string;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        Keyboard.dismiss();
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.optionChip,
        {
          backgroundColor: selected ? colors.primary : colors.card,
        },
        style,
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.optionChipTitle, { color: selected ? colors.primaryText : colors.text }]}>{title}</Text>
      {description ? <Text style={[styles.optionChipDescription, { color: selected ? colors.primaryText : colors.textSoft }]}>{description}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  optionChip: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    flexBasis: 108,
    flexGrow: 1,
    gap: 2,
    justifyContent: 'center',
    minHeight: 52,
    paddingHorizontal: Spacing.md + 2,
    paddingVertical: Spacing.md,
  },
  optionChipTitle: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
  },
  optionChipDescription: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.6,
  },
});
