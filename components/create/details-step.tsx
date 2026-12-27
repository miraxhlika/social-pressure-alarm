import { type ReactNode, type RefObject, useState } from 'react';
import { StyleSheet, View, type ScrollViewInstance, type TextInputInstance } from 'react-native';
import Animated, { type AnimatedRef } from 'react-native-reanimated';

import { AttentionField, AttentionNotes, StillUpField } from '@/components/create/attention-field';
import { ChecklistEditor } from '@/components/create/checklist-editor';
import { DaysField } from '@/components/create/days-field';
import {
  DisclosureContent,
  DisclosureReport,
  DisclosureReveal,
  useDisclosureScroll,
} from '@/components/create/disclosure';
import { CreateFieldRow } from '@/components/create/field-row';
import { MoreDisclosure } from '@/components/create/more-disclosure';
import { OptionChip } from '@/components/create/option-chip';
import { NameField } from '@/components/create/name-field';
import { ProofField } from '@/components/create/proof-field';
import { SharingField } from '@/components/create/sharing-field';
import { TimeField } from '@/components/create/time-field';
import { WindowField } from '@/components/create/window-field';
import { SoundscapePicker } from '@/components/soundscape-picker';
import { AppInput } from '@/components/ui/app-input';
import { Spacing, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateAttention } from '@/hooks/use-create-attention';
import type { CreateDetails } from '@/hooks/use-create-details';
import type { CreateProof } from '@/hooks/use-create-proof';
import type { CreateSchedule } from '@/hooks/use-create-schedule';
import type { CreateSharing } from '@/hooks/use-create-sharing';
import type { CreateSteps } from '@/hooks/use-create-steps';
import { useCanAskStillUp } from '@/hooks/use-still-up';
import type { CheckpointProof } from '@/lib/checkpoint-completion';
import { CHECKPOINT_TEMPLATES, getCheckpointTemplate } from '@/lib/checkpoint-templates';
import { getMoreChanges, getMoreSubtitle } from '@/lib/create-more-plan';
import type { FormErrors } from '@/lib/create-save-plan';
import { getNotificationSoundOption, type NotificationSoundId } from '@/lib/notification-sounds';
import type { UseCaseType } from '@/types/alarm';

/** The form: name, time, days, how it is finished and who sees it. The rest waits under More with a good answer already in it. */
export function CreateDetailsStep({
  attention,
  details,
  errors,
  globalSoundId,
  isForCircle,
  nameInputRef,
  onLinkPress,
  onOpenAccount,
  onOpenCircles,
  onRoutineChange,
  placeObject,
  proof,
  releaseScrollRef,
  savedProof,
  schedule,
  scrollRef,
  sharing,
  showStepProgress,
  stepProgress,
  steps,
  suggestedWindowSeconds,
  summary,
}: {
  attention: CreateAttention;
  details: CreateDetails;
  errors: FormErrors;
  globalSoundId: NotificationSoundId;
  /** Opened to add a checkpoint to a circle: show who sees it first. */
  isForCircle: boolean;
  nameInputRef: RefObject<TextInputInstance | null>;
  onLinkPress: () => void;
  onOpenAccount: () => void;
  onOpenCircles: () => void;
  onRoutineChange: (value: UseCaseType) => void;
  placeObject: string;
  proof: CreateProof;
  /** Filled in here, called when the user starts to drag the page. */
  releaseScrollRef: RefObject<(() => void) | null>;
  /** How the checkpoint being edited or copied is finished. It stays a choice, also on a phone that can't do it. */
  savedProof: CheckpointProof | null;
  schedule: CreateSchedule;
  scrollRef: AnimatedRef<ScrollViewInstance>;
  sharing: CreateSharing;
  showStepProgress: boolean;
  stepProgress: ReactNode;
  steps: Pick<
    CreateSteps,
    | 'dismissKeyboard'
    | 'expandedField'
    | 'getRevealRequest'
    | 'isMoreOpen'
    | 'startNaming'
    | 'toggleField'
    | 'toggleMore'
    | 'topRequest'
  >;
  /** What this routine starts with. */
  suggestedWindowSeconds: number;
  /** Only where the text is too large for it to stay above the button. */
  summary: ReactNode;
}) {
  const colors = getAppColors(useColorScheme());
  const { dismissKeyboard, expandedField, isMoreOpen, toggleField } = steps;
  const canAskStillUp = useCanAskStillUp();
  const [isCalendarVisible, setIsCalendarVisible] = useState(false);
  const { headroomStyle, report, reveal } = useDisclosureScroll(scrollRef, releaseScrollRef, steps.topRequest);
  const template = getCheckpointTemplate(details.useCaseType);
  const { checklistItems, notes, soundId } = details;
  const asksStillUp = canAskStillUp && attention.attention === 'alarm';
  // Every alarm uses the alarm sound from the You tab. This one is only for reminders.
  const showsSound = !attention.isAlarmChosen || attention.isAlarmRefused;
  const soundLabel = soundId ? getNotificationSoundOption(soundId).label : null;
  const moreChanges = getMoreChanges({
    attention: attention.chosenAttention,
    canChooseAttention: attention.canChooseAttention,
    checklistCount: checklistItems.length,
    hasNotes: notes.trim() !== '',
    label: details.label,
    place: details.enteredPlace ?? '',
    soundLabel: showsSound ? soundLabel : null,
    stillUpMinutes: asksStillUp ? attention.stillUpMinutes ?? 0 : 0,
    suggestedWindowSeconds,
    useCaseType: details.useCaseType,
    windowSeconds: Number.parseInt(attention.windowSeconds, 10),
  });
  const sharingField = (
    <SharingField
      expanded={expandedField === 'sharing'}
      onOpenAccount={onOpenAccount}
      onOpenCircles={onOpenCircles}
      onToggle={() => toggleField('sharing')}
      sharing={sharing}
    />
  );

  return (
    <DisclosureReport.Provider value={report}>
      <DisclosureReveal.Provider value={reveal}>
        <Animated.View style={[styles.detailsLayout, headroomStyle]}>
          <View>
            {/* Choosing a code adds a step while this form is in use, so it must not push the form down. */}
            <DisclosureContent expanded={showStepProgress} keepsPlaceBelow>
              <View style={styles.stepProgressBlock}>{stepProgress}</View>
            </DisclosureContent>
            <NameField
              details={details}
              error={errors.label}
              inputRef={nameInputRef}
              key={details.nameRevision}
              onFocus={steps.startNaming}
            />
          </View>

          <TimeField error={errors.schedule} schedule={schedule} />

          <DaysField
            isCalendarVisible={isCalendarVisible}
            onCalendarVisibleChange={setIsCalendarVisible}
            schedule={schedule}
          />

          <View style={[styles.fieldList, { borderTopColor: colors.line }]}>
            {isForCircle ? sharingField : null}
            <ProofField
              expanded={expandedField === 'completion'}
              onLinkPress={() => {
                dismissKeyboard();
                onLinkPress();
              }}
              onToggle={() => toggleField('completion')}
              proof={proof}
              savedProof={savedProof}
              template={template}
            />
            {isForCircle ? null : sharingField}

            {/* Never hidden: it changes what will happen. Next to the choice itself while that is on screen. */}
            <AttentionNotes attention={attention} isShown={!isMoreOpen} keepsPlaceBelow />
            {summary ? <View style={[styles.summary, { borderBottomColor: colors.line }]}>{summary}</View> : null}

            <MoreDisclosure
              error={errors.gracePeriodSeconds}
              expanded={isMoreOpen}
              onToggle={steps.toggleMore}
              subtitle={getMoreSubtitle(moreChanges, attention.canChooseAttention)}>
              {attention.canChooseAttention ? (
                <AttentionField
                  attention={attention}
                  expanded={expandedField === 'attention'}
                  onToggle={() => toggleField('attention')}
                  revealRequest={steps.getRevealRequest('attention')}
                />
              ) : null}

              <DisclosureContent expanded={asksStillUp}>
                <StillUpField
                  attention={attention}
                  expanded={expandedField === 'still-up'}
                  onToggle={() => toggleField('still-up')}
                />
              </DisclosureContent>

              <WindowField
                attention={attention}
                error={errors.gracePeriodSeconds}
                expanded={expandedField === 'window'}
                onToggle={() => toggleField('window')}
                proof={proof.value}
                revealRequest={steps.getRevealRequest('window')}
              />

              <CreateFieldRow
                description="Things to tick off before you finish"
                expanded={expandedField === 'checklist'}
                onPress={() => toggleField('checklist')}
                title="Checklist"
                value={
                  checklistItems.length > 0
                    ? `${checklistItems.length} item${checklistItems.length === 1 ? '' : 's'}`
                    : 'Optional'
                }>
                <ChecklistEditor
                  items={checklistItems}
                  onAdd={details.addChecklistItem}
                  onMoveUp={details.moveChecklistItemUp}
                  onRemove={details.removeChecklistItem}
                  suggestions={template.checklistSuggestions}
                />
              </CreateFieldRow>

              <CreateFieldRow
                description="Sets the suggestions you see"
                expanded={expandedField === 'category'}
                onPress={() => toggleField('category')}
                title="Category"
                value={template.title}>
                <View style={styles.optionGrid}>
                  {CHECKPOINT_TEMPLATES.map((option) => (
                    <OptionChip
                      key={option.id}
                      onPress={() => onRoutineChange(option.id)}
                      selected={option.id === template.id}
                      title={option.shortTitle}
                    />
                  ))}
                </View>
              </CreateFieldRow>

              {showsSound ? (
                <CreateFieldRow
                  description="Just for this checkpoint"
                  expanded={expandedField === 'sound'}
                  onPress={() => toggleField('sound')}
                  title="Sound"
                  value={soundLabel ?? 'Same as the rest'}>
                  <SoundscapePicker inheritFrom={globalSoundId} onChange={details.setSoundId} value={soundId} />
                </CreateFieldRow>
              ) : null}

              <CreateFieldRow
                description={
                  proof.value === 'scan'
                    ? 'Where the proof code lives'
                    : proof.value === 'tag' ? 'Where the tag is' : 'Where you do it'
                }
                expanded={expandedField === 'place'}
                onPress={() => toggleField('place')}
                title="Place or object"
                value={placeObject.trim() || 'Optional'}>
                <AppInput
                  autoCapitalize="words"
                  label="Place or object"
                  onChangeText={details.setEnteredPlace}
                  placeholder="Mailbox, front door..."
                  value={placeObject}
                />
              </CreateFieldRow>

              <CreateFieldRow
                description="Anything useful to remember"
                expanded={expandedField === 'notes'}
                onPress={() => toggleField('notes')}
                title="Notes"
                value={notes.trim() ? 'Added' : 'Optional'}>
                <AppInput
                  label="Notes"
                  multiline
                  onChangeText={details.setNotes}
                  placeholder="Outside by the front entrance."
                  value={notes}
                />
              </CreateFieldRow>
            </MoreDisclosure>
          </View>
        </Animated.View>
      </DisclosureReveal.Provider>
    </DisclosureReport.Provider>
  );
}

const styles = StyleSheet.create({
  detailsLayout: {
    gap: Spacing.xl,
  },
  optionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  stepProgressBlock: {
    paddingBottom: Spacing.xl,
  },
  summary: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.md,
  },
  fieldList: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
