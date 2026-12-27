import { useNavigation, useRouter } from 'expo-router';
import { useRef, useState } from 'react';

import type { CreateAttention } from '@/hooks/use-create-attention';
import type { useCreateParams } from '@/hooks/use-create-params';
import { readCrowding } from '@/hooks/use-crowding-alarm';
import type { StepAccess } from '@/lib/checkpoint-steps-plan';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { createNextAlarmDateForSchedule, readAlarmStore, saveNewAlarm, updateAlarm } from '@/lib/alarms';
import { getRepeatRule } from '@/lib/alarm-schedule';
import { hasRing } from '@/lib/attention-choice-plan';
import { combineDateAndTime } from '@/lib/create-schedule-plan';
import { type FormFields, buildCheckpoint, getSaveWarnings } from '@/lib/create-save-plan';
import { getExactAlarmAccessState } from '@/lib/exact-alarm-access';
import {
  cancelAlarmNotificationAsync,
  cancelAlarmNotificationsForAlarmAsync,
  getNotificationPermissionState,
  openNotificationSettingsAsync,
  scheduleAlarmNotificationAsync,
} from '@/lib/notifications';
import { finishOnboarding, leaveSetup } from '@/lib/onboarding';
import { readPendingCircleInvite } from '@/lib/social/pending-invite';
import { useAppDialog } from '@/providers/app-dialog-provider';
import type { Alarm } from '@/types/alarm';

/** Saves the checkpoint once: asks iOS for what it needs, schedules it, stores it and leaves the form. */
export function useCreateSave({
  asksForSteps,
  attention: {
    alarmAccess,
    askToReach,
    attention,
    explainRefusal,
    isAlarmChosen,
    notifications,
    setNotifications,
    setSavedAlarms,
    start,
  },
  fields,
  form: { isEditMode, isFromSetup, isReuseMode, returnTo },
  isSignedIn,
  onCrowded,
  requestSteps,
  scheduleDate,
  sourceAlarm,
  time,
  validate,
}: {
  asksForSteps: boolean;
  attention: CreateAttention;
  fields: FormFields;
  form: ReturnType<typeof useCreateParams>;
  isSignedIn: boolean;
  /** Another alarm took the time while the form was open. */
  onCrowded: () => void;
  requestSteps: () => Promise<StepAccess>;
  scheduleDate: Date;
  sourceAlarm: Alarm | null;
  time: Date;
  /** Shows what is wrong. True when it can be saved. */
  validate: () => boolean;
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const { alert, confirm } = useAppDialog();
  const [isSaving, setIsSaving] = useState(false);
  const inFlight = useRef(false);
  const newAlarmId = useRef<string | null>(null);
  const editedAlarm = isEditMode ? sourceAlarm : null;

  const leave = async (saved: Alarm, offerAlarmTest: boolean) => {
    const receipt = { savedCheckpoint: saved.id, offerAlarmTest: offerAlarmTest ? '1' : undefined };

    if (isFromSetup) {
      leaveSetup(router, (await readPendingCircleInvite()) ? '/circles' : { pathname: '/', params: receipt });
    } else if (returnTo === '/') {
      router.dismissTo({ pathname: returnTo, params: receipt });
    } else if (returnTo === '/alarms') {
      router.dismissTo({ pathname: returnTo, params: { savedCheckpoint: saved.id } });
    } else {
      router.dismissTo(returnTo);
    }
  };

  const save = async () => {
    // State updates do not disable the button until React renders again. Guard the
    // mutation synchronously so rapid presses cannot create two checkpoints.
    if (inFlight.current) {
      return;
    }

    inFlight.current = true;

    if (!validate()) {
      inFlight.current = false;
      return;
    }

    setIsSaving(true);

    let scheduledAlarmId: string | undefined;
    let scheduledNotificationIds: string[] | undefined;
    let didNavigateAway = false;

    try {
      const store = await readAlarmStore();
      // Another alarm may have arrived from the account while this form was open.
      const newCrowding = isAlarmChosen
        ? readCrowding({ ...start, id: start.id ?? newAlarmId.current ?? undefined }, store.alarms, alarmAccess)
        : null;

      if (newCrowding) {
        setSavedAlarms(store.alarms);
        onCrowded();
        await alert({
          title: 'Only a reminder fits here now',
          description: newCrowding.reason,
          icon: 'notifications-outline',
        });
        return;
      }

      const asked = await askToReach(attention);
      setNotifications(
        await getNotificationPermissionState().catch(() => (asked.reach === 'nothing' ? 'denied' : notifications))
      );

      if (asked.reach === 'nothing' && !isAlarmChosen) {
        const openSettings = await confirm({
          title: 'Turn on notifications',
          description: 'Enable notifications in Settings, then return here to save this checkpoint.',
          confirmLabel: 'Open Settings',
          cancelLabel: 'Not now',
          icon: 'notifications-outline',
        });
        if (openSettings) void openNotificationSettingsAsync().catch(() => null);
        return;
      }

      // Now, not at 7 in the morning. A no still saves, because there is a button to hold instead.
      const didRefuseSteps = asksForSteps && (await requestSteps()) === 'denied';

      // Keep one stable identity for this screen's creation attempt. If a later
      // navigation regression retries the save, persistence can update the same
      // checkpoint instead of inserting another one.
      newAlarmId.current ??= `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const alarmId = editedAlarm?.id ?? newAlarmId.current;
      const baseAlarm = buildCheckpoint(fields, { edited: editedAlarm, id: alarmId });

      const oneTimeRun =
        fields.repeatSchedule === 'once' ? combineDateAndTime(scheduleDate, time).toISOString() : undefined;
      const scheduled =
        asked.reach === 'nothing'
          ? null
          : await scheduleAlarmNotificationAsync(baseAlarm, oneTimeRun ? { scheduledFor: oneTimeRun } : undefined);
      scheduledAlarmId = alarmId;
      scheduledNotificationIds = scheduled?.notificationIds;

      if (editedAlarm?.notificationIds) {
        // An alarm that didn't change keeps its rings, and those are in use.
        await cancelAlarmNotificationAsync(
          editedAlarm.notificationIds.filter((id) => !scheduledNotificationIds?.includes(id))
        );
      }

      const nextAlarm: Alarm = {
        ...baseAlarm,
        notificationIds: scheduled?.notificationIds,
        notificationRegistrations: scheduled?.notificationRegistrations,
        scheduledFor:
          scheduled?.scheduledFor ??
          oneTimeRun ??
          createNextAlarmDateForSchedule(baseAlarm.hour, baseAlarm.minute, getRepeatRule(baseAlarm)).toISOString(),
        notificationStrategyKey: scheduled?.strategyKey,
      };

      if (editedAlarm) {
        await updateAlarm(nextAlarm);
      } else {
        await saveNewAlarm(nextAlarm);
        await trackAnalyticsEvent('recurring_checkpoint_saved', {
          useCaseType: nextAlarm.useCaseType,
          repeatSchedule: nextAlarm.repeatSchedule,
          gracePeriodSeconds: nextAlarm.gracePeriodSeconds,
          completionMethod: nextAlarm.completionMethod,
          checklistItemCount: nextAlarm.checklistItems?.length ?? 0,
          creationCountBeforeSave: store.lifetimeAlarmCreations,
          source: isReuseMode ? 'reuse' : 'new',
          socialMode: nextAlarm.socialSettings ? 'circle' : 'private',
        });
      }

      if (isFromSetup) {
        await trackAnalyticsEvent('use_case_selected', { source: 'onboarding', useCaseType: nextAlarm.useCaseType });
        await finishOnboarding({ isSignedIn }).catch(() => null);
      }

      const isRinging = hasRing(scheduled);
      const warnings = getSaveWarnings({
        didRefuseSteps,
        isExactTimingOff: (await getExactAlarmAccessState()) === 'inexact',
        isNothingSet: Boolean(scheduled?.isNothingSet),
        isRinging,
        omittedKinds: scheduled?.omittedKinds ?? [],
        reach: asked.reach,
      });

      if (warnings.length > 0) {
        await alert({
          title: 'Checkpoint saved with a warning',
          description: warnings.join(' '),
          icon: 'notifications-outline',
          tone: 'warning',
        });
      }

      if (isAlarmChosen) {
        await explainRefusal(asked);
      }

      // Closing this form while it saves uncovers setup, which still has to make way for Today.
      if (!isFromSetup && !navigation.isFocused()) return;
      didNavigateAway = true;
      await leave(nextAlarm, isRinging && (isFromSetup || asked.didAllowAlarms));
    } catch (error) {
      // By checkpoint, because an alarm has rings to remove as well.
      if (scheduledAlarmId) {
        await cancelAlarmNotificationsForAlarmAsync(scheduledAlarmId, scheduledNotificationIds).catch(() => null);
      }

      await alert({
        description: error instanceof Error ? error.message : 'The checkpoint could not be saved right now.',
        icon: 'cloud-offline-outline',
        title: 'Checkpoint not saved',
        tone: 'warning',
      });
    } finally {
      inFlight.current = false;
      if (!didNavigateAway) {
        setIsSaving(false);
      }
    }
  };

  return { isRunning: () => inFlight.current, isSaving, save };
}
