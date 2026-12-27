import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { AlarmAccessNote, AlarmCrowdedNote } from '@/components/attention-picker';
import { AttentionSwitch } from '@/components/create/attention-switch';
import { DisclosureContent } from '@/components/create/disclosure';
import { CreateFieldRow } from '@/components/create/field-row';
import { OptionChip } from '@/components/create/option-chip';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateAttention } from '@/hooks/use-create-attention';
import { STILL_UP_CHOICES, describeStillUpChoice, getStillUpChoiceLabel } from '@/lib/still-up-plan';

/** An alarm or a reminder, and why it can't ring when it was picked and can't. */
export function AttentionField({ attention: form }: { attention: CreateAttention }) {
  const { crowding, isAlarmRefused } = form;

  return (
    <View>
      <AttentionSwitch
        alarmBlockedReason={crowding.reason}
        isExplained={isAlarmRefused || crowding.reason !== ''}
        onChange={form.setPickedAttention}
        value={form.attention}
      />
      <DisclosureContent expanded={crowding.reason !== ''}>
        <View style={styles.note}>
          <AlarmCrowdedNote text={crowding.noteText} />
        </View>
      </DisclosureContent>
      <DisclosureContent expanded={isAlarmRefused}>
        <View style={styles.note}>
          <AlarmAccessNote />
        </View>
      </DisclosureContent>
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
    paddingTop: Spacing.md,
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
