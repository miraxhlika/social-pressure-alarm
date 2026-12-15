import type { Alarm, FailureHistoryEntry, SuccessHistoryEntry } from '../types/alarm';
import {
  advanceRecurringOccurrence,
  createNextOccurrenceDate,
  createOneTimeOccurrenceDate,
  getRepeatRule,
  getZonedParts,
} from './alarm-schedule';

/**
 * A planned day off moves a checkpoint's next run past the ones being skipped.
 * A skipped run is neither a clear nor a miss, so the streak carries on from
 * where it was, here and on the server.
 */

/** One skipped run per checkpoint in this many days, so a skip stays the exception. */
export const SKIP_COOLDOWN_DAYS = 7;
export const MAX_PAUSE_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

export type DayOffRecord = {
  skippedRun: string;
  usedAt: string;
};

type Schedule = Pick<
  Alarm,
  'id' | 'hour' | 'minute' | 'repeatSchedule' | 'repeatDays' | 'timezone' | 'isActive' | 'scheduledFor'
>;

type RunHistory = {
  successHistory: readonly SuccessHistoryEntry[];
  failureHistory: readonly FailureHistoryEntry[];
};

export type DayOff = {
  /** The first run being skipped. Undoing the day off goes back to it. */
  skippedRun: Date;
  skippedCount: number;
  resumesAt: Date;
};

function advance(alarm: Schedule, run: Date) {
  return advanceRecurringOccurrence(run, alarm.hour, alarm.minute, getRepeatRule(alarm), alarm.timezone);
}

/** A checkpoint runs once a day, so a result that day settles it even if its time has changed since. */
function isResolved(alarm: Schedule, run: Date, history: RunHistory) {
  const getDayKey = (date: Date) => {
    const { day, month, year } = getZonedParts(date, alarm.timezone);
    return `${year}-${month}-${day}`;
  };
  const runDay = getDayKey(run);
  const matches = (entry: { alarmId: string; scheduledFor?: string }) =>
    entry.alarmId === alarm.id &&
    entry.scheduledFor !== undefined &&
    getDayKey(new Date(entry.scheduledFor)) === runDay;

  return history.successHistory.some(matches) || history.failureHistory.some(matches);
}

/** The runs between now and `resumesAt` that nobody will be asked to do. */
function countSkippedRuns(alarm: Schedule, firstRun: Date, resumesAt: Date) {
  let count = 0;

  for (let run = firstRun; run.getTime() < resumesAt.getTime() && count <= MAX_PAUSE_DAYS; run = advance(alarm, run)) {
    count += 1;
  }

  return count;
}

/**
 * The day off a checkpoint is on, or null. Read from the schedule itself, so
 * another phone on the same account shows it too. A run checked in early also
 * moves the next run on, but it is in the history, so it is not a day off.
 */
export function getDayOff(alarm: Schedule, history: RunHistory, now = new Date()): DayOff | null {
  if (!alarm.isActive || alarm.repeatSchedule === 'once' || !alarm.scheduledFor) {
    return null;
  }

  const resumesAt = new Date(alarm.scheduledFor);

  if (Number.isNaN(resumesAt.getTime())) {
    return null;
  }

  let skippedRun = createNextOccurrenceDate(
    alarm.hour,
    alarm.minute,
    getRepeatRule(alarm),
    now,
    alarm.timezone
  );

  while (skippedRun.getTime() < resumesAt.getTime() && isResolved(alarm, skippedRun, history)) {
    skippedRun = advance(alarm, skippedRun);
  }

  if (skippedRun.getTime() >= resumesAt.getTime()) {
    return null;
  }

  return { skippedRun, skippedCount: countSkippedRuns(alarm, skippedRun, resumesAt), resumesAt };
}

export type DayOffPlan = {
  skippedRun: Date;
  skippedCount: number;
  resumesAt: Date;
};

/** Days off are for a run that has not opened yet. Once the window is open it is a clear or a miss. */
function getUpcomingRun(alarm: Schedule, now: Date) {
  if (!alarm.isActive || alarm.repeatSchedule === 'once' || !alarm.scheduledFor) {
    return null;
  }

  const run = new Date(alarm.scheduledFor);
  return run.getTime() > now.getTime() ? run : null;
}

export function planSkipNextRun(alarm: Schedule, now = new Date()): DayOffPlan | null {
  const skippedRun = getUpcomingRun(alarm, now);
  return skippedRun ? { skippedRun, skippedCount: 1, resumesAt: advance(alarm, skippedRun) } : null;
}

/** Pause until the first run on or after the picked day. Null when no run would be skipped. */
export function planPauseUntil(alarm: Schedule, resumeDay: Date, now = new Date()): DayOffPlan | null {
  const skippedRun = getUpcomingRun(alarm, now);

  if (!skippedRun) {
    return null;
  }

  const startOfDay = createOneTimeOccurrenceDate(
    { year: resumeDay.getFullYear(), month: resumeDay.getMonth() + 1, day: resumeDay.getDate() },
    0,
    0,
    alarm.timezone
  );
  const resumesAt = createNextOccurrenceDate(
    alarm.hour,
    alarm.minute,
    getRepeatRule(alarm),
    new Date(startOfDay.getTime() - 1),
    alarm.timezone
  );

  if (resumesAt.getTime() <= skippedRun.getTime()) {
    return null;
  }

  return { skippedRun, skippedCount: countSkippedRuns(alarm, skippedRun, resumesAt), resumesAt };
}

/** When this checkpoint can skip a single run again, or null if it can now. */
export function getNextSkipDate(record: DayOffRecord | undefined, now = new Date()) {
  if (!record) {
    return null;
  }

  const availableAt = new Date(new Date(record.usedAt).getTime() + SKIP_COOLDOWN_DAYS * DAY_MS);
  return availableAt.getTime() > now.getTime() ? availableAt : null;
}

export function normalizeDayOffRecords(value: unknown): Record<string, DayOffRecord> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, DayOffRecord] => {
      const record = entry[1] as Partial<DayOffRecord> | null;
      return (
        typeof record === 'object' &&
        record !== null &&
        typeof record.skippedRun === 'string' &&
        typeof record.usedAt === 'string' &&
        !Number.isNaN(new Date(record.usedAt).getTime())
      );
    })
  );
}

/**
 * The next run after the phone changes timezone. A day off keeps its date, so
 * flying somewhere on holiday does not end the pause.
 */
export function rezoneRecurringRun(alarm: Schedule, toTimezone: string, now = new Date()) {
  const rule = getRepeatRule(alarm);
  const scheduledFor = alarm.scheduledFor ? new Date(alarm.scheduledFor) : null;

  if (scheduledFor && !Number.isNaN(scheduledFor.getTime())) {
    const nextRun = createNextOccurrenceDate(alarm.hour, alarm.minute, rule, now, alarm.timezone);

    if (scheduledFor.getTime() > nextRun.getTime()) {
      const wallDate = getZonedParts(scheduledFor, alarm.timezone);
      const moved = createOneTimeOccurrenceDate(wallDate, alarm.hour, alarm.minute, toTimezone);

      if (moved.getTime() > now.getTime()) {
        return moved;
      }
    }
  }

  return createNextOccurrenceDate(alarm.hour, alarm.minute, rule, now, toTimezone);
}
