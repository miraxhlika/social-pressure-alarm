import { StyleSheet, View } from 'react-native';

import { CreateFieldRow } from '@/components/create/field-row';
import { OptionChip } from '@/components/create/option-chip';
import { AppInput } from '@/components/ui/app-input';
import { Spacing } from '@/constants/theme';
import type { CreateAttention } from '@/hooks/use-create-attention';
import { getMinGraceSeconds, getRepeatRingOffsets } from '@/lib/attention-plan';
import type { CheckpointProof } from '@/lib/checkpoint-completion';
import { formatGracePeriodLabel } from '@/lib/checkpoint-templates';

const GRACE_PRESET_OPTIONS = [
  { value: 120, label: '2 min' },
  { value: 300, label: '5 min' },
  { value: 600, label: '10 min' },
  { value: 900, label: '15 min' },
] as const;

/** How long there is to check in. */
export function WindowField({
  attention: form,
  error,
  expanded,
  onToggle,
  proof,
  showsAccessNote,
}: {
  attention: CreateAttention;
  error?: string;
  expanded: boolean;
  onToggle: () => void;
  proof: CheckpointProof;
  showsAccessNote: boolean;
}) {
  const { attention, changeWindow, isAlarmChosen, windowRaisedFrom, windowSeconds } = form;
  const parsedSeconds = Number.parseInt(windowSeconds, 10);
  const previewSeconds = Number.isFinite(parsedSeconds) ? Math.max(parsedSeconds, 0) : 0;
  const startNoun = isAlarmChosen ? 'alarm' : 'reminder';
  const minGraceSeconds = getMinGraceSeconds(attention);
  const raisedNote =
    windowRaisedFrom === null
      ? ''
      : `Now ${formatGracePeriodLabel(minGraceSeconds)} instead of ${formatGracePeriodLabel(
          Number.parseInt(windowRaisedFrom, 10)
        )}, so the alarm can ring again.`;
  const note = isAlarmChosen && !showsAccessNote && getRepeatRingOffsets(previewSeconds).length
    ? 'If you leave an alarm on screen, the next one may be silent. Tap Stop to allow another ring.'
    : raisedNote;

  return (
    <CreateFieldRow
      description={
        proof === 'scan' || proof === 'tag'
          ? `How long you have to reach the ${proof === 'tag' ? 'tag' : 'code'} after the ${startNoun}`
          : `How long you have to check in after the ${startNoun}`
      }
      expanded={expanded}
      note={note}
      onPress={onToggle}
      title="Time to check in"
      value={formatGracePeriodLabel(previewSeconds)}>
      <View style={styles.optionGrid}>
        {GRACE_PRESET_OPTIONS.filter((option) => option.value >= minGraceSeconds).map((option) => (
          <OptionChip
            key={option.value}
            onPress={() => changeWindow(String(option.value))}
            selected={parsedSeconds === option.value}
            title={option.label}
          />
        ))}
      </View>
      <AppInput
        error={error}
        helper={attention === 'alarm' ? 'Minimum 300 seconds (5 min)' : 'Minimum 15 seconds'}
        keyboardType="number-pad"
        label="Custom seconds"
        onChangeText={changeWindow}
        placeholder="600"
        value={windowSeconds}
      />
    </CreateFieldRow>
  );
}

const styles = StyleSheet.create({
  optionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
});
