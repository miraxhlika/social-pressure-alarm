import type { FailureHistoryEntry } from '../types/alarm';
import { getFailureOccurrenceTimestamp } from './alarm-history';

/**
 * Logging a miss late: the person did it, just after the window closed. The time is
 * only information. The miss still counts everywhere, so nothing that scores reads it.
 * No React Native imports so Deno can test it.
 */

/** How long after its scheduled time a miss can be logged late, changed or undone. */
export const LATE_LOG_WINDOW_MS = 24 * 60 * 60 * 1000;

/** `lateLoggedAt` without `doneLateAt` means the time was removed again. */
export type LateLog = Pick<FailureHistoryEntry, 'doneLateAt' | 'lateLoggedAt'>;

function toTime(value: unknown) {
  const time = typeof value === 'string' ? new Date(value).getTime() : Number.NaN;
  return Number.isNaN(time) ? null : time;
}

/**
 * Compares by moment, because Postgres writes `+00:00` where the phone writes `Z`. Also saved with the
 * reason for a miss, so the format can't change.
 */
export function getMissKey(entry: FailureHistoryEntry) {
  return `${entry.alarmId}|${toTime(getFailureOccurrenceTimestamp(entry))}`;
}

export function canChangeLateLog(entry: FailureHistoryEntry, now = Date.now()) {
  const missedAt = toTime(getFailureOccurrenceTimestamp(entry));
  return !entry.retryScheduledFor && missedAt !== null && now - missedAt <= LATE_LOG_WINDOW_MS;
}

/** `failedAt` can be hours later, when the phone first noticed the miss. */
export function getWindowClosedAt(entry: FailureHistoryEntry, gracePeriodSeconds: number) {
  const failedAt = new Date(entry.failedAt).getTime();
  const scheduledFor = toTime(entry.scheduledFor);
  return new Date(scheduledFor === null ? failedAt : Math.min(failedAt, scheduledFor + gracePeriodSeconds * 1000));
}

/** True when an emergency stop ended the run, not the clock. */
export function wasClosedByStop(entry: FailureHistoryEntry, windowClosedAt: Date) {
  return toTime(entry.emergencyStoppedAt) === windowClosedAt.getTime();
}

/** Sets the time, or removes it with `null`. */
export function setLateLog(
  entry: FailureHistoryEntry,
  doneLateAt: Date | null,
  now = new Date()
): FailureHistoryEntry {
  // Another phone's clock may run ahead. What the person does here is still the latest change.
  const lateLoggedAt = Math.max(now.getTime(), (toTime(entry.lateLoggedAt) ?? 0) + 1);
  return {
    ...entry,
    doneLateAt: doneLateAt?.toISOString(),
    lateLoggedAt: new Date(lateLoggedAt).toISOString(),
  };
}

/** The latest moment with this clock time that isn't in the future, unless the window was still open then. */
export function resolveLateTime(hour: number, minute: number, windowClosedAt: Date, now: Date): Date | null {
  const time = new Date(now);
  time.setHours(hour, minute, 0, 0);

  if (time.getTime() > now.getTime()) {
    time.setDate(time.getDate() - 1);
  }

  // The picker has no seconds, so the minute the window closed in stands for the moment it closed.
  if (windowClosedAt.getTime() - time.getTime() >= 60_000) {
    return null;
  }

  return time.getTime() < windowClosedAt.getTime() ? windowClosedAt : time;
}

export function mergeLateLog(left: LateLog, right: LateLog | undefined): LateLog {
  const newest = (toTime(right?.lateLoggedAt) ?? -1) > (toTime(left.lateLoggedAt) ?? -1) ? right : left;
  return { doneLateAt: newest?.doneLateAt, lateLoggedAt: newest?.lateLoggedAt };
}

/** Puts late changes back on the misses they belong to. A newer change already there stays. */
export function applyLateLogs(
  failureHistory: FailureHistoryEntry[],
  lateLogs: readonly FailureHistoryEntry[]
): FailureHistoryEntry[] {
  const logByMiss = new Map(lateLogs.map((entry) => [getMissKey(entry), entry]));

  return failureHistory.map((entry) => {
    const log = logByMiss.get(getMissKey(entry));
    return log ? { ...entry, ...mergeLateLog(entry, log) } : entry;
  });
}

/** Reads what `log_checkpoint_late` stored in an event's metadata. */
export function readLateLog(metadata: unknown): LateLog {
  const { doneLateAt, lateLoggedAt } = (metadata ?? {}) as Record<string, unknown>;

  if (toTime(lateLoggedAt) === null) {
    return {};
  }

  return {
    doneLateAt: toTime(doneLateAt) === null ? undefined : (doneLateAt as string),
    lateLoggedAt: lateLoggedAt as string,
  };
}

/** Changes the account is missing. A miss that hasn't reached the account yet waits for a later load. */
export function getUnsyncedLateLogs(
  failureHistory: readonly FailureHistoryEntry[],
  accountHistory: readonly FailureHistoryEntry[]
): FailureHistoryEntry[] {
  const accountEntryByMiss = new Map(accountHistory.map((entry) => [getMissKey(entry), entry]));

  return failureHistory.filter((entry) => {
    const loggedAt = toTime(entry.lateLoggedAt);
    const accountEntry = accountEntryByMiss.get(getMissKey(entry));
    return (
      loggedAt !== null && accountEntry !== undefined && loggedAt > (toTime(accountEntry.lateLoggedAt) ?? -1)
    );
  });
}

/** The one wording for a late time, such as "Done late, 08:20". */
export function formatDoneLate(doneLateAt: string) {
  const time = new Date(doneLateAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `Done late, ${time}`;
}
