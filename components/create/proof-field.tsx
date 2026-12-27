import { useRef } from 'react';
import { Linking, StyleSheet, Text, View, type ViewInstance } from 'react-native';

import { DisclosureContent } from '@/components/create/disclosure';
import { CreateFieldRow } from '@/components/create/field-row';
import { AppButton } from '@/components/ui/app-button';
import { OptionCards, type OptionCardItem } from '@/components/ui/option-cards';
import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateProof } from '@/hooks/use-create-proof';
import type { CheckpointProof } from '@/lib/checkpoint-completion';
import { STEPS_TO_WALK, getWalkFallbackNote } from '@/lib/checkpoint-steps-plan';
import { isTagReaderAvailable } from '@/lib/checkpoint-tag';
import { TAG_FALLBACK_NOTE } from '@/lib/checkpoint-tag-plan';
import type { CheckpointTemplate } from '@/lib/checkpoint-templates';
import { getProofChoices } from '@/lib/create-proof-plan';

const PROOF_OPTIONS: Record<CheckpointProof, Omit<OptionCardItem<CheckpointProof>, 'value'>> = {
  walk: { title: `Walk ${STEPS_TO_WALK} steps`, description: 'Your phone counts your steps.', icon: 'footsteps-outline' },
  scan: { title: 'Scan a code', description: 'Get up and scan a QR code or barcode.', icon: 'scan-outline' },
  tag: { title: 'Tap a tag', description: 'Hold your phone on an NFC tag.', icon: 'radio-outline' },
  confirm: { title: 'Just confirm', description: 'Hold a button in the app.', icon: 'checkmark-circle-outline' },
};

/** How it is finished, and the code or tag that needs. */
export function ProofField({
  expanded,
  onLinkPress,
  onToggle,
  proof,
  savedProof,
  template,
}: {
  expanded: boolean;
  onLinkPress: () => void;
  onToggle: () => void;
  proof: CreateProof;
  /** How the checkpoint being edited or copied is finished. */
  savedProof: CheckpointProof | null;
  template: CheckpointTemplate;
}) {
  const colors = getAppColors(useColorScheme());
  // The cards fill the screen, so a note below them would open behind the save button.
  const notes = useRef<ViewInstance>(null);
  const { isLinked, needsLink, stepAccess, value } = proof;
  const canTapTag = isTagReaderAvailable();
  const choices = getProofChoices({ canTapTag, savedProof, stepAccess, useCaseType: template.id });
  const isCodeTested = value === 'scan' && Boolean(proof.code.verifiedAt);
  const walkNote =
    getWalkFallbackNote(stepAccess) ??
    'Keep your phone with you. Steps count from the start, also while it’s locked. If it can’t count them, you’ll hold a button instead.';

  return (
    <>
      <CreateFieldRow
        // The other rows have no full stop, and VoiceOver adds one.
        description={PROOF_OPTIONS[value].description.replace(/\.$/, '')}
        expanded={expanded}
        isDescriptionInEditor
        onPress={onToggle}
        title="How you finish"
        value={PROOF_OPTIONS[value].title}>
        <View>
          <OptionCards
            label="How you finish"
            onChange={proof.setValue}
            options={choices.map((choice) => ({ value: choice, ...PROOF_OPTIONS[choice] }))}
            value={value}
          />
          <View collapsable={false} ref={notes}>
            <DisclosureContent expanded={value === 'walk'} revealRef={notes}>
              <View style={styles.editorBlock}>
                <Text style={[styles.completionCautionText, { color: colors.textSoft }]}>{walkNote}</Text>
                {stepAccess === 'denied' ? (
                  <AppButton
                    label="Open Settings"
                    onPress={() => void Linking.openSettings().catch(() => null)}
                    size="compact"
                    variant="secondary"
                  />
                ) : null}
              </View>
            </DisclosureContent>
            <DisclosureContent expanded={value === 'tag' && !canTapTag} revealRef={notes}>
              <View style={styles.editorBlock}>
                <Text style={[styles.completionCautionText, { color: colors.textSoft }]}>{TAG_FALLBACK_NOTE}</Text>
              </View>
            </DisclosureContent>
            <DisclosureContent
              expanded={value === 'confirm' && Boolean(template.confirmCaution)}
              revealRef={notes}>
              <View style={styles.editorBlock}>
                <View style={[styles.completionCaution, { backgroundColor: colors.warningSurface }]}>
                  <Text style={[styles.completionCautionText, { color: colors.textSoft }]}>
                    {template.confirmCaution} You will hold the button to confirm.
                  </Text>
                </View>
              </View>
            </DisclosureContent>
          </View>
        </View>
      </CreateFieldRow>

      <DisclosureContent expanded={needsLink}>
        <CreateFieldRow
          description={
            isLinked
              ? isCodeTested
                ? 'Tested and ready'
                : 'Ready to use'
              : value === 'tag' ? 'Tap the tag you want to use' : 'Scan any code'
          }
          expanded={false}
          onPress={onLinkPress}
          title={value === 'tag' ? 'Your tag' : 'Proof code'}
          value={isLinked ? (isCodeTested ? 'Tested' : 'Linked') : 'Add'}
        />
      </DisclosureContent>
    </>
  );
}

const styles = StyleSheet.create({
  editorBlock: {
    gap: Spacing.md,
    paddingTop: Spacing.md,
  },
  completionCaution: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    padding: Spacing.md,
  },
  completionCautionText: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
  },
});
