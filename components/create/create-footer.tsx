import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FlowFooterButton } from '@/components/ui/flow-primitives';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useKeyboardVisible } from '@/hooks/use-keyboard-visible';
import type { getFooter } from '@/lib/create-footer-plan';
import { openExactAlarmSettingsAsync } from '@/lib/exact-alarm-access';

/** One button for the next thing to do, and what happens then. While typing it only closes the keyboard. */
export function CreateFooter({
  footer,
  isSaving,
  isTimingBlocked,
  onDone,
  onPress,
  summary,
}: {
  footer: ReturnType<typeof getFooter>;
  isSaving: boolean;
  isTimingBlocked: boolean;
  onDone: () => void;
  onPress: () => void;
  /** What will happen once it is saved. */
  summary: ReactNode;
}) {
  const colors = getAppColors(useColorScheme());
  const keyboardVisible = useKeyboardVisible();

  if (keyboardVisible) {
    return (
      <View style={styles.bottomFooter}>
        <FlowFooterButton label="Done" onPress={onDone} />
      </View>
    );
  }

  return (
    <View style={styles.bottomFooter}>
      {summary}
      {isTimingBlocked && footer.action !== 'open-settings' ? (
        <Pressable accessibilityRole="button" onPress={() => void openExactAlarmSettingsAsync()}>
          <Text style={[styles.footerHelperText, { color: colors.accent }]}>Reminders may arrive late. Fix exact timing</Text>
        </Pressable>
      ) : null}
      <FlowFooterButton
        busy={isSaving}
        busyLabel="Saving"
        icon={footer.action === 'tap-tag' ? 'radio-outline' : footer.action === 'scan-code' ? 'scan' : undefined}
        label={footer.label}
        onPress={onPress}
      />
      {footer.helper ? (
        <View style={styles.footerHelper}>
          <Text style={[styles.footerHelperText, { color: colors.textSoft }]}>{footer.helper}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bottomFooter: {
    gap: Spacing.md,
  },
  footerHelper: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
  },
  footerHelperText: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
    flexShrink: 1,
  },
});
