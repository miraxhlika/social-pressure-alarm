import type { AlarmStore, FailureHistoryEntry } from '../types/alarm';
import { getCheckpointStreaks, getLatestStreakOutcome, withStreakTotals } from './checkpoint-streak';

/** A Grace Pass is earned every time the streak lands on a multiple of this. */
export const GRACE_PASS_STREAK_INTERVAL = 7;
export const MAX_BANKED_GRACE_PASSES = 1;

export function normalizeGracePassCount(value: unknown) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return 0;
  }

  return Math.max(0, Math.min(MAX_BANKED_GRACE_PASSES, Math.trunc(value)));
}

export function shouldEarnGracePass(currentStreak: number, bankedPasses: number) {
  return (
    currentStreak > 0 &&
    currentStreak % GRACE_PASS_STREAK_INTERVAL === 0 &&
    normalizeGracePassCount(bankedPasses) < MAX_BANKED_GRACE_PASSES
  );
}

/** Apply the earning rule after a newly recorded clear, using the cleared checkpoint's own streak. */
export function applyGracePassEarning(
  store: AlarmStore,
  checkpointStreak: number,
  earnedAt: string
): AlarmStore {
  if (!shouldEarnGracePass(checkpointStreak, store.gracePasses)) {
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

  if (getLatestStreakOutcome(store, alarmId) !== 'missed') {
    return { eligible: false, preservedStreak: 0, failure };
  }

  const forgivenFailureHistory = store.failureHistory.map((entry) =>
    isSameFailure(entry, failure) ? { ...entry, gracedAt: 'preview' } : entry
  );
  const preservedStreak = getCheckpointStreaks(
    { ...store, failureHistory: forgivenFailureHistory },
    alarmId
  ).current;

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

  return withStreakTotals({
    ...store,
    failureHistory,
    gracePasses: normalizeGracePassCount(store.gracePasses) - 1,
    gracePassEarnedAt: undefined,
  });
}
