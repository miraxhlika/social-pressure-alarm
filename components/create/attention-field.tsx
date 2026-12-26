import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { AlarmAccessNote, AlarmCrowdedNote, AttentionPicker } from '@/components/attention-picker';
import { DisclosureContent } from '@/components/create/disclosure';
import { OptionChip } from '@/components/create/option-chip';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateAttention } from '@/hooks/use-create-attention';
import { useCanAskStillUp } from '@/hooks/use-still-up';
import { STILL_UP_CHOICES, describeStillUpChoice, getStillUpChoiceLabel } from '@/lib/still-up-plan';

/** An alarm or a reminder, why it can't be an alarm, and the question after a check-in. */
export function AttentionField({ attention: form, showsAccessNote }: {
  attention: CreateAttention;
  /** An alarm was chosen, and iOS doesn't allow them. */
  showsAccessNote: boolean;
}) {
  const colors = getAppColors(useColorScheme());
  const largeText = useWindowDimensions().fontScale >= 1.3;
  const canAskStillUp = useCanAskStillUp();
  const { attention, crowding, notifications, setPickedAttention, setStillUpMinutes, stillUpMinutes = 0 } = form;

  return (
    <View>
      <AttentionPicker alarmBlockedReason={crowding.reason} onChange={setPickedAttention} value={attention} />
      <DisclosureContent expanded={crowding.reason !== ''}>
        <View style={styles.attentionNote}>
          <AlarmCrowdedNote text={crowding.noteText} />
        </View>
      </DisclosureContent>
      <DisclosureContent expanded={showsAccessNote}>
        <View style={styles.attentionNote}>
          <AlarmAccessNote />
        </View>
      </DisclosureContent>
      <DisclosureContent expanded={canAskStillUp && attention === 'alarm'}>
        <View style={styles.stillUp}>
          <Text accessibilityRole="header" style={[styles.stillUpTitle, { color: colors.text }]}>
            Check I’m still up
          </Text>
          <View style={styles.optionGrid}>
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
        </View>
      </DisclosureContent>
    </View>
  );
}

const styles = StyleSheet.create({
  attentionNote: {
    paddingTop: Spacing.sm,
  },
  stillUp: {
    gap: Spacing.md,
    paddingTop: Spacing.xl,
  },
  stillUpTitle: {
    ...TextPresets.label,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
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
  optionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
});
