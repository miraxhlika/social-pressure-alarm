import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';

import { getAttentionOnThisPhone, listCheckpointRings } from '@/lib/alarm-engine';
import { findOpenedRing, getNextRingMoment } from '@/lib/alarm-engine-plan';
import {
  getAlarmDeadlineTimestamp,
  getAlarmPhase,
  getNextActionableAlarm,
  hydrateAlarmRuntimeForCurrentUser,
  readLocalAlarmStore,
  updateAlarm,
} from '@/lib/alarms';
import { advanceRecurringOccurrence, createNextOccurrenceDate, getRepeatRule } from '@/lib/alarm-schedule';
import { todayDialFrame } from '@/lib/today-dial';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { getExactAlarmAccessState } from '@/lib/exact-alarm-access';
import { loadFeatureSwitches, refreshFeatureSwitches } from '@/lib/feature-switches';
import { addServerCardListener, isLiveActivitySupported, syncCheckpointLiveActivity } from '@/lib/live-activity';
import { finishDoneBackgroundWork, holdDoneTap, readDoneTaps } from '@/lib/lock-screen-done';
import { resolveNotificationResponseIntent } from '@/lib/notification-categories';
import {
  configureNotificationsAsync,
  scheduleCheckpointSnoozeAsync,
  syncWeeklyReviewReminderAsync,
} from '@/lib/notifications';
import { isRingingVisible } from '@/lib/ringing-presence';
import {
  getAvailableSnoozeMinutes,
  getSnoozedAlarmIds,
  recordAlarmSnooze,
} from '@/lib/snooze';
import { getSupabaseClient } from '@/lib/social/client';
import { sendCircleNudgeReply } from '@/lib/social/push';
import { flushAlarmEventQueue } from '@/lib/social/queue';
import { answerStillUp } from '@/lib/still-up';
import { Alarm } from '@/types/alarm';

const NOTIFICATION_ACTION_GRACE_MS = 1200;
/** How long ago a Done tap can have been saved by the time this code has started. */
const DONE_TAP_MATCH_MS = 60_000;
/** How often the foregrounded app checks whether a checkpoint is now within the Live Activity lead time. */
const LIVE_ACTIVITY_SYNC_INTERVAL_MS = 30_000;
/** The longest the open app goes without looking for alarms that were added or moved. */
const RING_CHECK_INTERVAL_MS = 15_000;
/** Lets the alarm itself come first. */
const RING_CHECK_DELAY_MS = 300;

/** Checkpoints that ring here. No notification tells the open app about them. */
function getRingingCheckpoints(alarms: Alarm[]) {
  return alarms.filter((alarm) => alarm.isActive && getAttentionOnThisPhone(alarm) === 'alarm');
}

function getNotificationPayload(
  notification:
    | Notifications.Notification
    | Notifications.NotificationResponse
    | null
    | undefined
) {
  if (!notification) {
    return null;
  }

  return 'notification' in notification
    ? notification.notification.request.content.data
    : notification.request.content.data;
}

function getAlarmIdFromNotification(
  notification:
    | Notifications.Notification
    | Notifications.NotificationResponse
    | null
    | undefined
) {
  const payload = getNotificationPayload(notification);
  const alarmId = payload?.alarmId;
  return typeof alarmId === 'string' ? alarmId : null;
}

function getNotificationKind(
  notification:
    | Notifications.Notification
    | Notifications.NotificationResponse
    | null
    | undefined
) {
  return getNotificationPayload(notification)?.kind;
}

function getScheduleRevisionFromNotification(
  notification:
    | Notifications.Notification
    | Notifications.NotificationResponse
    | null
    | undefined
) {
  const payload = getNotificationPayload(notification);
  const revision = payload?.scheduleRevision;
  return typeof revision === 'number' ? revision : null;
}

function getNotificationDeliveryContext(
  notification:
    | Notifications.Notification
    | Notifications.NotificationResponse
    | null
    | undefined
) {
  if (!notification) {
    return { deliveredAt: null, timezone: null };
  }

  const resolvedNotification = 'notification' in notification ? notification.notification : notification;
  const timezone = resolvedNotification.request.content.data?.timezone;

  return {
    deliveredAt: typeof resolvedNotification.date === 'number' ? resolvedNotification.date : null,
    timezone: typeof timezone === 'string' ? timezone : null,
  };
}

function getOccurrenceAtOrBeforeDelivery(
  alarm: Awaited<ReturnType<typeof hydrateAlarmRuntimeForCurrentUser>>['alarms'][number],
  deliveredAt: number
) {
  let occurrence = createNextOccurrenceDate(
    alarm.hour,
    alarm.minute,
    getRepeatRule(alarm),
    new Date(deliveredAt - 8 * 24 * 60 * 60 * 1000),
    alarm.timezone
  );

  while (alarm.repeatSchedule !== 'once') {
    const next = advanceRecurringOccurrence(
      occurrence,
      alarm.hour,
      alarm.minute,
      getRepeatRule(alarm),
      alarm.timezone
    );

    if (next.getTime() > deliveredAt) {
      break;
    }

    occurrence = next;
  }

  return occurrence;
}

export function useAlarmRuntime() {
  const router = useRouter();

  useEffect(() => {
    let activeResponseHandling: Promise<boolean> | null = null;
    let lastHandledResponseAt = 0;

    const routeToAlarm = (alarm: Alarm, options?: { autoOpenScanner?: boolean }) => {
      // Replacing the live screen with itself would close the scanner and clear
      // the checklist, e.g. each time a system permission prompt is dismissed.
      if (!options?.autoOpenScanner && isRingingVisible(alarm)) {
        return;
      }

      const alarmId = alarm.id;
      router.replace({
        pathname: '/ringing',
        params: options?.autoOpenScanner
          ? {
              alarmId,
              autoOpenScanner: '1',
            }
          : {
              alarmId,
              dial: todayDialFrame(alarmId),
            },
      });
    };

    const resolveActiveRingingAlarm = async (
      alarmId: string,
      scheduleRevision: number | null = null,
      deliveryContext: ReturnType<typeof getNotificationDeliveryContext> = {
        deliveredAt: null,
        timezone: null,
      }
    ) => {
      const store = await hydrateAlarmRuntimeForCurrentUser();
      let alarm = store.alarms.find((candidate) => candidate.id === alarmId) ?? null;
      let acceptedTimezoneTransition = false;

      if (
        alarm &&
        scheduleRevision !== null &&
        alarm.scheduleRevision !== scheduleRevision &&
        deliveryContext.timezone &&
        deliveryContext.timezone !== alarm.timezone &&
        deliveryContext.deliveredAt
      ) {
        const occurrence = getOccurrenceAtOrBeforeDelivery(alarm, deliveryContext.deliveredAt);
        const now = Date.now();

        if (
          occurrence.getTime() <= now &&
          now <= occurrence.getTime() + alarm.gracePeriodSeconds * 1000
        ) {
          alarm = await updateAlarm({ ...alarm, scheduledFor: occurrence.toISOString() });
          acceptedTimezoneTransition = true;
        }
      }

      if (
        !alarm ||
        !alarm.isActive ||
        (scheduleRevision !== null && alarm.scheduleRevision !== scheduleRevision && !acceptedTimezoneTransition) ||
        getAlarmPhase(alarm) !== 'ringing'
      ) {
        return null;
      }

      return alarm;
    };

    const routeToAlarmIfStillActive = async (
      alarmId: string,
      clearLastResponse = false,
      scheduleRevision: number | null = null,
      deliveryContext: ReturnType<typeof getNotificationDeliveryContext> = {
        deliveredAt: null,
        timezone: null,
      },
      options?: { autoOpenScanner?: boolean }
    ) => {
      try {
        const alarm = await resolveActiveRingingAlarm(alarmId, scheduleRevision, deliveryContext);

        if (!alarm) {
          return false;
        }

        routeToAlarm(alarm, options);
        return true;
      } finally {
        if (clearLastResponse) {
          await Notifications.clearLastNotificationResponseAsync().catch(() => null);
        }
      }
    };

    const handleSnoozeFromNotification = async (
      alarmId: string,
      requestedMinutes: number,
      scheduleRevision: number | null = null,
      deliveryContext: ReturnType<typeof getNotificationDeliveryContext> = {
        deliveredAt: null,
        timezone: null,
      }
    ) => {
      try {
        const alarm = await resolveActiveRingingAlarm(alarmId, scheduleRevision, deliveryContext);

        if (!alarm) {
          return false;
        }

        const deadline = getAlarmDeadlineTimestamp(alarm);
        const remainingSeconds =
          deadline === null ? null : Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        const snoozeMinutes = Math.min(
          requestedMinutes,
          getAvailableSnoozeMinutes(remainingSeconds)
        );

        if (deadline !== null && snoozeMinutes >= 1) {
          try {
            const until = await scheduleCheckpointSnoozeAsync(alarm, snoozeMinutes * 60, deadline);
            await recordAlarmSnooze(alarm, until);
            await trackAnalyticsEvent('checkpoint_snoozed', {
              useCaseType: alarm.useCaseType,
              completionMethod: alarm.completionMethod,
              snoozeMinutes,
            });
            router.dismissTo('/');
            return true;
          } catch {
            routeToAlarm(alarm);
            return true;
          }
        }

        // Window is too short to snooze safely; open the live checkpoint instead.
        routeToAlarm(alarm);
        return true;
      } finally {
        await Notifications.clearLastNotificationResponseAsync().catch(() => null);
      }
    };

    /** Reading the store turns the saved tap into a clear. See `applyLockScreenClears`. */
    const handleDoneFromNotification = async (
      alarmId: string,
      response: Notifications.NotificationResponse
    ) => {
      try {
        const tappedAtMs = Date.now();
        const scheduleRevision = getScheduleRevisionFromNotification(response);
        const { deliveredAt } = getNotificationDeliveryContext(response);

        if (scheduleRevision !== null && deliveredAt !== null) {
          holdDoneTap({ alarmId, scheduleRevision, deliveredAtMs: deliveredAt, tappedAtMs });
        }

        const openRun = (await readLocalAlarmStore()).alarms.find((alarm) => alarm.id === alarmId);
        const wasOnScreen = openRun ? isRingingVisible(openRun) : false;
        let store = await hydrateAlarmRuntimeForCurrentUser();

        // The store may have been on its way in before the tap was saved.
        if (readDoneTaps().taps.length > 0) {
          store = await hydrateAlarmRuntimeForCurrentUser({ force: true });
        }

        const clear = store.successHistory.find(
          (entry) =>
            entry.alarmId === alarmId &&
            new Date(entry.confirmedAt).getTime() > tappedAtMs - DONE_TAP_MATCH_MS
        );

        if (clear) {
          await trackAnalyticsEvent('checkpoint_cleared', {
            useCaseType: openRun?.useCaseType,
            repeatSchedule: openRun?.repeatSchedule,
            gracePeriodSeconds: openRun?.gracePeriodSeconds,
            completionMethod: openRun?.completionMethod,
            checklistItemCount: 0,
            timeToClearSeconds: clear.timeToScanSeconds,
          }).catch(() => null);

          // Left open, the live screen would ask for this run again.
          if (wasOnScreen || AppState.currentState === 'active') {
            router.replace({
              pathname: '/success',
              params: { alarmId, label: clear.label, confirmedAt: clear.confirmedAt },
            });
          }
        }

        await flushAlarmEventQueue().catch(() => null);
        return Boolean(clear);
      } finally {
        await Notifications.clearLastNotificationResponseAsync().catch(() => null);
        finishDoneBackgroundWork();
      }
    };

    const handleNotificationResponse = async (response: Notifications.NotificationResponse) => {
      const intent = resolveNotificationResponseIntent({
        actionIdentifier: response.actionIdentifier,
        alarmId: getAlarmIdFromNotification(response),
        alarmEventId: getNotificationPayload(response)?.alarmEventId,
        checkpointId: getNotificationPayload(response)?.checkpointId,
        fix: getNotificationPayload(response)?.fix,
        kind: getNotificationKind(response),
        stillUpRingId: getNotificationPayload(response)?.stillUpRingId,
      });

      switch (intent.type) {
        case 'open-ringing':
          return routeToAlarmIfStillActive(
            intent.alarmId,
            true,
            getScheduleRevisionFromNotification(response),
            getNotificationDeliveryContext(response),
            { autoOpenScanner: intent.autoOpenScanner }
          );
        case 'snooze-alarm':
          return handleSnoozeFromNotification(
            intent.alarmId,
            intent.requestedMinutes,
            getScheduleRevisionFromNotification(response),
            getNotificationDeliveryContext(response)
          );
        case 'mark-done':
          return handleDoneFromNotification(intent.alarmId, response);
        case 'still-up':
          // The alarm is usually gone already: StillUpAnswer.swift ends it at the tap.
          await answerStillUp(intent.ringId);
          await Notifications.clearLastNotificationResponseAsync().catch(() => null);
          // It moves to no screen, so a checkpoint that is due can still open.
          return false;
        case 'open-circles':
          router.dismissTo('/circles');
          await Notifications.clearLastNotificationResponseAsync().catch(() => null);
          return true;
        case 'reply-nudge':
          // The People tab still offers the reply if this one doesn't get through.
          await sendCircleNudgeReply(intent.alarmEventId).catch(() => null);
          router.dismissTo('/circles');
          await Notifications.clearLastNotificationResponseAsync().catch(() => null);
          return true;
        case 'open-history':
          router.navigate('/history');
          await Notifications.clearLastNotificationResponseAsync().catch(() => null);
          return true;
        case 'open-fix':
          if (intent.fix === 'camera') {
            router.dismissTo({ pathname: '/account', params: { panel: 'camera' } });
          } else if (intent.fix === 'checkpoint' && intent.checkpointId) {
            router.navigate(`/checkpoint/${intent.checkpointId}`);
          } else {
            // Today has the row that allows alarms, or says how.
            router.dismissTo('/');
          }
          await Notifications.clearLastNotificationResponseAsync().catch(() => null);
          return true;
        default:
          return false;
      }
    };

    const trackResponseHandling = (response: Notifications.NotificationResponse) => {
      const task = handleNotificationResponse(response)
        .then((handled) => {
          if (handled) {
            lastHandledResponseAt = Date.now();
          }
          return handled;
        })
        .catch(() => false)
        .finally(() => {
          if (activeResponseHandling === task) {
            activeResponseHandling = null;
          }
        });

      activeResponseHandling = task;
      return task;
    };

    let ringTimer: ReturnType<typeof setTimeout> | null = null;
    let lastRingCheckAt = Date.now();
    let isUnmounted = false;

    /** Opens the check-in when an alarm rings while the app is open. */
    const checkForRings = async () => {
      const now = Date.now();
      const alarms = await readLocalAlarmStore()
        .then((store) => getRingingCheckpoints(store.alarms))
        .catch(() => []);
      const rings = alarms.length > 0 ? listCheckpointRings() : [];
      const opened = AppState.currentState === 'active' ? findOpenedRing(alarms, rings, lastRingCheckAt, now) : null;
      lastRingCheckAt = now;

      if (isUnmounted) {
        return;
      }

      if (opened) {
        routeToAlarm(opened);
      }

      const nextRingAt = getNextRingMoment(alarms, rings, now) ?? Infinity;
      const delay = Math.min(RING_CHECK_INTERVAL_MS, nextRingAt - Date.now() + RING_CHECK_DELAY_MS);

      if (ringTimer) {
        clearTimeout(ringTimer);
      }
      ringTimer = setTimeout(() => void checkForRings(), Math.max(RING_CHECK_DELAY_MS, delay));
    };

    /**
     * "Check in" on an alarm only opens the app. What is saved here is enough to show the
     * check-in, so it doesn't wait for the network as the full load after it does.
     */
    const routeToOpenAlarm = async () => {
      try {
        await loadFeatureSwitches();
        const openAlarm = getNextActionableAlarm(getRingingCheckpoints((await readLocalAlarmStore()).alarms));

        if (openAlarm) {
          routeToAlarm(openAlarm);
        }
      } catch {
        // The app may not be ready to move between screens. The full load tries again.
      }
    };

    const hydrateAndCheckForDueAlarms = async () => {
      if (activeResponseHandling) {
        await activeResponseHandling;
      }

      // A "Done" tap that is still waiting may already have finished the run.
      if (Date.now() - lastHandledResponseAt >= NOTIFICATION_ACTION_GRACE_MS && readDoneTaps().taps.length === 0) {
        await routeToOpenAlarm();
      }

      void refreshFeatureSwitches()
        .then((hasChanged) => (hasChanged ? hydrateAlarmRuntimeForCurrentUser({ force: true }) : null))
        .catch(() => null);

      const [store] = await Promise.all([
        hydrateAlarmRuntimeForCurrentUser(),
        getExactAlarmAccessState().catch(() => 'unsupported' as const),
      ]);
      void syncCheckpointLiveActivity(store.alarms).catch(() => null);
      await syncWeeklyReviewReminderAsync(undefined, {
        requestPermissions: false,
      }).catch(() => null);

      if (Date.now() - lastHandledResponseAt < NOTIFICATION_ACTION_GRACE_MS) {
        return;
      }

      const snoozedAlarmIds = await getSnoozedAlarmIds(store.alarms).catch(() => new Set<string>());
      const dueAlarm = getNextActionableAlarm(
        store.alarms.filter((alarm) => !snoozedAlarmIds.has(alarm.id))
      );

      if (dueAlarm) {
        // Managed Expo cannot force a full-screen alarm takeover when the app is killed,
        // so the MVP re-enters the ringing flow when a notification is received, tapped,
        // or when the user returns to the app after the scheduled time.
        routeToAlarm(dueAlarm);
      }
    };

    const initializeRuntime = async () => {
      await configureNotificationsAsync().catch(() => null);
      const lastResponse = await Notifications.getLastNotificationResponseAsync().catch(() => null);
      const handledLastResponse = lastResponse ? await trackResponseHandling(lastResponse) : false;

      if (!handledLastResponse) {
        await hydrateAndCheckForDueAlarms();
      }
    };

    void initializeRuntime();
    // iOS only, and JS timers pause in the background, where the alarm needs no help.
    if (Platform.OS === 'ios') {
      void checkForRings();
    }

    const receivedSubscription = Notifications.addNotificationReceivedListener((notification) => {
      const alarmId = getAlarmIdFromNotification(notification);

      if (alarmId) {
        void routeToAlarmIfStillActive(
          alarmId,
          false,
          getScheduleRevisionFromNotification(notification),
          getNotificationDeliveryContext(notification)
        );
      }
    });

    const responseSubscription = Notifications.addNotificationResponseReceivedListener((response) => {
      void trackResponseHandling(response);
    });

    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void hydrateAndCheckForDueAlarms();
      }
    });
    const client = getSupabaseClient();
    const authSubscription = client?.auth.onAuthStateChange(() => {
      void hydrateAlarmRuntimeForCurrentUser()
        .then((store) => syncCheckpointLiveActivity(store.alarms))
        .catch(() => null);
    });
    // The full load, because the checkpoint may have been added or moved on another phone.
    const serverCardSubscription = addServerCardListener(() => {
      void hydrateAlarmRuntimeForCurrentUser()
        .then((store) => syncCheckpointLiveActivity(store.alarms))
        .catch(() => null);
    });
    // Start the Lock Screen countdown when a checkpoint enters the 15-minute
    // lead window while the app stays open. JS timers pause in the background.
    const liveActivityInterval = isLiveActivitySupported()
      ? setInterval(() => {
          if (AppState.currentState !== 'active') {
            return;
          }

          void readLocalAlarmStore()
            .then((store) => syncCheckpointLiveActivity(store.alarms))
            .catch(() => null);
        }, LIVE_ACTIVITY_SYNC_INTERVAL_MS)
      : null;

    return () => {
      receivedSubscription.remove();
      responseSubscription.remove();
      appStateSubscription.remove();
      serverCardSubscription?.remove();
      isUnmounted = true;
      if (ringTimer) {
        clearTimeout(ringTimer);
      }
      authSubscription?.data.subscription.unsubscribe();
      if (liveActivityInterval) {
        clearInterval(liveActivityInterval);
      }
    };
  }, [router]);
}
