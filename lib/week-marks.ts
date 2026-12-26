import { getCountedMisses, getFailureOccurrenceTimestamp, getMisses, getSuccessOccurrenceTimestamp } from './alarm-history';
import type { AlarmStore } from '../types/alarm';

/**
 * The last seven days, today last. The number and the marks drawn beside it come from the same list,
 * so they cannot disagree. No React Native imports so Deno can test it.
 */

/**
 * `cleared`: something finished that day and nothing on it counts as missed. `open` is only ever today,
 * with a run still ahead. `empty` is a day off, a day with nothing due, or one before any of this.
 */
export type DayStatus = 'cleared' | 'missed' | 'open' | 'empty';

export type DayMark = {
  date: Date;
  isToday: boolean;
  status: DayStatus;
};

export type WeekRecord = {
  marks: DayMark[];
  keptDays: number;
  /** Days with at least one finished run. The others are left out, not held against anyone. */
  countedDays: number;
};

export type FinishedRun = {
  /** When it was due. */
  at: string;
  isMissed: boolean;
};

/** Days follow the clock of the phone as it is now, as everywhere else in the app. */
export function getWeekOfRuns(runs: readonly FinishedRun[], today: Date, isTodayOpen = false): WeekRecord {
  const statusByDay = new Map<string, DayStatus>(isTodayOpen ? [[today.toDateString(), 'open']] : []);

  for (const run of runs) {
    const day = new Date(run.at).toDateString();

    if (statusByDay.get(day) !== 'missed') {
      statusByDay.set(day, run.isMissed ? 'missed' : 'cleared');
    }
  }

  const marks = Array.from({ length: 7 }, (_, index): DayMark => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + index);
    return { date, isToday: index === 6, status: statusByDay.get(date.toDateString()) ?? 'empty' };
  });
  const keptDays = marks.filter((mark) => mark.status === 'cleared').length;

  return { marks, keptDays, countedDays: keptDays + marks.filter((mark) => mark.status === 'missed').length };
}

/** Every checkpoint together, or only `alarmId`. */
export function getWeekRecord(
  store: Pick<AlarmStore, 'alarms' | 'successHistory' | 'failureHistory'>,
  today: Date,
  alarmId?: string
): WeekRecord {
  const isIncluded = (candidateId: string) => alarmId === undefined || candidateId === alarmId;
  const countedMisses = new Set(getCountedMisses(store));
  const runs = [
    ...store.successHistory
      .filter((entry) => isIncluded(entry.alarmId))
      .map((entry) => ({ at: getSuccessOccurrenceTimestamp(entry), isMissed: false })),
    ...getMisses(store)
      .filter((entry) => isIncluded(entry.alarmId))
      .map((entry) => ({ at: getFailureOccurrenceTimestamp(entry), isMissed: countedMisses.has(entry) })),
  ];
  const isTodayOpen = store.alarms.some(
    (alarm) =>
      isIncluded(alarm.id) &&
      alarm.isActive &&
      !alarm.isPracticeRun &&
      alarm.scheduledFor !== undefined &&
      new Date(alarm.scheduledFor).toDateString() === today.toDateString()
  );

  return getWeekOfRuns(runs, today, isTodayOpen);
}

/** Shown in place of the number while there is none. */
export const NOTHING_TO_COUNT = 'Nothing to count yet';

/** Such as "5 of 7 days". Null while there is nothing to count, so nobody reads "0 of 0". */
export function formatDays({ countedDays, keptDays }: Pick<WeekRecord, 'countedDays' | 'keptDays'>) {
  return countedDays === 0 ? null : `${keptDays} of ${countedDays} ${countedDays === 1 ? 'day' : 'days'}`;
}

const DAY_IN_WORDS: Record<DayStatus, string> = {
  cleared: 'nothing missed',
  empty: 'nothing recorded',
  missed: 'missed',
  open: 'still open',
};

/** One day for a screen reader, such as "Tuesday, missed". */
export function describeDay({ date, isToday, status }: DayMark) {
  return `${isToday ? 'Today' : date.toLocaleDateString([], { weekday: 'long' })}, ${DAY_IN_WORDS[status]}`;
}
