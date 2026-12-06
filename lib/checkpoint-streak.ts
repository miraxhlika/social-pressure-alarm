import { FailureHistoryEntry, SuccessHistoryEntry } from '../types/alarm';

export type CheckpointStreaks = {
  current: number;
  longest: number;
};

function toTime(value: string | undefined) {
  const time = value ? new Date(value).getTime() : Number.NaN;
  return Number.isNaN(time) ? null : time;
}

/**
 * Streaks for one checkpoint, from its own clears and misses. The store's streak counts every
 * checkpoint, so showing it on a single checkpoint's results claims runs it never had.
 * Misses forgiven by a Grace Pass don't break the run, matching the app-wide streak.
 */
export function getCheckpointStreaks(
  successes: Pick<SuccessHistoryEntry, 'confirmedAt' | 'scheduledFor'>[],
  failures: Pick<FailureHistoryEntry, 'failedAt' | 'scheduledFor' | 'gracedAt'>[]
): CheckpointStreaks {
  const events: { at: number; cleared: boolean }[] = [];

  for (const entry of successes) {
    const at = toTime(entry.scheduledFor) ?? toTime(entry.confirmedAt);
    if (at !== null) {
      events.push({ at, cleared: true });
    }
  }

  for (const entry of failures) {
    if (entry.gracedAt) {
      continue;
    }
    const at = toTime(entry.scheduledFor) ?? toTime(entry.failedAt);
    if (at !== null) {
      events.push({ at, cleared: false });
    }
  }

  events.sort((left, right) => left.at - right.at);

  let current = 0;
  let longest = 0;
  for (const event of events) {
    current = event.cleared ? current + 1 : 0;
    longest = Math.max(longest, current);
  }

  return { current, longest };
}
