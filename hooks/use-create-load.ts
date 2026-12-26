import { useEffect, useState } from 'react';

import type { CreateAttention } from '@/hooks/use-create-attention';
import type { CreateDetails } from '@/hooks/use-create-details';
import type { useCreateParams } from '@/hooks/use-create-params';
import type { CreateSchedule } from '@/hooks/use-create-schedule';
import type { CreateSharing } from '@/hooks/use-create-sharing';
import type { CreateSteps } from '@/hooks/use-create-steps';
import type { ProofCode } from '@/hooks/use-proof-code';
import { ALARM_RUNTIME_CACHE_MAX_AGE_MS, hydrateAlarmRuntimeForCurrentUser, readAlarmStore } from '@/lib/alarms';
import { canonicalizeRepeatDays } from '@/lib/alarm-schedule';
import { normalizeAttention } from '@/lib/attention-plan';
import { type CheckpointProof, getProof, getProofCodeType } from '@/lib/checkpoint-completion';
import { getStepAccess } from '@/lib/checkpoint-steps';
import {
  FIRST_RUN_GRACE_SECONDS,
  getCheckpointTemplateDefaults,
  getDefaultProof,
  getEnteredPlace,
} from '@/lib/checkpoint-templates';
import {
  DEFAULT_CUSTOM_REPEAT_DAYS,
  createFirstRunTime,
  createInitialTime,
  normalizeRepeatScheduleParam,
  startOfLocalDay,
} from '@/lib/create-schedule-plan';
import { readPrefillRepeatDays, readPrefillTime } from '@/lib/first-setup-plan';
import { readNotificationPreferences } from '@/lib/notifications';
import type { NotificationSoundId } from '@/lib/notification-sounds';
import type { Alarm } from '@/types/alarm';

const NO_CODE = { payload: '', type: 'qr', capturedAt: null } as const;

/**
 * Fills the form when it opens: with a routine's suggestions, or with the checkpoint being edited
 * or copied. Everything passed in must keep its identity, or the form would fill itself again.
 */
export function useCreateLoad({
  attention: { load: loadAttention, loadWindow, setSavedAlarms },
  details: { load: loadDetails },
  form: { isEditMode, isFromSetup, isReuseMode, params },
  proofCode: { load: loadCode, setPresets },
  schedule: { load: loadSchedule },
  sharing: { load: loadSharing, startWithCircle },
  steps: { goToStep, setActiveStep },
  clearErrors,
  loadTag,
  setProof,
  setSourceAlarm,
}: {
  attention: Pick<CreateAttention, 'load' | 'loadWindow' | 'setSavedAlarms'>;
  clearErrors: () => void;
  details: Pick<CreateDetails, 'load'>;
  form: ReturnType<typeof useCreateParams>;
  loadTag: (tagId: string | undefined) => void;
  proofCode: Pick<ProofCode, 'load' | 'setPresets'>;
  schedule: Pick<CreateSchedule, 'load'>;
  setProof: (proof: CheckpointProof) => void;
  setSourceAlarm: (alarm: Alarm | null) => void;
  sharing: Pick<CreateSharing, 'load' | 'startWithCircle'>;
  steps: Pick<CreateSteps, 'goToStep' | 'setActiveStep'>;
}) {
  const [globalSoundId, setGlobalSoundId] = useState<NotificationSoundId>('terracotta-chime');
  const [isFirstCheckpoint, setIsFirstCheckpoint] = useState(false);

  useEffect(() => {
    const loadFormData = async () => {
      const store = await hydrateAlarmRuntimeForCurrentUser({
        maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS,
      }).catch(() => readAlarmStore());
      setPresets(store.checkpointPresets);
      setSavedAlarms(store.alarms);
      void readNotificationPreferences()
        .then((preferences) => setGlobalSoundId(preferences.soundId ?? 'default'))
        .catch(() => null);
      setIsFirstCheckpoint(isFromSetup || (store.lifetimeAlarmCreations === 0 && store.successHistory.length === 0));
      clearErrors();

      if (!params.alarmId || (!isEditMode && !isReuseMode)) {
        const template = getCheckpointTemplateDefaults(params.prefillUseCaseType);
        const prefilledWindow = Number.parseInt(params.prefillGracePeriodSeconds ?? '', 10);
        const shouldGuideFirstRun = isFromSetup || store.lifetimeAlarmCreations === 0;
        const prefilledTime = readPrefillTime(params.prefillTime);
        const prefilledDays = readPrefillRepeatDays(params.prefillRepeatDays);
        const prefilledRepeat = prefilledDays ? canonicalizeRepeatDays(prefilledDays) : null;
        const suggestedProof = getDefaultProof(template.useCaseType, {
          canWalk: getStepAccess() !== 'unavailable',
        });
        const time = shouldGuideFirstRun ? createFirstRunTime(template.useCaseType) : createInitialTime();
        if (prefilledTime) {
          time.setHours(prefilledTime.hour, prefilledTime.minute, 0, 0);
        }

        setSourceAlarm(null);
        loadDetails({
          checklistItems: [],
          label: typeof params.prefillLabel === 'string' ? params.prefillLabel : template.label,
          notes: '',
          place: null,
          soundId: undefined,
          useCaseType: template.useCaseType,
        });
        // Setup saves without a code, so its full form starts that way too.
        setProof(isFromSetup && suggestedProof === 'scan' ? 'confirm' : suggestedProof);
        loadTag(undefined);
        loadCode(NO_CODE);
        startWithCircle(params.prefillCircleId ?? null);
        loadSchedule({
          time,
          pickedDate: null,
          repeatSchedule:
            prefilledRepeat?.repeatSchedule ??
            normalizeRepeatScheduleParam(params.prefillRepeatSchedule, template.repeatSchedule),
          repeatDays: prefilledRepeat?.repeatDays,
        });
        loadAttention({ attention: normalizeAttention(params.prefillAttention) ?? null, stillUpMinutes: undefined });
        loadWindow(
          Number.isFinite(prefilledWindow) && prefilledWindow >= 15
            ? prefilledWindow
            : shouldGuideFirstRun
              ? FIRST_RUN_GRACE_SECONDS
              : template.gracePeriodSeconds
        );
        // Someone from setup has just picked the days.
        goToStep(1, shouldGuideFirstRun && !isFromSetup ? 'schedule' : null);
        return;
      }

      const alarm = store.alarms.find((candidate) => candidate.id === params.alarmId) ?? null;
      setActiveStep(1);
      setSourceAlarm(alarm);

      if (!alarm) {
        loadDetails({
          checklistItems: [],
          label: '',
          notes: '',
          place: null,
          soundId: undefined,
          useCaseType: 'custom',
        });
        setProof('confirm');
        loadTag(undefined);
        loadCode(NO_CODE);
        loadSharing(undefined);
        loadAttention({ attention: null, stillUpMinutes: undefined });
        return;
      }

      const time = createInitialTime();
      const scheduledDate = alarm.isActive && alarm.scheduledFor ? new Date(alarm.scheduledFor) : null;
      const activeDate = scheduledDate && !Number.isNaN(scheduledDate.getTime()) ? scheduledDate : null;

      if (activeDate) {
        time.setHours(activeDate.getHours(), activeDate.getMinutes(), 0, 0);
      } else {
        time.setHours(alarm.hour, alarm.minute, 0, 0);
      }

      const savedProof = getProof(alarm);
      loadSchedule({
        time,
        pickedDate:
          alarm.repeatSchedule === 'once' && activeDate && activeDate.getTime() > Date.now()
            ? startOfLocalDay(activeDate)
            : null,
        repeatSchedule: alarm.repeatSchedule,
        repeatDays:
          alarm.repeatSchedule === 'custom' && alarm.repeatDays?.length ? alarm.repeatDays : DEFAULT_CUSTOM_REPEAT_DAYS,
      });
      loadDetails({
        checklistItems: alarm.checklistItems ?? [],
        label: alarm.label,
        notes: alarm.notes ?? '',
        // Saved with a code or a tag but without a place, it keeps its empty field instead of getting the example.
        place: getEnteredPlace(alarm) || (savedProof === 'scan' || savedProof === 'tag' ? '' : null),
        soundId: alarm.soundId,
        useCaseType: alarm.useCaseType,
      });
      setProof(savedProof);
      loadTag(alarm.proofTagId);
      loadCode({ payload: alarm.expectedQrPayload, type: getProofCodeType(alarm), capturedAt: alarm.createdAt });
      loadSharing(isEditMode ? alarm.socialSettings : undefined);
      // From before there was a choice, so it stays the reminder it has always been.
      loadAttention({ attention: alarm.attention ?? 'reminder', stillUpMinutes: alarm.stillUpMinutes });
      loadWindow(alarm.gracePeriodSeconds);
    };

    void loadFormData();
  }, [
    clearErrors,
    goToStep,
    isEditMode,
    isFromSetup,
    isReuseMode,
    loadAttention,
    loadCode,
    loadDetails,
    loadSchedule,
    loadSharing,
    loadTag,
    loadWindow,
    params.alarmId,
    params.prefillAttention,
    params.prefillCircleId,
    params.prefillGracePeriodSeconds,
    params.prefillLabel,
    params.prefillRepeatDays,
    params.prefillRepeatSchedule,
    params.prefillTime,
    params.prefillUseCaseType,
    setActiveStep,
    setPresets,
    setProof,
    setSavedAlarms,
    setSourceAlarm,
    startWithCircle,
  ]);

  return { globalSoundId, isFirstCheckpoint };
}
