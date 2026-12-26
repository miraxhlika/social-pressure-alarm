import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { AlarmAccessNote, AlarmCrowdedNote, AttentionPicker } from '@/components/attention-picker';
import { DisclosureContent } from '@/components/create/disclosure';
import { CreateFieldRow } from '@/components/create/field-row';
import { OptionChip } from '@/components/create/option-chip';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateAttention } from '@/hooks/use-create-attention';
import { STILL_UP_CHOICES, describeStillUpChoice, getStillUpChoiceLabel } from '@/lib/still-up-plan';

/**
 * Why it can't ring, although an alarm was picked. Shown on the form while More is closed, and next
 * to the choice while it is open. `keepsPlaceBelow` is for the one above what is being tapped.
 */
export function AttentionNotes({
  attention: { crowding, isAlarmRefused },
  isShown = true,
  keepsPlaceBelow,
}: {
  attention: CreateAttention;
  isShown?: boolean;
  keepsPlaceBelow?: boolean;
}) {
  return (
    <>
      <DisclosureContent expanded={isShown && crowding.reason !== ''} keepsPlaceBelow={keepsPlaceBelow}>
        <View style={styles.note}>
          <AlarmCrowdedNote text={crowding.noteText} />
        </View>
      </DisclosureContent>
      <DisclosureContent expanded={isShown && isAlarmRefused} keepsPlaceBelow={keepsPlaceBelow}>
        <View style={styles.note}>
          <AlarmAccessNote />
        </View>
      </DisclosureContent>
    </>
  );
}

/** An alarm or a reminder. */
export function AttentionField({
  attention: form,
  expanded,
  onToggle,
  revealRequest,
}: {
  attention: CreateAttention;
  expanded: boolean;
  onToggle: () => void;
  revealRequest: number;
}) {
  return (
    <View>
      <CreateFieldRow
        description="How it gets your attention"
        expanded={expanded}
        onPress={onToggle}
        revealRequest={revealRequest}
        title="Alarm or reminder"
        value={form.attention === 'alarm' ? 'Alarm' : 'Reminder'}>
        <AttentionPicker
          alarmBlockedReason={form.crowding.reason}
          onChange={form.setPickedAttention}
          showsQuestion={false}
          value={form.attention}
        />
      </CreateFieldRow>
      <AttentionNotes attention={form} />
    </View>
  );
}

/** The question a few minutes after a check-in. Only an alarm can ask it. */
export function StillUpField({
  attention: { notifications, setStillUpMinutes, stillUpMinutes = 0 },
  expanded,
  onToggle,
}: {
  attention: CreateAttention;
  expanded: boolean;
  onToggle: () => void;
}) {
  const colors = getAppColors(useColorScheme());
  const largeText = useWindowDimensions().fontScale >= 1.3;

  return (
    <CreateFieldRow
      description="Asks again a little after you check in"
      expanded={expanded}
      onPress={onToggle}
      title="Check I’m still up"
      value={getStillUpChoiceLabel(stillUpMinutes)}>
      <View style={styles.stillUpChoices}>
        {STILL_UP_CHOICES.map((minutes) => (
          <OptionChip
            key={minutes}
            onPress={() => setStillUpMinutes(minutes)}
            selected={stillUpMinutes === minutes}
            style={[styles.stillUpChip, largeText && { flexBasis: '40%' }]}
            title={getStillUpChoiceLabel(minutes)}
          />
        ))}
      </View>
      <Text style={[styles.stillUpHelp, { color: colors.textSoft }]}>
        {describeStillUpChoice(stillUpMinutes, notifications !== 'granted')}
      </Text>
    </CreateFieldRow>
  );
}

const styles = StyleSheet.create({
  note: {
    paddingVertical: Spacing.md,
  },
  stillUpChoices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  stillUpChip: {
    // All four in one row.
    alignItems: 'center',
    flexBasis: '20%',
    paddingHorizontal: Spacing.xs,
  },
  stillUpHelp: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
});
