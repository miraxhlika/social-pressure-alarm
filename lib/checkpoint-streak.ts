import {
  type AlarmStore,
  type FailureHistoryEntry,
  MAX_HISTORY_ENTRIES,
  type StreakCarry,
  type SuccessHistoryEntry,
} from '../types/alarm';

/**
 * Streaks are replayed from saved history, per checkpoint. History is capped, so
 * attempts that fall off the end are folded into that checkpoint's `streakCarry`
 * and the replay starts from there. Otherwise the cap would also cap the streak.
 */
export type StreakHistory = Pick<AlarmStore, 'successHistory' | 'failureHistory' | 'streakCarry'>;

export type CheckpointStreaks = {
  current: number;
  longest: number;
};

export type HeadlineStreak = {
  alarmId: string;
  label: string;
  count: number;
};

type StreakAttempt = {
  alarmId: string;
  at: number;
  /** A forgiven miss neither extends nor breaks the run. */
  outcome: 'cleared' | 'missed' | 'forgiven';
};

type DatedAttempt =
  | (StreakAttempt & { kind: 'success'; entry: SuccessHistoryEntry })
  | (StreakAttempt & { kind: 'failure'; entry: FailureHistoryEntry });

function toTime(value: string | undefined) {
  const time = value ? new Date(value).getTime() : Number.NaN;
  return Number.isNaN(time) ? null : time;
}

/** The scheduled slot, else when it resolved. Null when neither date is readable. */
function getAttemptTime(scheduledFor: string | undefined, resolvedAt: string) {
  return toTime(scheduledFor) ?? toTime(resolvedAt);
}

/** Every readable attempt, oldest first. */
function getAttempts(history: StreakHistory): DatedAttempt[] {
  const attempts: DatedAttempt[] = [];

  for (const entry of history.successHistory) {
    const at = getAttemptTime(entry.scheduledFor, entry.confirmedAt);

    if (at !== null) {
      attempts.push({ alarmId: entry.alarmId, at, outcome: 'cleared', kind: 'success', entry });
    }
  }

  for (const entry of history.failureHistory) {
    const at = getAttemptTime(entry.scheduledFor, entry.failedAt);

    if (at !== null) {
      const outcome = entry.gracedAt ? 'forgiven' : 'missed';
      attempts.push({ alarmId: entry.alarmId, at, outcome, kind: 'failure', entry });
    }
  }

  return attempts.sort((left, right) => left.at - right.at);
}

function applyAttempt(streaks: CheckpointStreaks, outcome: StreakAttempt['outcome']): CheckpointStreaks {
  if (outcome === 'forgiven') {
    return streaks;
  }

  const current = outcome === 'cleared' ? streaks.current + 1 : 0;
  return { current, longest: Math.max(streaks.longest, current) };
}

/** Running and best streak for every checkpoint with any recorded attempt. */
export function getStreaksByCheckpoint(history: StreakHistory) {
  const streaksByAlarmId = new Map<string, CheckpointStreaks>();

  for (const [alarmId, carry] of Object.entries(history.streakCarry ?? {})) {
    streaksByAlarmId.set(alarmId, { current: carry.current, longest: carry.longest });
  }

  for (const attempt of getAttempts(history)) {
    const previous = streaksByAlarmId.get(attempt.alarmId) ?? { current: 0, longest: 0 };
    streaksByAlarmId.set(attempt.alarmId, applyAttempt(previous, attempt.outcome));
  }

  return streaksByAlarmId;
}

/** Streaks for one checkpoint, from its own clears and misses. */
export function getCheckpointStreaks(history: StreakHistory, alarmId: string): CheckpointStreaks {
  return getStreaksByCheckpoint(history).get(alarmId) ?? { current: 0, longest: 0 };
}

/** The checkpoint's latest attempt that counts. Forgiven misses are skipped. */
export function getLatestStreakOutcome(history: StreakHistory, alarmId: string) {
  const latest = getAttempts(history)
    .filter((attempt) => attempt.alarmId === alarmId && attempt.outcome !== 'forgiven')
    .pop();

  return latest?.outcome ?? null;
}

/**
 * The one streak shown for the whole app: the longest run going right now among
 * checkpoints that still exist. Deleted checkpoints can't be missed, so they don't count.
 */
export function getHeadlineStreak(
  store: StreakHistory & { alarms: Pick<AlarmStore['alarms'][number], 'id' | 'label'>[] }
): HeadlineStreak | null {
  const streaksByAlarmId = getStreaksByCheckpoint(store);
  let headline: HeadlineStreak | null = null;

  for (const alarm of store.alarms) {
    const count = streaksByAlarmId.get(alarm.id)?.current ?? 0;

    if (count > (headline?.count ?? 0)) {
      headline = { alarmId: alarm.id, label: alarm.label, count };
    }
  }

  return headline;
}

/** Recompute the store's app-wide streak totals after its history or checkpoints change. */
export function withStreakTotals(store: AlarmStore): AlarmStore {
  const longest = [...getStreaksByCheckpoint(store).values()].map((streaks) => streaks.longest);

  return {
    ...store,
    currentStreak: getHeadlineStreak(store)?.count ?? 0,
    longestStreak: Math.max(store.longestStreak, ...longest),
  };
}

/** Whether an attempt is already counted in the checkpoint's carry, so it must not be added again. */
export function isFoldedIntoStreak(
  streakCarry: StreakHistory['streakCarry'],
  alarmId: string,
  scheduledFor: string | undefined,
  resolvedAt: string
) {
  const through = toTime(streakCarry?.[alarmId]?.through);
  const at = getAttemptTime(scheduledFor, resolvedAt);

  return through !== null && at !== null && at <= through;
}

function sortNewestFirst<T>(entries: T[], getResolvedAt: (entry: T) => string) {
  return [...entries].sort(
    (left, right) => new Date(getResolvedAt(right)).getTime() - new Date(getResolvedAt(left)).getTime()
  );
}

export function sortSuccessHistory(entries: SuccessHistoryEntry[]) {
  return sortNewestFirst(entries, (entry) => entry.confirmedAt);
}

export function sortFailureHistory(entries: FailureHistoryEntry[]) {
  return sortNewestFirst(entries, (entry) => entry.failedAt);
}

/** Keep the newest attempts and fold older ones into the carry. Streaks come out unchanged. */
export function trimStreakHistory(history: StreakHistory, maxEntries = MAX_HISTORY_ENTRIES): StreakHistory {
  const attempts = getAttempts(history);
  const overflow = Math.max(0, attempts.length - maxEntries);

  if (overflow === 0) {
    return {
      successHistory: sortSuccessHistory(history.successHistory),
      failureHistory: sortFailureHistory(history.failureHistory),
      streakCarry: history.streakCarry,
    };
  }

  const streakCarry: Record<string, StreakCarry> = { ...history.streakCarry };

  for (const attempt of attempts.slice(0, overflow)) {
    const previous = streakCarry[attempt.alarmId] ?? { current: 0, longest: 0 };
    streakCarry[attempt.alarmId] = {
      ...applyAttempt({ current: previous.current, longest: previous.longest }, attempt.outcome),
      through: new Date(attempt.at).toISOString(),
    };
  }

  const kept = attempts.slice(overflow);

  return {
    successHistory: sortSuccessHistory(
      kept.flatMap((attempt) => (attempt.kind === 'success' ? [attempt.entry] : []))
    ),
    failureHistory: sortFailureHistory(
      kept.flatMap((attempt) => (attempt.kind === 'failure' ? [attempt.entry] : []))
    ),
    streakCarry,
  };
}

/**
 * Combine carries from two stores (this account and guest data on the same phone).
 * The two can overlap, so runs aren't added together: the one that reaches furthest wins.
 */
export function mergeStreakCarries(
  carries: (StreakHistory['streakCarry'])[],
  alarmIdMap: Map<string, string> = new Map()
): StreakHistory['streakCarry'] {
  const merged: Record<string, StreakCarry> = {};

  for (const [sourceId, carry] of carries.flatMap((source) => Object.entries(source ?? {}))) {
    const alarmId = alarmIdMap.get(sourceId) ?? sourceId;
    const existing = merged[alarmId];

    if (!existing) {
      merged[alarmId] = carry;
      continue;
    }

    const furthest = (toTime(carry.through) ?? 0) > (toTime(existing.through) ?? 0) ? carry : existing;
    merged[alarmId] = { ...furthest, longest: Math.max(existing.longest, carry.longest) };
  }

  return Object.keys(merged).length > 0 ? merged : undefined;
}

/** Read carries back from storage, dropping anything malformed. */
export function normalizeStreakCarry(value: unknown): StreakHistory['streakCarry'] {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }

  const normalized: Record<string, StreakCarry> = {};

  for (const [alarmId, rawCarry] of Object.entries(value as Record<string, unknown>)) {
    const carry = (typeof rawCarry === 'object' && rawCarry !== null ? rawCarry : {}) as Partial<StreakCarry>;
    const through = typeof carry.through === 'string' ? carry.through : undefined;

    if (!through || toTime(through) === null || !Number.isFinite(carry.current)) {
      continue;
    }

    const current = Math.max(0, Math.trunc(carry.current as number));
    const longest = Number.isFinite(carry.longest) ? Math.trunc(carry.longest as number) : 0;
    normalized[alarmId] = { current, longest: Math.max(current, longest), through };
  }

  return Object.keys(normalized).length > 0 ? normalized : undefined;
}
