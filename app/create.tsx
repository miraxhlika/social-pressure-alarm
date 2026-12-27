import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';

import { CreateFooter } from '@/components/create/create-footer';
import { CreateSummaryLine } from '@/components/create/create-summary';
import { CreateDetailsStep } from '@/components/create/details-step';
import { LinkCodeStep } from '@/components/create/link-code-step';
import { CreateStepProgress } from '@/components/create/step-progress';
import { TagLinkStep } from '@/components/tag-link-step';
import { AppScreen } from '@/components/ui/app-screen';
import { FlowTopBar } from '@/components/ui/flow-primitives';
import { Gutter, Spacing } from '@/constants/theme';
import { useCodeSticker } from '@/hooks/use-code-sticker';
import { useCreateAttention } from '@/hooks/use-create-attention';
import { useCreateDetails } from '@/hooks/use-create-details';
import { useCreateErrors } from '@/hooks/use-create-errors';
import { useCreateLeave } from '@/hooks/use-create-leave';
import { useCreateLoad } from '@/hooks/use-create-load';
import { useCreateParams } from '@/hooks/use-create-params';
import { useCreateProof } from '@/hooks/use-create-proof';
import { useCreateRoutine } from '@/hooks/use-create-routine';
import { useCreateSave } from '@/hooks/use-create-save';
import { useCreateSchedule } from '@/hooks/use-create-schedule';
import { useCreateSharing } from '@/hooks/use-create-sharing';
import { useCreateSteps } from '@/hooks/use-create-steps';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { getProof, getProofFields } from '@/lib/checkpoint-completion';
import { getWalkFallbackNote } from '@/lib/checkpoint-steps-plan';
import { isTagReaderAvailable } from '@/lib/checkpoint-tag';
import { FIRST_RUN_GRACE_SECONDS, getCheckpointTemplate } from '@/lib/checkpoint-templates';
import { getFooter, getSaveHelper } from '@/lib/create-footer-plan';
import { type FormErrors, getFormErrors, getWindowError } from '@/lib/create-save-plan';
import { createFirstRunTime } from '@/lib/create-schedule-plan';
import { getCreateSummary } from '@/lib/create-summary-plan';
import { haptics } from '@/lib/haptics';
import { openNotificationSettingsAsync } from '@/lib/notifications';
import type { Alarm } from '@/types/alarm';

const SETUP_STEP_BY_CREATE_STEP = { 1: 'schedule', 2: 'proof_code' } as const;

/** Makes, edits or copies a checkpoint: the form, and a second step when it needs a code or a tag. */
export default function CreateAlarmScreen() {
  const router = useRouter();
  const form = useCreateParams();
  const { isEditMode, isFromSetup, params, returnTo } = form;
  const [sourceAlarm, setSourceAlarm] = useState<Alarm | null>(null);
  const { clearAll, clearCode, clearLabel, clearSchedule, clearWindow, errors, setErrors } = useCreateErrors();
  const steps = useCreateSteps();
  const { activeStep, goToStep, scrollRef } = steps;
  const sharing = useCreateSharing();
  const details = useCreateDetails(clearLabel);
  const schedule = useCreateSchedule(clearSchedule);
  const attention = useCreateAttention({
    clearWindowError: clearWindow,
    editedAlarmId: isEditMode ? sourceAlarm?.id : undefined,
    schedule,
    useCaseType: details.useCaseType,
  });
  const proof = useCreateProof({
    clearError: clearCode,
    onMissing: () =>
      setErrors((current) => ({
        ...current,
        expectedQrPayload: 'Scan or choose a saved proof code before testing it.',
      })),
    userId: sharing.user?.id,
  });
  const { code, tag } = proof;
  const { scanner } = code;
  const { globalSoundId, isFirstCheckpoint } = useCreateLoad({
    attention,
    clearErrors: clearAll,
    details,
    form,
    loadTag: tag.load,
    proofCode: code,
    schedule,
    setProof: proof.setValue,
    setSourceAlarm,
    sharing,
    steps,
  });

  const isTag = proof.value === 'tag';
  // The category's example place only makes sense when there is a code or a tag to walk to.
  const placeObject =
    details.enteredPlace ?? (proof.needsLink ? getCheckpointTemplate(details.useCaseType).defaultPlace : '');
  const windowSeconds = Number.parseInt(attention.windowSeconds, 10);
  const sticker = useCodeSticker(code.payload, placeObject.trim() || details.label.trim() || 'Checkpoint');
  const chooseRoutine = useCreateRoutine({
    attention,
    details,
    isEditMode,
    isFirstCheckpoint,
    placeObject,
    proof,
    schedule,
  });

  const goBackToDetails = () => {
    goToStep(1);
    scanner.hide();
  };

  const confirmInstead = () => {
    proof.setValue('confirm');
    clearCode();
    goBackToDetails();
  };

  const showErrors = (found: FormErrors) => {
    if (found.label) {
      steps.focusName();
    } else if (found.schedule) {
      steps.showTop();
    } else if (found.gracePeriodSeconds) {
      steps.showMoreField('window');
    } else {
      steps.setActiveStep(2);
    }
  };

  const goToLinkStep = () => {
    const found = getFormErrors({
      attention: attention.attention,
      label: details.label,
      scheduleError: schedule.getError(),
      windowSeconds,
    });

    if (Object.keys(found).length > 0) {
      setErrors((current) => ({ ...current, ...found }));
      haptics.warning();
      showErrors(found);
      return;
    }

    // Only an explicit scan requests camera access. Notifications wait until save.
    goToStep(2);
  };

  const validate = () => {
    if (isTag && !tag.isLinked) {
      steps.setActiveStep(2);
      return false;
    }

    const found = getFormErrors({
      attention: attention.attention,
      isCodeMissing: proof.value === 'scan' && !code.isLinked,
      label: details.label,
      scheduleError: schedule.getError(),
      windowSeconds,
    });
    setErrors(found);

    if (Object.keys(found).length === 0) {
      return true;
    }

    haptics.warning();
    showErrors(found);
    return false;
  };

  const { isRunning, isSaving, save } = useCreateSave({
    asksForSteps: proof.asksForSteps,
    attention,
    fields: {
      hour: schedule.time.getHours(),
      minute: schedule.time.getMinutes(),
      label: details.label,
      useCaseType: details.useCaseType,
      placeObject,
      notes: details.notes,
      ...getProofFields(proof.value, tag.link.tagId),
      expectedQrPayload: code.payload,
      proofCodeType: code.codeType,
      checklistItems: details.checklistItems,
      soundId: details.soundId,
      // Where nobody was asked, what was saved before stays, also when that is nothing.
      attention: attention.canChooseAttention ? attention.attention : sourceAlarm?.attention,
      stillUpMinutes: attention.stillUpMinutes,
      repeatSchedule: schedule.repeatSchedule,
      repeatDays: schedule.repeatDays,
      gracePeriodSeconds: windowSeconds,
      socialSettings: sharing.settings,
    },
    form,
    isSignedIn: Boolean(sharing.user),
    onCrowded: () => steps.setActiveStep(1),
    requestSteps: proof.requestSteps,
    scheduleDate: schedule.scheduleDate,
    sourceAlarm,
    time: schedule.time,
    validate,
  });
  const close = useCreateLeave({
    isLinking: activeStep === 2,
    isSaveRunning: isRunning,
    isSaving,
    onBackToDetails: goBackToDetails,
    returnTo,
  });

  const isSettingUp = isFirstCheckpoint && !isEditMode;
  useEffect(() => {
    if (isSettingUp) {
      void trackAnalyticsEvent('setup_step_viewed', { step: SETUP_STEP_BY_CREATE_STEP[activeStep] });
    }
  }, [activeStep, isSettingUp]);

  const showsCameraFallback =
    !scanner.isVisible &&
    !scanner.isGranted &&
    (scanner.purpose === 'test' || (proof.value === 'scan' && !code.isLinked && code.linkMode === 'scan')) &&
    (scanner.canAskAgain === false || scanner.message !== '');
  const needsCameraFirst = activeStep === 2 && showsCameraFallback && scanner.purpose !== 'test';
  useEffect(() => {
    if (needsCameraFirst) {
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [needsCameraFirst, scrollRef]);

  const { fontScale } = useWindowDimensions();
  const saveLabel = fontScale >= 2 ? 'Save' : isEditMode ? 'Save changes' : 'Save checkpoint';
  const footer = getFooter({
    activeStep,
    canSave: proof.canSave,
    isAlarmChosen: attention.isAlarmChosen,
    isReadingTag: tag.isReading,
    isTag,
    notifications: attention.notifications,
    reach: attention.reach,
    saveHelper: getSaveHelper({
      asksForSteps: proof.asksForSteps,
      isAlarmChosen: attention.isAlarmChosen,
      isSummaryShown: activeStep === 1,
      reach: attention.reach,
    }),
    saveLabel,
    tagTaps: tag.link.firstTagId ? 1 : 0,
  });
  const runFooterAction = {
    save,
    'go-to-link': goToLinkStep,
    'open-settings': openNotificationSettingsAsync,
    'scan-code': code.scan,
    'tap-tag': tag.tap,
  }[footer.action];

  const summary = getCreateSummary(
    {
      canTapTag: isTagReaderAvailable(),
      canWalk: getWalkFallbackNote(proof.stepAccess) === null,
      // An edit can be on a day off.
      firstRun: isEditMode ? null : schedule.firstRun,
      formattedTime: schedule.formattedTime,
      isAlarmRefused: attention.isAlarmRefused,
      isWindowValid: getWindowError(windowSeconds, attention.attention) === undefined,
      proof: proof.value,
      reach: attention.reach,
      repeatDays: schedule.repeatDays,
      repeatSchedule: schedule.repeatSchedule,
      scheduleDate: schedule.scheduleDate,
      time: schedule.time,
      windowSeconds,
    },
    schedule.now
  );
  const summaryLine = (
    <CreateSummaryLine
      onPress={() => {
        if (summary.kind === 'past') {
          steps.showDays();
        } else {
          steps.showMoreField('window');
        }
      }}
      summary={summary}
    />
  );
  // Large text would fill the screen with it, so there it scrolls with the form.
  const isSummaryInForm = fontScale >= 1.3;

  const linkStepTitle = isTag ? 'Your tag' : 'Proof code';
  const stepLabel = activeStep === 2 ? linkStepTitle : 'Details';
  const stepStage =
    activeStep === 2
      ? isTag ? (tag.isLinked ? 'Tag linked' : 'Tap it twice') : code.isLinked ? 'Code linked' : 'Choose a code'
      : proof.needsLink ? `Next · ${linkStepTitle}`
      : details.label.trim() ? 'Ready to save' : 'Not named yet';
  const stepProgress = (
    <CreateStepProgress current={activeStep} label={stepLabel} stageName={stepStage} total={proof.needsLink ? 2 : 1} />
  );

  return (
    <View style={styles.createRoot}>
      <AppScreen
        key={activeStep}
        contentStyle={styles.screenContent}
        footer={
          needsCameraFirst && !code.isLinked ? null : (
            <CreateFooter
              footer={footer}
              isSaving={isSaving}
              isTimingBlocked={attention.isTimingBlocked}
              onDone={steps.dismissKeyboard}
              onPress={() => void runFooterAction()}
              summary={activeStep === 1 && !isSummaryInForm ? summaryLine : null}
            />
          )
        }
        keyboardAware
        scrollProps={{
          contentInsetAdjustmentBehavior: 'never',
          onLayout: () => steps.handleStepLayout(`${stepLabel}. ${stepStage}.`),
          onScrollBeginDrag: () => steps.releaseScrollRef.current?.(),
          keyboardDismissMode: Platform.OS === 'ios' ? 'interactive' : 'on-drag',
        }}
        scrollRef={scrollRef}>
        <FlowTopBar
          leftAccessibilityLabel={
            activeStep === 2
              ? 'Back to create checkpoint'
              : isFromSetup
                ? 'Back to first checkpoint'
                : 'Close create checkpoint'
          }
          leftIcon={activeStep === 1 && !isFromSetup ? 'close' : 'chevron-back'}
          onLeftPress={activeStep === 1 ? close : goBackToDetails}
          subtitle={
            activeStep !== 2
              ? undefined
              : isTag ? 'The tag you’ll tap to check in.' : 'The code you’ll scan to check in.'
          }
          title={activeStep === 2 ? linkStepTitle : isEditMode ? 'Edit checkpoint' : 'New checkpoint'}
        />

        {proof.needsLink && activeStep !== 1 ? stepProgress : null}

        {activeStep === 1 ? (
          <CreateDetailsStep
            attention={attention}
            details={details}
            errors={errors}
            globalSoundId={globalSoundId}
            isForCircle={Boolean(params.prefillCircleId)}
            key={details.loadRevision}
            onLinkPress={goToLinkStep}
            onOpenAccount={() => router.push('/account')}
            onOpenCircles={() => router.push('/circles')}
            onRoutineChange={chooseRoutine}
            onRoutineSuggested={
              isEditMode || form.isReuseMode
                ? undefined
                : (useCaseType) => {
                    chooseRoutine(useCaseType, { isShortcut: true });
                    schedule.suggestTime(createFirstRunTime(useCaseType));
                  }
            }
            placeObject={placeObject}
            proof={proof}
            savedProof={sourceAlarm ? getProof(sourceAlarm) : null}
            schedule={schedule}
            sharing={sharing}
            showStepProgress={proof.needsLink}
            stepProgress={stepProgress}
            steps={steps}
            suggestedWindowSeconds={
              isFirstCheckpoint ? FIRST_RUN_GRACE_SECONDS : getCheckpointTemplate(details.useCaseType).gracePeriodSeconds
            }
            summary={isSummaryInForm ? summaryLine : null}
            nameInputRef={steps.nameInputRef}
            releaseScrollRef={steps.releaseScrollRef}
            scrollRef={scrollRef}
          />
        ) : isTag ? (
          <TagLinkStep link={tag.link} onClear={tag.clear} onUseConfirmInstead={confirmInstead} />
        ) : (
          <LinkCodeStep
            code={code}
            error={errors.expectedQrPayload}
            onScannerLayout={(y) => scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: false })}
            onUseConfirmInstead={confirmInstead}
            shouldShowCameraFallback={showsCameraFallback}
            sticker={sticker}
          />
        )}
      </AppScreen>
    </View>
  );
}

const styles = StyleSheet.create({
  createRoot: {
    flex: 1,
  },
  screenContent: {
    gap: Spacing.xl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.sm,
  },
});
