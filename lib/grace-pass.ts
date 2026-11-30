import type { AlarmStore, FailureHistoryEntry, SuccessHistoryEntry } from '../types/alarm';

/** A Grace Pass is earned every time the streak lands on a multiple of this. */
export const GRACE_PASS_STREAK_INTERVAL = 7;
export const MAX_BANKED_GRACE_PASSES = 1;

type StreakAttempt = {
  alarmId: string;
  outcome: 'confirmed' | 'missed';
  occurredAt: string;
};

function getOccurrenceTimestamp(scheduledFor: string | undefined, resolvedAt: string) {
  if (scheduledFor && !Number.isNaN(new Date(scheduledFor).getTime())) {
    return scheduledFor;
  }

  return resolvedAt;
}

export function normalizeGracePassCount(value: unknown) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return 0;
  }

  return Math.max(0, Math.min(MAX_BANKED_GRACE_PASSES, Math.trunc(value)));
}

/** Chronological attempts. Forgiven (graced) misses are skipped so they don't reset streaks. */
export function getStreakAttemptHistory(
  successHistory: SuccessHistoryEntry[],
  failureHistory: FailureHistoryEntry[]
): StreakAttempt[] {
  const successAttempts = successHistory.map<StreakAttempt>((entry) => ({
    alarmId: entry.alarmId,
    outcome: 'confirmed',
    occurredAt: getOccurrenceTimestamp(entry.scheduledFor, entry.confirmedAt),
  }));
  const failureAttempts = failureHistory
    .filter((entry) => !entry.gracedAt)
    .map<StreakAttempt>((entry) => ({
      alarmId: entry.alarmId,
      outcome: 'missed',
      occurredAt: getOccurrenceTimestamp(entry.scheduledFor, entry.failedAt),
    }));

  return [...successAttempts, ...failureAttempts].sort(
    (left, right) => new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime()
  );
}

export function computeCheckpointStreakStats(
  successHistory: SuccessHistoryEntry[],
  failureHistory: FailureHistoryEntry[],
  activeAlarmId: string
) {
  const currentStreakByAlarmId = new Map<string, number>();
  let activeAlarmCurrentStreak = 0;
  let longestStreak = 0;

  for (const attempt of getStreakAttemptHistory(successHistory, failureHistory)) {
    const previousStreak = currentStreakByAlarmId.get(attempt.alarmId) ?? 0;
    const nextStreak = attempt.outcome === 'confirmed' ? previousStreak + 1 : 0;

    currentStreakByAlarmId.set(attempt.alarmId, nextStreak);
    longestStreak = Math.max(longestStreak, nextStreak);

    if (attempt.alarmId === activeAlarmId) {
      activeAlarmCurrentStreak = nextStreak;
    }
  }

  return {
    currentStreak: activeAlarmCurrentStreak,
    longestStreak,
  };
}

export function shouldEarnGracePass(currentStreak: number, bankedPasses: number) {
  return (
    currentStreak > 0 &&
    currentStreak % GRACE_PASS_STREAK_INTERVAL === 0 &&
    normalizeGracePassCount(bankedPasses) < MAX_BANKED_GRACE_PASSES
  );
}

/** Apply the earning rule after a newly recorded clear. */
export function applyGracePassEarning(store: AlarmStore, earnedAt: string): AlarmStore {
  if (!shouldEarnGracePass(store.currentStreak, store.gracePasses)) {
    return store;
  }

  return {
    ...store,
    gracePasses: MAX_BANKED_GRACE_PASSES,
    gracePassEarnedAt: earnedAt,
  };
}

function getLatestUngracedFailure(store: AlarmStore, alarmId: string) {
  return store.failureHistory.find((entry) => entry.alarmId === alarmId && !entry.gracedAt) ?? null;
}

function isSameFailure(left: FailureHistoryEntry, right: FailureHistoryEntry) {
  return (
    left.alarmId === right.alarmId &&
    left.failedAt === right.failedAt &&
    (left.scheduledFor ?? '') === (right.scheduledFor ?? '')
  );
}

export type GracePassRecovery = {
  eligible: boolean;
  /** The streak the pass would protect (what the user had before the miss). */
  preservedStreak: number;
  failure: FailureHistoryEntry | null;
};

/**
 * A pass can forgive the latest miss for this checkpoint when one is banked, the miss is still
 * the checkpoint's most recent attempt, and there's a streak worth protecting.
 */
export function getGracePassRecovery(store: AlarmStore, alarmId: string): GracePassRecovery {
  const failure = getLatestUngracedFailure(store, alarmId);

  if (!failure || normalizeGracePassCount(store.gracePasses) < 1) {
    return { eligible: false, preservedStreak: 0, failure };
  }

  const attempts = getStreakAttemptHistory(store.successHistory, store.failureHistory).filter(
    (attempt) => attempt.alarmId === alarmId
  );
  const latestAttempt = attempts[attempts.length - 1];

  if (!latestAttempt || latestAttempt.outcome !== 'missed') {
    return { eligible: false, preservedStreak: 0, failure };
  }

  const forgivenFailureHistory = store.failureHistory.map((entry) =>
    isSameFailure(entry, failure) ? { ...entry, gracedAt: 'preview' } : entry
  );
  const preservedStreak = computeCheckpointStreakStats(
    store.successHistory,
    forgivenFailureHistory,
    alarmId
  ).currentStreak;

  return {
    eligible: preservedStreak > 0,
    preservedStreak,
    failure,
  };
}

/** Spend the banked pass on the checkpoint's latest miss. Returns null when not eligible. */
export function spendGracePass(
  store: AlarmStore,
  alarmId: string,
  spentAt = new Date().toISOString()
): AlarmStore | null {
  const recovery = getGracePassRecovery(store, alarmId);

  if (!recovery.eligible || !recovery.failure) {
    return null;
  }

  const targetFailure = recovery.failure;
  const failureHistory = store.failureHistory.map((entry) =>
    isSameFailure(entry, targetFailure) ? { ...entry, gracedAt: spentAt } : entry
  );
  const streakStats = computeCheckpointStreakStats(store.successHistory, failureHistory, alarmId);

  return {
    ...store,
    failureHistory,
    currentStreak: streakStats.currentStreak,
    longestStreak: Math.max(store.longestStreak, streakStats.longestStreak),
    gracePasses: normalizeGracePassCount(store.gracePasses) - 1,
    gracePassEarnedAt: undefined,
  };
}
