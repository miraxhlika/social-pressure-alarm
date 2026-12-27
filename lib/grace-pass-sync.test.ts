import type { FailureHistoryEntry } from '../types/alarm';
import {
  applyUsedGracePasses,
  getUnsyncedGracePassEvents,
  type GracePassEvent,
  mergeGracePassBanks,
  normalizeGracePassCount,
} from './grace-pass-sync.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const day = (index: number) => new Date(Date.UTC(2026, 10, index, 7)).toISOString();
/** Postgres writes the same moment differently. */
const pgDay = (index: number) => day(index).replace('.000Z', '+00:00');

const miss = (index: number, gracedAt?: string): FailureHistoryEntry => ({
  alarmId: 'a',
  label: 'Wake up',
  scheduledFor: day(index),
  failedAt: day(index),
  gracedAt,
});
const used = (missedDay: number, usedDay: number): GracePassEvent => ({
  kind: 'used',
  occurredAt: pgDay(usedDay),
  alarmId: 'a',
  missedAt: pgDay(missedDay),
});
const earned = (earnedDay: number): GracePassEvent => ({ kind: 'earned', occurredAt: pgDay(earnedDay) });
const emptyBank = { gracePasses: 0 };

Deno.test('saved counts are read as none or one, and older stores without one as none', () => {
  assertEquals([undefined, Number.NaN, -2, 1, 5].map(normalizeGracePassCount), [0, 0, 0, 1, 1]);
});

Deno.test('a forgiven miss stays forgiven on a new phone', () => {
  const history = applyUsedGracePasses([miss(9), miss(8)], [used(8, 9)]);
  assertEquals(history.map((entry) => entry.gracedAt), [undefined, pgDay(9)]);
});

Deno.test('a banked pass appears on a new phone', () => {
  assertEquals(mergeGracePassBanks([emptyBank], [], [earned(7)]), {
    gracePasses: 1,
    gracePassEarnedAt: pgDay(7),
  });
});

Deno.test('a phone that was offline cannot bring back a used pass', () => {
  const offlineBank = { gracePasses: 1, gracePassEarnedAt: day(7) };
  const events = [used(8, 9), earned(7)];
  assertEquals(mergeGracePassBanks([offlineBank], [], events).gracePasses, 0);
  // The next one earned counts again.
  assertEquals(mergeGracePassBanks([offlineBank], [], [earned(16), ...events]).gracePasses, 1);
});

Deno.test('a pass used here is not given back before the account hears about it', () => {
  assertEquals(mergeGracePassBanks([emptyBank], [miss(8, day(9))], [earned(7)]).gracePasses, 0);
});

Deno.test('without the account the phone keeps its own bank', () => {
  const bank = { gracePasses: 1, gracePassEarnedAt: day(7) };
  assertEquals(mergeGracePassBanks([bank, emptyBank], [], []), bank);
  assertEquals(mergeGracePassBanks([{ gracePasses: 1 }], [], []).gracePasses, 1);
});

Deno.test('only what the account is missing is uploaded', () => {
  const store = { gracePasses: 1, gracePassEarnedAt: day(16), failureHistory: [miss(10), miss(8, day(9))] };
  assertEquals(getUnsyncedGracePassEvents(store, [used(8, 9)]), [{ kind: 'earned', occurredAt: day(16) }]);
  assertEquals(getUnsyncedGracePassEvents(store, [used(8, 9), earned(16)]), []);
  assertEquals(getUnsyncedGracePassEvents(store, []).length, 2);
});
