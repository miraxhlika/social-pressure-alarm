import { Keyboard, Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import { Gutter, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { CHECKPOINT_TEMPLATES } from '@/lib/checkpoint-templates';
import { haptics } from '@/lib/haptics';
import type { UseCaseType } from '@/types/alarm';

const ROUTINES = CHECKPOINT_TEMPLATES.filter((template) => template.id !== 'custom');

/** Common routines, for a form without a name yet. One tap fills in everything that suits it. */
export function RoutineSuggestions({ onPick }: { onPick: (useCaseType: UseCaseType) => void }) {
  const colors = getAppColors(useColorScheme());

  return (
    <ScrollView
      contentContainerStyle={styles.row}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={styles.scroll}>
      {ROUTINES.map(({ defaultLabel, id }) => (
        <Pressable
          accessibilityHint="Fills in the form with what suits it"
          accessibilityLabel={defaultLabel}
          accessibilityRole="button"
          hitSlop={{ bottom: 4, top: 4 }}
          key={id}
          onPress={() => {
            Keyboard.dismiss();
            haptics.selection();
            onPick(id);
          }}
          style={({ pressed }) => [styles.routine, { backgroundColor: colors.card }, pressed && styles.pressed]}>
          <Text maxFontSizeMultiplier={2} style={[styles.label, { color: colors.textSoft }]}>
            {defaultLabel}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 0,
  },
  row: {
    gap: Spacing.xs,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.md,
  },
  routine: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: Spacing.md,
  },
  label: {
    ...TextPresets.label,
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.6,
  },
});
