import { formatAlarmRuntimeTime, getAlarmById, moveNextRun, readLocalAlarmStore } from '@/lib/alarms';
import { describeCrowding, getRingingCheckpoints, makeAlarm } from '@/lib/attention-choice-plan';
import type { AlarmAccess } from '@/lib/attention-plan';
import { findCrowdingAlarm } from '@/lib/ring-spacing-plan';
import { readScopedStorageValue, writeScopedStorageValue } from '@/lib/storage';

const ALARM_SUGGESTION_STORAGE_KEY = 'social-pressure-alarm/alarm-suggestion';

/** Whether Today has already had its one suggestion to turn a wake-up into an alarm. */
export async function wasAlarmSuggested() {
  try {
    return (await readScopedStorageValue(ALARM_SUGGESTION_STORAGE_KEY)).value !== null;
  } catch {
    // Better to stay quiet than to suggest it twice.
    return true;
  }
}

export async function rememberAlarmSuggestion() {
  await writeScopedStorageValue(ALARM_SUGGESTION_STORAGE_KEY, new Date().toISOString());
}

/**
 * Changes a saved checkpoint into an alarm. Its next run stays where it is. Looks once more for an
 * alarm that is too close, because one may have been added since this was offered.
 */
export async function turnIntoAlarm(alarmId: string, access: AlarmAccess) {
  const alarm = await getAlarmById(alarmId);

  if (!alarm?.scheduledFor) {
    throw new Error('This checkpoint is no longer saved on this device.');
  }

  const { alarms } = await readLocalAlarmStore();
  const crowding = findCrowdingAlarm(alarm, getRingingCheckpoints(alarms, access));

  if (crowding) {
    return {
      changedAlarm: null,
      crowdingReason: describeCrowding(crowding.label, formatAlarmRuntimeTime(crowding)),
    };
  }

  return { changedAlarm: await moveNextRun(makeAlarm(alarm), alarm.scheduledFor), crowdingReason: null };
}
