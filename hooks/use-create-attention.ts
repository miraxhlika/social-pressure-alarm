import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { useAskToReach } from '@/hooks/use-ask-to-reach';
import type { CreateSchedule } from '@/hooks/use-create-schedule';
import { useCrowdingAlarm } from '@/hooks/use-crowding-alarm';
import { fitWindow, getReach, type WindowChoice } from '@/lib/attention-choice-plan';
import { getDefaultAttention } from '@/lib/attention-plan';
import { combineDateAndTime } from '@/lib/create-schedule-plan';
import { getExactAlarmAccessState } from '@/lib/exact-alarm-access';
import { getNotificationPermissionState, type NotificationPermissionState } from '@/lib/notifications';
import type { Alarm, CheckpointAttention, StillUpMinutes, UseCaseType } from '@/types/alarm';

/**
 * Whether it rings or reminds, for how long, and what this phone allows. The window is here too,
 * because choosing an alarm can make it longer.
 */
export function useCreateAttention({
  clearWindowError,
  editedAlarmId,
  schedule: { repeatDays, repeatSchedule, scheduleDate, time },
  useCaseType,
}: {
  clearWindowError: () => void;
  editedAlarmId: string | undefined;
  schedule: Pick<CreateSchedule, 'repeatDays' | 'repeatSchedule' | 'scheduleDate' | 'time'>;
  useCaseType: UseCaseType;
}) {
  const { alarmAccess, askToReach, canChooseAttention, explainRefusal } = useAskToReach();
  // Null until someone picks one, so it follows the category.
  const [pickedAttention, setPickedAttention] = useState<CheckpointAttention | null>(null);
  // Undefined until someone picks, and that is off.
  const [stillUpMinutes, setStillUpMinutes] = useState<StillUpMinutes | undefined>(undefined);
  const [windowChoice, setWindowChoice] = useState<WindowChoice>({ seconds: '120', raisedFrom: null });
  // One that someone set is never replaced by a routine's suggestion.
  const [isWindowSet, setIsWindowSet] = useState(false);
  const [loadedWindowSeconds, setLoadedWindowSeconds] = useState(120);
  // What the window was last made to fit. Null makes it fit again.
  const [fittedAttention, setFittedAttention] = useState<CheckpointAttention | null>(null);
  // The other checkpoints, because two alarms can't start close together.
  const [savedAlarms, setSavedAlarms] = useState<Alarm[]>([]);
  const [notifications, setNotifications] = useState<NotificationPermissionState>('undetermined');
  const [isTimingBlocked, setIsTimingBlocked] = useState(false);

  const chosenAttention = pickedAttention ?? (canChooseAttention ? getDefaultAttention(useCaseType) : 'reminder');
  const start = useMemo(
    () => ({
      id: editedAlarmId,
      hour: time.getHours(),
      minute: time.getMinutes(),
      repeatSchedule,
      repeatDays: repeatSchedule === 'custom' ? repeatDays : undefined,
      scheduledFor:
        repeatSchedule === 'once'
          ? combineDateAndTime(scheduleDate, time).toISOString()
          : undefined,
    }),
    [editedAlarmId, repeatDays, repeatSchedule, scheduleDate, time]
  );
  const crowding = useCrowdingAlarm({ alarms: savedAlarms, chosen: chosenAttention, start });
  const attention = crowding.attention;

  if (fittedAttention !== attention) {
    setFittedAttention(attention);
    setWindowChoice((current) => fitWindow(current, attention));
    clearWindowError();
  }

  const refreshNotifications = useCallback(async () => {
    setNotifications(
      await getNotificationPermissionState().catch(() => 'undetermined' as NotificationPermissionState)
    );
    setIsTimingBlocked((await getExactAlarmAccessState().catch(() => 'unsupported')) === 'inexact');
  }, []);

  useEffect(() => {
    void refreshNotifications();

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void refreshNotifications();
      }
    });

    return () => subscription.remove();
  }, [refreshNotifications]);

  /** It is made to fit the attention again. */
  const loadWindow = useCallback((seconds: number, isSet: boolean) => {
    setWindowChoice({ seconds: String(seconds), raisedFrom: null });
    setLoadedWindowSeconds(seconds);
    setIsWindowSet(isSet);
    setFittedAttention(null);
  }, []);

  const load = useCallback((saved: { attention: CheckpointAttention | null; stillUpMinutes: StillUpMinutes | undefined }) => {
    setPickedAttention(saved.attention);
    setStillUpMinutes(saved.stillUpMinutes);
  }, []);

  return {
    alarmAccess,
    attention,
    canChooseAttention,
    chosenAttention,
    crowding,
    /** An alarm is saved either way. A reminder with notifications off would never be noticed. */
    isAlarmChosen: canChooseAttention && attention === 'alarm',
    /** It was picked, and iOS doesn't allow it, so it comes as a reminder. */
    isAlarmRefused: canChooseAttention && attention === 'alarm' && alarmAccess === 'denied',
    isTimingBlocked,
    /** What the form opened with, or what the routine suggests. */
    loadedWindowSeconds,
    notifications,
    reach: getReach({ access: alarmAccess, attention, notifications }),
    start,
    stillUpMinutes,
    windowRaisedFrom: windowChoice.raisedFrom,
    windowSeconds: windowChoice.seconds,
    askToReach,
    explainRefusal,
    load,
    loadWindow,
    setNotifications,
    setPickedAttention,
    setSavedAlarms,
    setStillUpMinutes,
    suggestWindow: (seconds: number) => {
      if (!isWindowSet) {
        loadWindow(seconds, false);
        clearWindowError();
      }
    },
    changeWindow: (seconds: string) => {
      setWindowChoice({ seconds, raisedFrom: null });
      setIsWindowSet(true);
      clearWindowError();
    },
  };
}

export type CreateAttention = ReturnType<typeof useCreateAttention>;
