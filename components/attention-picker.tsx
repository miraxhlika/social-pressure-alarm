import { Linking, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { OptionCards, type OptionCardItem } from '@/components/ui/option-cards';
import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CheckpointAttention } from '@/types/alarm';

const ATTENTION_OPTIONS: readonly OptionCardItem<CheckpointAttention>[] = [
  {
    value: 'alarm',
    title: 'Alarm',
    description: 'Rings even on silent. If you tap Stop, it can ring again.',
    icon: 'alarm-outline',
  },
  {
    value: 'reminder',
    title: 'Reminder',
    description: 'A normal notification. Quiet when your phone is silent.',
    icon: 'notifications-outline',
  },
];

const QUESTION = 'How should it get your attention?';

/**
 * The choice between an alarm and a reminder. Shows nothing on phones that
 * can’t ring. `compact` leaves the explaining to the text around it.
 */
export function AttentionPicker({
  alarmBlockedReason = '',
  compact = false,
  onChange,
  showsQuestion = !compact,
  value,
}: {
  /** Why Alarm can't be picked now. The screen shows it too, with `AlarmCrowdedNote`. */
  alarmBlockedReason?: string;
  compact?: boolean;
  onChange: (value: CheckpointAttention) => void;
  /** Off where a row around it already asks. */
  showsQuestion?: boolean;
  value: CheckpointAttention;
}) {
  const colors = getAppColors(useColorScheme());
  const { canChoose } = useAlarmAttention();

  if (!canChoose) {
    return null;
  }

  return (
    <View style={styles.picker}>
      {showsQuestion ? (
        <Text accessibilityRole="header" style={[styles.question, { color: colors.text }]}>
          {QUESTION}
        </Text>
      ) : null}
      <OptionCards
        blockedReasons={alarmBlockedReason ? { alarm: alarmBlockedReason } : undefined}
        compact={compact}
        label={QUESTION}
        onChange={onChange}
        options={ATTENTION_OPTIONS}
        value={value}
      />
    </View>
  );
}

/** Why only a reminder is possible at this time. Calm, because nothing is wrong. */
export function AlarmCrowdedNote({ text }: { text: string }) {
  const colors = getAppColors(useColorScheme());

  return <Text style={[styles.noteText, { color: colors.textSoft }]}>{text}</Text>;
}

/** For an alarm on a phone where alarms were refused. iOS only asks once, so the way back is Settings. */
export function AlarmAccessNote() {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={[styles.note, { backgroundColor: colors.warningSurface }]}>
      <Text style={[styles.noteText, { color: colors.text }]}>
        Alarms are off. Turn them on in Settings to ring on silent. Otherwise, you’ll need notifications for a reminder.
      </Text>
      <AppButton
        label="Open Settings"
        onPress={() => void Linking.openSettings().catch(() => null)}
        size="compact"
        style={styles.noteButton}
        variant="secondary"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  picker: {
    gap: Spacing.md,
  },
  question: {
    ...TextPresets.label,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  note: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    gap: Spacing.md,
    padding: Spacing.md,
  },
  noteText: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  noteButton: {
    alignSelf: 'flex-start',
  },
});
