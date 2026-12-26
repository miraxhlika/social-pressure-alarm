import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text } from 'react-native';

import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateSummary } from '@/lib/create-summary-plan';
import { haptics } from '@/lib/haptics';

const ICONS = {
  rings: 'alarm-outline',
  reminds: 'notifications-outline',
  silent: 'notifications-off-outline',
  past: 'time-outline',
} as const;

/** What will happen, in one sentence. A tap goes to where that is set. */
export function CreateSummaryLine({ onPress, summary }: { onPress: () => void; summary: CreateSummary }) {
  const colors = getAppColors(useColorScheme());

  return (
    <Pressable
      accessibilityHint="Goes to this setting"
      accessibilityLabel={summary.text}
      accessibilityRole="button"
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [styles.line, pressed && styles.pressed]}>
      <Ionicons color={colors.text} name={ICONS[summary.kind]} size={20} />
      <Text style={[styles.text, { color: colors.text }]}>{summary.text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  line: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 44,
  },
  text: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.6,
  },
});
