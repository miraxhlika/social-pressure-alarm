import { moveNextRun, readLocalAlarmStore } from '@/lib/alarms';
import {
  DayOffPlan,
  getDayOff,
  getNextSkipDate,
  normalizeDayOffRecords,
  planPauseUntil,
  planSkipNextRun,
} from '@/lib/day-off-plan';
import { readScopedStorageValue, removeScopedStorageValue, writeScopedStorageValue } from '@/lib/storage';
import type { Alarm } from '@/types/alarm';

const DAY_OFF_STORAGE_KEY = 'social-pressure-alarm/days-off';

async function readDayOffRecords() {
  try {
    const { value } = await readScopedStorageValue(DAY_OFF_STORAGE_KEY);
    return normalizeDayOffRecords(value ? JSON.parse(value) : null);
  } catch {
    return {};
  }
}

/** When this checkpoint can skip a single run again, or null if it can now. */
export async function readNextSkipDate(alarmId: string) {
  return getNextSkipDate((await readDayOffRecords())[alarmId]);
}

async function readCheckpoint(alarmId: string) {
  const store = await readLocalAlarmStore();
  const alarm = store.alarms.find((candidate) => candidate.id === alarmId);

  if (!alarm) {
    throw new Error('This checkpoint is no longer saved on this device.');
  }

  return { alarm, store };
}

async function takeDayOff(alarmId: string, getPlan: (alarm: Alarm) => DayOffPlan | null) {
  const { alarm } = await readCheckpoint(alarmId);
  // Planned again from the saved checkpoint: its window may have opened since the screen was drawn.
  const plan = getPlan(alarm);

  if (!plan) {
    throw new Error('Days off have to be chosen before the check-in opens.');
  }

  // Pausing over one run is the same as skipping it, so both use the weekly skip.
  if (plan.skippedCount === 1) {
    const records = await readDayOffRecords();

    if (getNextSkipDate(records[alarmId])) {
      throw new Error('This checkpoint already skipped one run this week. To pause for longer, pick a later day.');
    }

    await moveNextRun(alarm, plan.resumesAt.toISOString());
    await writeScopedStorageValue(
      DAY_OFF_STORAGE_KEY,
      JSON.stringify({
        ...records,
        [alarmId]: { skippedRun: plan.skippedRun.toISOString(), usedAt: new Date().toISOString() },
      })
    );
    return;
  }

  await moveNextRun(alarm, plan.resumesAt.toISOString());
}

export async function skipNextRun(alarmId: string) {
  await takeDayOff(alarmId, (alarm) => planSkipNextRun(alarm));
}

export async function pauseUntil(alarmId: string, resumeDay: Date) {
  await takeDayOff(alarmId, (alarm) => planPauseUntil(alarm, resumeDay));
}

/** Back to the next run that has not passed yet. An unused skip can be used again. */
export async function endDayOff(alarmId: string) {
  const { alarm, store } = await readCheckpoint(alarmId);
  const dayOff = getDayOff(alarm, store);

  if (!dayOff) {
    return;
  }

  const skippedRun = dayOff.skippedRun.toISOString();
  await moveNextRun(alarm, skippedRun);

  const records = await readDayOffRecords();

  if (records[alarmId]?.skippedRun === skippedRun) {
    delete records[alarmId];
    await writeScopedStorageValue(DAY_OFF_STORAGE_KEY, JSON.stringify(records));
  }
}

export async function clearDayOffRecords() {
  await removeScopedStorageValue(DAY_OFF_STORAGE_KEY);
}
