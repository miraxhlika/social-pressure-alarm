import { Pressable, StyleSheet, Text } from 'react-native';

import { TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateSummary } from '@/lib/create-summary-plan';
import { haptics } from '@/lib/haptics';

/** What will happen, in one quiet line. A tap goes to where that is set. */
export function CreateSummaryLine({ onPress, summary }: { onPress: () => void; summary: CreateSummary }) {
  const colors = getAppColors(useColorScheme());
  // It won't do what someone came for, so this must not be read over.
  const isProblem = summary.kind === 'past' || summary.kind === 'silent';

  return (
    <Pressable
      accessibilityHint="Goes to this setting"
      accessibilityLabel={summary.text}
      accessibilityRole="button"
      hitSlop={{ bottom: 8, top: 12 }}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}>
      <Text style={[styles.text, { color: isProblem ? colors.danger : colors.textSoft }]}>{summary.short}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: {
    justifyContent: 'center',
    minHeight: 24,
  },
  text: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
