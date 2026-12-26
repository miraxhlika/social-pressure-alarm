import { StyleSheet, View } from 'react-native';

import { CreateFieldRow } from '@/components/create/field-row';
import { OptionChip } from '@/components/create/option-chip';
import { AppInput } from '@/components/ui/app-input';
import { Spacing } from '@/constants/theme';
import type { CreateAttention } from '@/hooks/use-create-attention';
import { getMinGraceSeconds, getRepeatRingOffsets } from '@/lib/attention-plan';
import type { CheckpointProof } from '@/lib/checkpoint-completion';
import { formatGracePeriodLabel } from '@/lib/checkpoint-templates';
import { getWindowChoices, readWindowMinutes, showWindowMinutes } from '@/lib/create-window-plan';

/** How long there is to check in. */
export function WindowField({
  attention: form,
  error,
  expanded,
  onToggle,
  proof,
  revealRequest,
}: {
  attention: CreateAttention;
  error?: string;
  expanded: boolean;
  onToggle: () => void;
  proof: CheckpointProof;
  revealRequest: number;
}) {
  const { attention, changeWindow, isAlarmChosen, isAlarmRefused, loadedWindowSeconds, windowRaisedFrom, windowSeconds } =
    form;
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
  const note = isAlarmChosen && !isAlarmRefused && getRepeatRingOffsets(previewSeconds).length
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
      revealRequest={revealRequest}
      title="Time to check in"
      value={previewSeconds > 0 ? formatGracePeriodLabel(previewSeconds) : 'Not set'}>
      <View style={styles.optionGrid}>
        {getWindowChoices(attention, loadedWindowSeconds).map(({ label, seconds }) => (
          <OptionChip
            key={seconds}
            onPress={() => changeWindow(String(seconds))}
            selected={parsedSeconds === seconds}
            title={label}
          />
        ))}
      </View>
      <AppInput
        error={error}
        helper={attention === 'alarm' ? 'At least 5 minutes, so an alarm can ring again' : undefined}
        keyboardType="number-pad"
        label="Minutes"
        maxLength={4}
        onChangeText={(text) => changeWindow(readWindowMinutes(text))}
        placeholder="Type your own"
        value={showWindowMinutes(windowSeconds)}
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
