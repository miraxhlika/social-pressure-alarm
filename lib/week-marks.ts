import { getCountedMisses, getFailureOccurrenceTimestamp, getSuccessOccurrenceTimestamp } from './alarm-history';
import type { FailureHistoryEntry, SuccessHistoryEntry } from '../types/alarm';

export type DayMark = { date: Date; status: 'cleared' | 'missed' | 'empty' };

/**
 * One mark for each of the last seven days, today last. A day with a miss is marked missed even if
 * something else was cleared. Forgiven misses don't count, as everywhere else in the app.
 */
export function getWeekMarks(
  successHistory: SuccessHistoryEntry[],
  failureHistory: FailureHistoryEntry[],
  today: Date
): DayMark[] {
  const missed = new Set(
    getCountedMisses(failureHistory).map((entry) => new Date(getFailureOccurrenceTimestamp(entry)).toDateString())
  );
  const cleared = new Set(
    successHistory.map((entry) => new Date(getSuccessOccurrenceTimestamp(entry)).toDateString())
  );

  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + index);
    const key = date.toDateString();
    return { date, status: missed.has(key) ? 'missed' : cleared.has(key) ? 'cleared' : 'empty' };
  });
}
