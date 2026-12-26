import type { AlarmStore, FailureHistoryEntry, SuccessHistoryEntry } from '../types/alarm';

/** A retry has taken over recovery. Its own miss, if any, is a separate occurrence. */
export function hasRetried(entry: FailureHistoryEntry) {
  return Boolean(entry.retryScheduledFor);
}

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

type OutcomeHistory = Pick<AlarmStore, 'successHistory' | 'failureHistory'>;

function getRunKey(entry: { alarmId: string; scheduledFor?: string }) {
  return entry.scheduledFor ? `${entry.alarmId}|${new Date(entry.scheduledFor).getTime()}` : null;
}

/**
 * Every miss, except a run that was checked in after all. The account records a miss when the window
 * closes, before a check-in made offline has reached it, and that check-in is the one that stands.
 */
export function getMisses({ failureHistory, successHistory }: OutcomeHistory) {
  const checkedIn = new Set(successHistory.map(getRunKey));
  return failureHistory.filter((entry) => !entry.scheduledFor || !checkedIn.has(getRunKey(entry)));
}

/** Misses that count against the user. One forgiven by a Grace Pass, before those were retired, never does. */
export function getCountedMisses(history: OutcomeHistory) {
  return getMisses(history).filter((entry) => !entry.gracedAt);
}

function formatStopTime(emergencyStoppedAt: string) {
  return new Date(emergencyStoppedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** The short wording for a miss the person ended themselves, such as "Alarm stopped, 07:03". */
export function formatEmergencyStop(entry: Pick<FailureHistoryEntry, 'emergencyStoppedAt'>) {
  return entry.emergencyStoppedAt ? `Alarm stopped, ${formatStopTime(entry.emergencyStoppedAt)}` : null;
}

/** The same as a sentence. Null for every other miss. */
export function describeEmergencyStop(entry: Pick<FailureHistoryEntry, 'emergencyStoppedAt'>) {
  return entry.emergencyStoppedAt
    ? `You stopped the alarm at ${formatStopTime(entry.emergencyStoppedAt)} without checking in.`
    : null;
}
