import { Ionicons } from '@expo/vector-icons';
import { useKeepAwake } from 'expo-keep-awake';
import { StyleSheet, Text, View } from 'react-native';

import { Spinner } from '@/components/ui/spinner';
import { Fonts, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { STEPS_TO_WALK, hasWalkedEnough } from '@/lib/checkpoint-steps-plan';

const MAX_FONT_SCALE = 1.5;

/**
 * Stands where the button is on other checkpoints. There is nothing to press: the check-in happens
 * by itself, so this only says how it is going. Keeps the screen on, because a phone that locks
 * halfway looks as if it stopped counting.
 */
export function WalkPrompt({
  isSaving,
  itemsLeft,
  savingLabel,
  steps,
}: {
  isSaving: boolean;
  itemsLeft: number;
  savingLabel: string | null;
  steps: number;
}) {
  useKeepAwake('checkpoint-walk');
  const colors = getAppColors(useColorScheme());
  const isDone = hasWalkedEnough(steps);
  const title = savingLabel ?? (isDone ? `${STEPS_TO_WALK} steps done` : steps > 0 ? 'Keep walking' : 'Start walking');
  // The phone reports steps in batches. Said up front, a slow start doesn't look broken.
  const detail = isDone
    ? itemsLeft > 0
      ? `${itemsLeft} left to tick`
      : 'That’s all it takes.'
    : steps > 0
      ? 'The count runs a few seconds behind you.'
      : 'The count starts after a few seconds.';

  return (
    <View accessible accessibilityLabel={`${title}. ${detail}`} style={styles.prompt}>
      <View style={styles.titleRow}>
        {isSaving ? (
          <Spinner color={colors.text} size={20} />
        ) : (
          <Ionicons color={isDone ? colors.signal : colors.text} name={isDone ? 'checkmark-circle' : 'footsteps-outline'} size={22} />
        )}
        <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.title, { color: colors.text }]}>
          {title}
        </Text>
      </View>
      <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.detail, { color: colors.textSoft }]}>
        {detail}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // As tall as the button it stands in for, so the screen doesn't move when one replaces the other.
  prompt: {
    alignItems: 'center',
    gap: 2,
    justifyContent: 'center',
    minHeight: 76,
  },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  title: {
    flexShrink: 1,
    fontFamily: Fonts.sans,
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: -0.3,
    lineHeight: 26,
  },
  detail: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'center',
  },
});
