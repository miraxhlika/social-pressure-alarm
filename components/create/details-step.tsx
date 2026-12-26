import { type ReactNode, type RefObject, useState } from 'react';
import { StyleSheet, View, type ScrollViewInstance, type TextInputInstance } from 'react-native';
import Animated, { type AnimatedRef } from 'react-native-reanimated';

import { AttentionField } from '@/components/create/attention-field';
import { ChecklistEditor } from '@/components/create/checklist-editor';
import { DisclosureContent, DisclosureReport, useDisclosureScroll } from '@/components/create/disclosure';
import { CreateFieldRow } from '@/components/create/field-row';
import { MoreOptionsDisclosure } from '@/components/create/more-options';
import { OptionChip } from '@/components/create/option-chip';
import { ProofField } from '@/components/create/proof-field';
import { RepeatField } from '@/components/create/repeat-field';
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
import type { CheckpointProof } from '@/lib/checkpoint-completion';
import { CHECKPOINT_TEMPLATES, getCheckpointTemplate } from '@/lib/checkpoint-templates';
import type { FormErrors } from '@/lib/create-save-plan';
import { getNotificationSoundOption, type NotificationSoundId } from '@/lib/notification-sounds';
import { MAX_CHECKPOINT_NAME_LENGTH, type UseCaseType } from '@/types/alarm';

/** The form itself. Everything on it is in place before the code step. */
export function CreateDetailsStep({
  attention,
  details,
  errors,
  globalSoundId,
  guidedFirstRun,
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
}: {
  attention: CreateAttention;
  details: CreateDetails;
  errors: FormErrors;
  globalSoundId: NotificationSoundId;
  guidedFirstRun: boolean;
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
  steps: Pick<CreateSteps, 'dismissKeyboard' | 'expandedField' | 'setExpandedField' | 'toggleField'>;
}) {
  const colors = getAppColors(useColorScheme());
  const { dismissKeyboard, expandedField, toggleField } = steps;
  const [initialName] = useState(details.label);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [isCalendarVisible, setIsCalendarVisible] = useState(false);
  const { headroomStyle, report } = useDisclosureScroll(scrollRef, releaseScrollRef);
  const template = getCheckpointTemplate(details.useCaseType);
  const { checklistItems, notes, soundId } = details;
  const showsAccessNote = attention.isAlarmChosen && attention.alarmAccess === 'denied';
  // Alarms use the bundled alarm tone. This one is only for reminders.
  const showsSound = !attention.isAlarmChosen || showsAccessNote;
  const sharingField = (
    <SharingField
      expanded={expandedField === 'accountability'}
      onOpenAccount={onOpenAccount}
      onOpenCircles={onOpenCircles}
      onToggle={() => toggleField('accountability')}
      sharing={sharing}
    />
  );

  return (
    <DisclosureReport.Provider value={report}>
      <Animated.View style={[styles.detailsLayout, headroomStyle]}>
        <View>
          {/* Choosing a code adds a step while this form is in use, so it must not push the form down. */}
          <DisclosureContent expanded={showStepProgress} keepsPlaceBelow>
            <View style={styles.stepProgressBlock}>{stepProgress}</View>
          </DisclosureContent>
          <AppInput
            autoCapitalize="sentences"
            error={errors.label}
            accessibilityLabel="Checkpoint name"
            maxLength={MAX_CHECKPOINT_NAME_LENGTH}
            onChangeText={details.changeLabel}
            onFocus={() => {
              steps.setExpandedField(null);
              setShowMoreOptions(false);
            }}
            placeholder="Checkpoint name"
            variant="title"
            ref={nameInputRef}
            defaultValue={initialName}
            autoCorrect={false}
            onEndEditing={(event) => details.changeLabel(event.nativeEvent.text)}
          />
        </View>

        <TimeField error={errors.schedule} schedule={schedule} />

        {attention.canChooseAttention ? (
          <AttentionField attention={attention} showsAccessNote={showsAccessNote} />
        ) : null}

        <View style={[styles.fieldList, { borderTopColor: colors.line }]}>
          {isForCircle ? sharingField : null}
          <RepeatField
            expanded={expandedField === 'schedule'}
            isCalendarVisible={isCalendarVisible}
            onCalendarVisibleChange={setIsCalendarVisible}
            onToggle={() => toggleField('schedule')}
            schedule={schedule}
          />
          <WindowField
            attention={attention}
            error={errors.gracePeriodSeconds}
            expanded={expandedField === 'window'}
            onToggle={() => toggleField('window')}
            proof={proof.value}
            showsAccessNote={showsAccessNote}
          />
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
        </View>

        <MoreOptionsDisclosure
          expanded={showMoreOptions}
          onToggle={() => {
            dismissKeyboard();
            setShowMoreOptions((currentValue) => !currentValue);
          }}
          subtitle={
            `Category, ${showsSound ? 'sound, ' : ''}${guidedFirstRun || isForCircle ? '' : 'sharing, '}location, and notes`
          }>
          <View>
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
                value={soundId ? getNotificationSoundOption(soundId).label : 'Same as the rest'}>
                <SoundscapePicker inheritFrom={globalSoundId} onChange={details.setSoundId} value={soundId} />
              </CreateFieldRow>
            ) : null}

            {!guidedFirstRun && !isForCircle ? sharingField : null}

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
          </View>
        </MoreOptionsDisclosure>
      </Animated.View>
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
  fieldList: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
