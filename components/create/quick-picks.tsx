import { type ComponentProps } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { Gutter, Spacing, TabularType, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';

/** Shortcuts in one quiet line. It scrolls sideways when the words don't fit. */
export function QuickPicks(props: Pick<ComponentProps<typeof ScrollView>, 'children'>) {
  const { width } = useWindowDimensions();

  return (
    <ScrollView
      // On a small phone the last word would stop a hair past the edge.
      contentContainerStyle={[styles.row, width < 390 && styles.rowOnSmallPhone]}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={styles.scroll}>
      {props.children}
    </ScrollView>
  );
}

export function QuickPick({
  accessibilityLabel,
  label,
  onPress,
  selected,
}: {
  accessibilityLabel?: string;
  label: string;
  onPress: () => void;
  selected: boolean;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      hitSlop={{ left: Spacing.sm, right: Spacing.sm }}
      onPress={() => {
        Keyboard.dismiss();
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [styles.pick, pressed && styles.pressed]}>
      <Text
        // Never larger than the time they are shortcuts for.
        maxFontSizeMultiplier={2}
        style={[
          styles.label,
          { color: selected ? colors.text : colors.textSoft, fontWeight: selected ? '600' : '500' },
        ]}>
        {label}
      </Text>
      <View style={[styles.index, { backgroundColor: selected ? colors.accent : 'transparent' }]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 0,
    marginHorizontal: -Gutter,
  },
  row: {
    gap: Spacing.xl,
    paddingHorizontal: Gutter,
  },
  rowOnSmallPhone: {
    gap: Spacing.lg,
  },
  pick: {
    justifyContent: 'center',
    minHeight: 44,
  },
  label: {
    ...TabularType,
    fontSize: 16,
    lineHeight: 21,
  },
  index: {
    borderRadius: 1,
    bottom: 2,
    height: 3,
    left: 0,
    position: 'absolute',
    width: 14,
  },
  pressed: {
    opacity: 0.6,
  },
});
