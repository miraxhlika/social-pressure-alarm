import type { AlarmStore, FailureHistoryEntry, SuccessHistoryEntry } from '../types/alarm';
import { getCheckpointStreaks } from './checkpoint-streak.ts';
import {
  applyGracePassEarning,
  getGracePassRecovery,
  normalizeGracePassCount,
  shouldEarnGracePass,
  spendGracePass,
} from './grace-pass.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 10, 1, 7, 0, 0);

function dayIso(dayIndex: number) {
  return new Date(START + dayIndex * DAY_MS).toISOString();
}

function success(alarmId: string, dayIndex: number): SuccessHistoryEntry {
  return {
    alarmId,
    label: 'Wake up',
    scheduledFor: dayIso(dayIndex),
    confirmedAt: dayIso(dayIndex),
    timeToScanSeconds: 20,
    gracePeriodSeconds: 120,
  };
}

function failure(alarmId: string, dayIndex: number): FailureHistoryEntry {
  return {
    alarmId,
    label: 'Wake up',
    scheduledFor: dayIso(dayIndex),
    failedAt: dayIso(dayIndex),
  };
}

function createStore(overrides: Partial<AlarmStore> = {}): AlarmStore {
  return {
    alarms: [],
    lifetimeAlarmCreations: 1,
    currentStreak: 0,
    longestStreak: 0,
    failureHistory: [],
    successHistory: [],
    checkpointPresets: [],
    gracePasses: 0,
    ...overrides,
  };
}

function clearsFor(alarmId: string, days: number, startDay = 0) {
  return Array.from({ length: days }, (_, index) => success(alarmId, startDay + index)).reverse();
}

Deno.test('grace pass counts normalize to the 0..1 bank (legacy stores default to 0)', () => {
  assertEquals(normalizeGracePassCount(undefined), 0);
  assertEquals(normalizeGracePassCount(Number.NaN), 0);
  assertEquals(normalizeGracePassCount(-2), 0);
  assertEquals(normalizeGracePassCount(1), 1);
  assertEquals(normalizeGracePassCount(5), 1);
});

Deno.test('a pass is earned on every 7th consecutive clear while the bank is empty', () => {
  assertEquals(shouldEarnGracePass(6, 0), false);
  assertEquals(shouldEarnGracePass(7, 0), true);
  assertEquals(shouldEarnGracePass(8, 0), false);
  assertEquals(shouldEarnGracePass(14, 0), true);
  assertEquals(shouldEarnGracePass(7, 1), false);
  assertEquals(shouldEarnGracePass(0, 0), false);
});

Deno.test('applyGracePassEarning banks one pass and records when it was earned', () => {
  const earnedAt = dayIso(6);
  const earned = applyGracePassEarning(createStore(), 7, earnedAt);
  assertEquals(earned.gracePasses, 1);
  assertEquals(earned.gracePassEarnedAt, earnedAt);

  const alreadyBanked = createStore({ gracePasses: 1, gracePassEarnedAt: dayIso(6) });
  assertEquals(applyGracePassEarning(alreadyBanked, 14, dayIso(13)), alreadyBanked);
});

Deno.test('graced misses do not reset the checkpoint streak', () => {
  const successes = [...clearsFor('a', 2, 6), ...clearsFor('a', 5)];
  const miss = failure('a', 5);

  const streakWith = (entry: FailureHistoryEntry) =>
    getCheckpointStreaks({ successHistory: successes, failureHistory: [entry] }, 'a').current;

  assertEquals(streakWith(miss), 2);
  assertEquals(streakWith({ ...miss, gracedAt: dayIso(5) }), 7);
});

Deno.test('recovery is offered with the pre-miss streak when a pass is banked', () => {
  const store = createStore({
    successHistory: clearsFor('a', 9),
    failureHistory: [failure('a', 9)],
    gracePasses: 1,
  });
  const recovery = getGracePassRecovery(store, 'a');

  assertEquals(recovery.eligible, true);
  assertEquals(recovery.preservedStreak, 9);
});

Deno.test('recovery is not offered without a pass, without a streak, or after a later clear', () => {
  const base = { successHistory: clearsFor('a', 9), failureHistory: [failure('a', 9)] };

  assertEquals(getGracePassRecovery(createStore({ ...base, gracePasses: 0 }), 'a').eligible, false);
  assertEquals(
    getGracePassRecovery(createStore({ failureHistory: [failure('a', 0)], gracePasses: 1 }), 'a').eligible,
    false
  );
  assertEquals(
    getGracePassRecovery(
      createStore({ ...base, successHistory: [success('a', 10), ...base.successHistory], gracePasses: 1 }),
      'a'
    ).eligible,
    false
  );
});

Deno.test('spending a pass forgives the miss, restores the streak, and empties the bank', () => {
  const store = createStore({
    successHistory: clearsFor('a', 9),
    failureHistory: [failure('a', 9)],
    longestStreak: 9,
    gracePasses: 1,
    gracePassEarnedAt: dayIso(6),
  });
  const spent = spendGracePass(store, 'a', dayIso(9));

  if (!spent) {
    throw new Error('Expected the pass to be spent');
  }

  assertEquals(getCheckpointStreaks(spent, 'a').current, 9);
  assertEquals(spent.gracePasses, 0);
  assertEquals(spent.gracePassEarnedAt, undefined);
  assertEquals(spent.failureHistory[0].gracedAt, dayIso(9));
  // A second spend has nothing to spend.
  assertEquals(spendGracePass(spent, 'a'), null);
});

Deno.test('after spending, the next pass arrives at the next multiple of 7', () => {
  const spent = spendGracePass(
    createStore({ successHistory: clearsFor('a', 10), failureHistory: [failure('a', 10)], gracePasses: 1 }),
    'a',
    dayIso(10)
  );

  if (!spent) {
    throw new Error('Expected the pass to be spent');
  }

  assertEquals(getCheckpointStreaks(spent, 'a').current, 10);
  const successHistory = [...clearsFor('a', 4, 11), ...spent.successHistory];
  const streak = getCheckpointStreaks({ ...spent, successHistory }, 'a').current;
  assertEquals(streak, 14);
  assertEquals(applyGracePassEarning({ ...spent, successHistory }, streak, dayIso(14)).gracePasses, 1);
});
