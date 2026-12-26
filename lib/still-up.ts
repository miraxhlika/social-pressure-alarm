import {
  getAttentionOnThisPhone,
  removeStillUpRings,
  removeUnwantedStillUpRings,
  setStillUpRing,
} from '@/lib/alarm-engine';
import { getSystemAlarmAccess, listSystemAlarms } from '@/lib/checkpoint-alarm';
import { isFeatureOn } from '@/lib/feature-switches';
import {
  cancelStillUpNotificationsAsync,
  getNotificationPermissionState,
  scheduleStillUpNotificationAsync,
} from '@/lib/notifications';
import { getStillUpQuestion, type StillUpPlan, type StillUpQuestion } from '@/lib/still-up-plan';
import type { Alarm } from '@/types/alarm';

/**
 * Asks "Are you still up?" some minutes after a check-in. It never touches what is recorded: the
 * check-in counts whatever the answer is.
 */

const listeners = new Set<() => void>();
/** For the screen right after the check-in. */
let lastPlan: { alarmId: string; checkedInAt: string; plan: StillUpPlan } | null = null;

export function subscribeToStillUp(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function tellListeners() {
  listeners.forEach((listener) => listener());
}

/** The question that is waiting or open now. */
export function readStillUpQuestion(): StillUpQuestion | null {
  try {
    return getStillUpQuestion(listSystemAlarms(), Date.now());
  } catch {
    return null;
  }
}

/** What was set after this check-in, if it was made since the app started. */
export function getStillUpPlanFor(alarmId: string, checkedInAt: string): StillUpPlan | null {
  return lastPlan?.alarmId === alarmId && lastPlan.checkedInAt === checkedInAt ? lastPlan.plan : null;
}

/**
 * Call right after a check-in is saved. The alarm and the notification are both set now, so they
 * come even if the app is closed. Never fails: without them the check-in is still a check-in.
 */
export async function askStillUp(alarm: Alarm, checkedInAt: string, alarms: readonly Alarm[]): Promise<void> {
  if (getSystemAlarmAccess() === 'unsupported') {
    return;
  }

  const { stillUpMinutes } = alarm;
  const isAlarm = (candidate: Alarm) => getAttentionOnThisPhone(candidate) === 'alarm';

  try {
    if (!stillUpMinutes || !isFeatureOn('still_up') || !isAlarm(alarm)) {
      // Someone who checks in is up, so this answers an earlier question.
      await answerStillUp();
      return;
    }

    // Provisional ones never reach the Lock Screen.
    const canNotify = (await getNotificationPermissionState().catch(() => 'denied')) === 'granted';
    const { ringId, ...plan } = await setStillUpRing(
      { ...alarm, stillUpMinutes },
      { checkedInAtMs: new Date(checkedInAt).getTime(), canNotify, ringingAlarms: alarms.filter(isAlarm) }
    );
    lastPlan = { alarmId: alarm.id, checkedInAt, plan };
    await cancelStillUpNotificationsAsync();

    if (ringId && 'askAtMs' in plan && plan.askAtMs < plan.ringAtMs) {
      await scheduleStillUpNotificationAsync(alarm, { ...plan, ringId });
    }
  } catch {
    // iOS refused the alarm or the notification. There is nothing the person has to do.
    await cancelStillUpNotificationsAsync().catch(() => null);
  } finally {
    tellListeners();
  }
}

/** "I'm up": no alarm any more, also when it rings now. Without an id it answers whatever is open. */
export async function answerStillUp(ringId?: string): Promise<void> {
  await removeStillUpRings(ringId).catch(() => null);
  tellListeners();
  await cancelStillUpNotificationsAsync().catch(() => null);
}

/** After checkpoints were loaded, edited, paused or deleted. Also clears away an answered notification. */
export async function tidyStillUp(alarms: readonly Alarm[]): Promise<void> {
  if (getSystemAlarmAccess() === 'unsupported') {
    return;
  }

  try {
    await removeUnwantedStillUpRings(alarms);
    await cancelStillUpNotificationsAsync();
  } catch {
    // The next load tries again.
  }

  tellListeners();
}
