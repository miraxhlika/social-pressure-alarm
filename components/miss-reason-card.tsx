import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { FlowSectionLabel } from '@/components/ui/flow-primitives';
import { GlassSurface } from '@/components/ui/glass-surface';
import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { formatAlarmTime } from '@/lib/alarms';
import { haptics } from '@/lib/haptics';
import { applyMissSuggestion, readMissReasons, saveMissReason, settleMissSuggestion } from '@/lib/miss-reasons';
import { MISS_REASONS, MissReason, MissReasonRecord, MissSuggestion, getMissSuggestion } from '@/lib/miss-reasons-plan';
import { readNotificationPreferences } from '@/lib/notifications';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { Alarm } from '@/types/alarm';

const REASON_LABELS: Record<MissReason, string> = {
  too_early: 'Too early',
  forgot: 'I forgot',
  not_home: 'I wasn’t home',
  did_it: 'Did it, but didn’t check in',
};

const REASON_IN_SENTENCE: Record<MissReason, string> = {
  too_early: 'was too early',
  forgot: 'slipped your mind',
  not_home: 'came up while you were out',
  did_it: 'was done without a check-in',
};

function getSuggestionCopy(suggestion: MissSuggestion) {
  switch (suggestion.kind) {
    case 'move_later': {
      const time = formatAlarmTime(suggestion.hour, suggestion.minute);
      return {
        title: `Move to ${time}?`,
        detail: 'Every run moves, starting with the next one.',
        confirmLabel: `Move to ${time}`,
        done: `Moved to ${time}.`,
      };
    }
    case 'longer_window': {
      const minutes = suggestion.gracePeriodSeconds / 60;
      return {
        title: `Allow ${minutes} minutes to check in?`,
        detail: 'The start time stays the same.',
        confirmLabel: `Allow ${minutes} minutes`,
        done: `You now have ${minutes} minutes to check in.`,
      };
    }
    case 'use_confirm':
      return {
        title: 'Check in without the code?',
        detail: 'You confirm with a button instead, so it works anywhere. The code stays in your saved codes.',
        confirmLabel: 'Switch to Confirm',
        done: 'Switched to Confirm.',
      };
    case 'turn_on_last_call':
      return {
        title: 'Turn on last-call reminders?',
        detail: 'A second reminder comes before the window closes. This applies to all your checkpoints.',
        confirmLabel: 'Turn on last call',
        done: 'Last-call reminders are on.',
      };
  }
}

/** Optional: one tap says why a run was missed, and the same reason twice offers one change. */
export function MissReasonCard({
  alarm,
  disabled,
  missKey,
  onAlarmChange,
}: {
  alarm: Alarm;
  disabled: boolean;
  missKey: string;
  onAlarmChange: (alarm: Alarm) => void;
}) {
  const colors = getAppColors(useColorScheme());
  const { alert } = useAppDialog();
  const [records, setRecords] = useState<MissReasonRecord[] | null>(null);
  const [isLastCallOn, setIsLastCallOn] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;

    void Promise.all([readMissReasons(), readNotificationPreferences()]).then(([savedRecords, preferences]) => {
      if (isCurrent) {
        setRecords(savedRecords);
        setIsLastCallOn(preferences.urgencyRemindersEnabled);
      }
    });

    return () => {
      isCurrent = false;
    };
  }, [missKey]);

  if (!records) {
    return null;
  }

  const selected = records.find((record) => record.missKey === missKey)?.reason ?? null;
  const suggestion = doneMessage ? null : getMissSuggestion(alarm, records, missKey, isLastCallOn);
  const copy = suggestion ? getSuggestionCopy(suggestion) : null;
  const isDisabled = disabled || isSaving || doneMessage !== null;

  const save = async (run: () => Promise<void>) => {
    setIsSaving(true);

    try {
      await run();
    } catch (error) {
      haptics.error();
      void alert({
        title: 'Unable to save',
        description: error instanceof Error ? error.message : 'Please try again.',
        tone: 'warning',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSelect = (reason: MissReason) => {
    haptics.selection();
    void save(async () => setRecords(await saveMissReason(alarm.id, missKey, reason === selected ? null : reason)));
  };

  const handleApply = (picked: MissSuggestion, message: string) => {
    void save(async () => {
      const nextAlarm = await applyMissSuggestion(alarm.id, picked);
      haptics.success();
      setDoneMessage(message);
      if (nextAlarm) {
        onAlarmChange(nextAlarm);
      }
    });
  };

  return (
    <GlassSurface style={styles.card}>
      <View style={styles.heading}>
        <FlowSectionLabel>WHAT GOT IN THE WAY?</FlowSectionLabel>
        <Text style={[styles.body, { color: colors.textSoft }]}>Optional. It stays on this phone.</Text>
      </View>
      <View style={styles.reasons}>
        {MISS_REASONS.map((reason) => {
          const isSelected = reason === selected;

          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: isDisabled, selected: isSelected }}
              disabled={isDisabled}
              key={reason}
              onPress={() => handleSelect(reason)}
              style={({ pressed }) => [
                styles.reason,
                {
                  backgroundColor: isSelected ? colors.primarySurface : colors.elevated,
                  borderColor: isSelected ? colors.primary : colors.line,
                },
                pressed && styles.pressed,
              ]}>
              <Text style={[styles.reasonLabel, { color: isSelected ? colors.primary : colors.text }]}>
                {REASON_LABELS[reason]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {suggestion && copy && selected ? (
        <View
          accessibilityLiveRegion="polite"
          style={[styles.suggestion, { backgroundColor: colors.panelMuted }]}>
          <Text style={[styles.suggestionTitle, { color: colors.text }]}>{copy.title}</Text>
          <Text style={[styles.body, { color: colors.textSoft }]}>
            {`This checkpoint ${REASON_IN_SENTENCE[selected]} more than once. ${copy.detail}`}
          </Text>
          <View style={styles.suggestionActions}>
            <AppButton
              disabled={isDisabled}
              label={copy.confirmLabel}
              onPress={() => handleApply(suggestion, copy.done)}
              size="compact"
            />
            <AppButton
              disabled={isDisabled}
              label="Not now"
              onPress={() => void save(async () => setRecords(await settleMissSuggestion(alarm.id)))}
              size="compact"
              variant="ghost"
            />
          </View>
        </View>
      ) : null}
      {doneMessage ? (
        <View accessibilityLiveRegion="polite" style={styles.done}>
          <Ionicons color={colors.success} name="checkmark-circle" size={18} />
          <Text style={[styles.reasonLabel, styles.doneLabel, { color: colors.success }]}>{doneMessage}</Text>
        </View>
      ) : null}
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  heading: {
    gap: 2,
  },
  body: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  reasons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  reason: {
    borderRadius: Radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  reasonLabel: {
    ...TextPresets.label,
    fontSize: 13,
    lineHeight: 17,
  },
  suggestion: {
    borderRadius: Radius.md,
    gap: 6,
    padding: 14,
  },
  suggestionTitle: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
  },
  suggestionActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  done: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  doneLabel: {
    flex: 1,
  },
  pressed: {
    opacity: 0.86,
  },
});
