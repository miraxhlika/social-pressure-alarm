import type { AlarmStore, FailureHistoryEntry, SuccessHistoryEntry } from '../types/alarm';
import { MAX_HISTORY_ENTRIES } from '../types/alarm.ts';
import {
  getCheckpointStreaks,
  getHeadlineStreak,
  getStreaksByCheckpoint,
  isFoldedIntoStreak,
  mergeStreakCarries,
  normalizeStreakCarry,
  type StreakHistory,
  trimStreakHistory,
  withStreakTotals,
} from './checkpoint-streak.ts';
import { applyGracePassEarning, getGracePassRecovery, spendGracePass } from './grace-pass.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const day = (n: number) => new Date(Date.UTC(2026, 11, n, 8)).toISOString();

function clear(n: number, alarmId = 'a'): SuccessHistoryEntry {
  return {
    alarmId,
    label: alarmId,
    scheduledFor: day(n),
    confirmedAt: day(n),
    timeToScanSeconds: 5,
    gracePeriodSeconds: 600,
  };
}

function miss(n: number, alarmId = 'a', gracedAt?: string): FailureHistoryEntry {
  return { alarmId, label: alarmId, scheduledFor: day(n), failedAt: day(n), gracedAt };
}

function history(successHistory: SuccessHistoryEntry[], failureHistory: FailureHistoryEntry[] = []): StreakHistory {
  return { successHistory, failureHistory };
}

function createStore(alarmIds: string[], overrides: Partial<AlarmStore> = {}): AlarmStore {
  return {
    alarms: alarmIds.map((id) => ({ id, label: `Checkpoint ${id}` }) as AlarmStore['alarms'][number]),
    lifetimeAlarmCreations: alarmIds.length,
    currentStreak: 0,
    longestStreak: 0,
    failureHistory: [],
    successHistory: [],
    checkpointPresets: [],
    gracePasses: 0,
    ...overrides,
  };
}

Deno.test('a checkpoint with no runs has no streak', () => {
  assertEquals(getCheckpointStreaks(history([]), 'a'), { current: 0, longest: 0 });
});

Deno.test('clears count up and a miss resets the current run', () => {
  const entries = history([clear(1), clear(2), clear(3), clear(5)], [miss(4)]);
  assertEquals(getCheckpointStreaks(entries, 'a'), { current: 1, longest: 3 });
});

Deno.test('a miss forgiven by a Grace Pass keeps the run going', () => {
  const entries = history([clear(1), clear(3)], [miss(2, 'a', day(2))]);
  assertEquals(getCheckpointStreaks(entries, 'a'), { current: 2, longest: 2 });
});

Deno.test('order follows the scheduled run, not the order entries were stored', () => {
  const entries = history([clear(3), clear(1)], [miss(2)]);
  assertEquals(getCheckpointStreaks(entries, 'a'), { current: 1, longest: 1 });
});

Deno.test('entries with unreadable dates are ignored', () => {
  const unreadable = { scheduledFor: undefined, confirmedAt: 'not a date', failedAt: '' };
  const entries = history([{ ...clear(1), ...unreadable }], [{ ...miss(1), ...unreadable }]);
  assertEquals(getCheckpointStreaks(entries, 'a'), { current: 0, longest: 0 });
});

Deno.test('trimming folds old attempts into the carry without changing any streak', () => {
  const full = history(
    [...[1, 2, 3, 5, 6, 7, 9].map((n) => clear(n)), ...[2, 4, 6].map((n) => clear(n, 'b'))],
    [miss(4), miss(8, 'a', day(8)), miss(5, 'b')]
  );
  const expected = [...getStreaksByCheckpoint(full)].sort();

  // Whatever the cap is, and wherever it falls relative to misses and forgiven misses.
  for (let cap = 0; cap <= 14; cap += 1) {
    const trimmed = trimStreakHistory(full, cap);
    const kept = trimmed.successHistory.length + trimmed.failureHistory.length;
    assertEquals(kept, Math.min(cap, 13));
    assertEquals([...getStreaksByCheckpoint(trimmed)].sort(), expected);
    // Trimming what was already trimmed folds further, and still agrees.
    assertEquals([...getStreaksByCheckpoint(trimStreakHistory(trimmed, 1))].sort(), expected);
  }
});

Deno.test('streaks and Grace Passes keep going for years, however many checkpoints there are', () => {
  for (const checkpointCount of [1, 2, 5]) {
    const alarmIds = Array.from({ length: checkpointCount }, (_, index) => `c${index}`);
    let store = createStore(alarmIds);
    const earnedOn: number[] = [];

    for (let n = 1; n <= 500; n += 1) {
      for (const alarmId of alarmIds) {
        store = withStreakTotals({
          ...store,
          ...trimStreakHistory({ ...store, successHistory: [clear(n, alarmId), ...store.successHistory] }),
        });
        const next = applyGracePassEarning(store, getCheckpointStreaks(store, alarmId).current, day(n));
        if (next !== store) {
          earnedOn.push(n);
        }
        // Spend it straight away so every multiple of 7 has room to earn.
        store = { ...next, gracePasses: 0 };
      }
    }

    assertEquals(store.currentStreak, 500);
    assertEquals(store.longestStreak, 500);
    assertEquals(store.successHistory.length, MAX_HISTORY_ENTRIES);
    assertEquals(earnedOn.length, checkpointCount * 71);
    assertEquals(earnedOn.every((n) => n % 7 === 0), true);
  }
});

Deno.test('a Grace Pass protects a run that is longer than saved history', () => {
  const clears = Array.from({ length: 30 }, (_, index) => clear(index + 1));
  const store = createStore(['a'], {
    ...trimStreakHistory(history(clears, [miss(31)]), 5),
    gracePasses: 1,
  });

  assertEquals(getCheckpointStreaks(store, 'a'), { current: 0, longest: 30 });
  assertEquals(getGracePassRecovery(store, 'a').preservedStreak, 30);
  assertEquals(spendGracePass(store, 'a')?.currentStreak, 30);
});

Deno.test('the headline is the longest run still going among checkpoints that exist', () => {
  const store = createStore(['a', 'b'], {
    successHistory: [clear(1), clear(2), clear(1, 'b'), clear(2, 'b'), clear(3, 'b'), ...[1, 2, 3, 4].map((n) => clear(n, 'gone'))],
    failureHistory: [miss(3)],
  });

  assertEquals(getHeadlineStreak(store), { alarmId: 'b', label: 'Checkpoint b', count: 3 });
  // Missing one checkpoint doesn't hide another one's run, and the deleted one still counts as a best.
  assertEquals(withStreakTotals(store).currentStreak, 3);
  assertEquals(withStreakTotals(store).longestStreak, 4);
  assertEquals(getHeadlineStreak(createStore(['a'])), null);
});

Deno.test('attempts the server sends again are recognised as already counted', () => {
  const trimmed = trimStreakHistory(history([1, 2, 3, 4].map((n) => clear(n))), 2);

  assertEquals(isFoldedIntoStreak(trimmed.streakCarry, 'a', day(1), day(1)), true);
  assertEquals(isFoldedIntoStreak(trimmed.streakCarry, 'a', day(2), day(9)), true);
  assertEquals(isFoldedIntoStreak(trimmed.streakCarry, 'a', day(3), day(3)), false);
  assertEquals(isFoldedIntoStreak(trimmed.streakCarry, 'b', day(1), day(1)), false);
  assertEquals(isFoldedIntoStreak(undefined, 'a', day(1), day(1)), false);
});

Deno.test('merging guest and account carries never adds overlapping runs together', () => {
  const account = { a: { current: 12, longest: 40, through: day(10) } };
  const guest = { guestA: { current: 30, longest: 30, through: day(20) }, g: { current: 2, longest: 2, through: day(1) } };

  assertEquals(mergeStreakCarries([account, guest], new Map([['guestA', 'a']])), {
    a: { current: 30, longest: 40, through: day(20) },
    g: { current: 2, longest: 2, through: day(1) },
  });
  assertEquals(mergeStreakCarries([undefined, undefined]), undefined);
});

Deno.test('saved carries survive storage and malformed ones are dropped', () => {
  const saved = { a: { current: 21, longest: 30, through: day(1) } };

  assertEquals(normalizeStreakCarry(JSON.parse(JSON.stringify(saved))), saved);
  assertEquals(normalizeStreakCarry({ a: { current: 5, longest: 1, through: 'never' }, b: null, c: 3 }), undefined);
  assertEquals(normalizeStreakCarry(undefined), undefined);
});
