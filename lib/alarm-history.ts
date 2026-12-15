import type { FailureHistoryEntry, SuccessHistoryEntry } from '../types/alarm';

function getOccurrenceTimestamp(scheduledFor: string | undefined, resolvedAt: string) {
  if (scheduledFor && !Number.isNaN(new Date(scheduledFor).getTime())) {
    return scheduledFor;
  }

  return resolvedAt;
}

export function getFailureOccurrenceTimestamp(entry: FailureHistoryEntry) {
  return getOccurrenceTimestamp(entry.scheduledFor, entry.failedAt);
}

export function getSuccessOccurrenceTimestamp(entry: SuccessHistoryEntry) {
  return getOccurrenceTimestamp(entry.scheduledFor, entry.confirmedAt);
}

/** Checked in before the run opened, so there is no clear speed to speak of. */
export function wasClearedEarly(entry: Pick<SuccessHistoryEntry, 'scheduledFor' | 'confirmedAt'>) {
  return (
    entry.scheduledFor !== undefined &&
    new Date(entry.confirmedAt).getTime() < new Date(entry.scheduledFor).getTime()
  );
}

/**
 * Misses that count against the user. One forgiven by a Grace Pass keeps the streak, so it is
 * left out of miss counts and completion rates as well.
 */
export function getCountedMisses(failureHistory: FailureHistoryEntry[]) {
  return failureHistory.filter((entry) => !entry.gracedAt);
}
