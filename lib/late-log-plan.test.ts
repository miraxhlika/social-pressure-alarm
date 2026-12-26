import type { Alarm, AlarmStore, FailureHistoryEntry } from '../types/alarm';
import { withStreakTotals } from './checkpoint-streak.ts';
import { getComebackMoment } from './comeback-plan.ts';
import { getGracePassRecovery, spendGracePass } from './grace-pass.ts';
import {
  applyLateLogs,
  canChangeLateLog,
  getUnsyncedLateLogs,
  getWindowClosedAt,
  mergeLateLog,
  readLateLog,
  resolveLateTime,
  setLateLog,
  wasClosedByStop,
} from './late-log-plan.ts';
import { getProgressSummary, getWeeklyCompletionStats } from './progress.ts';
import { getWeekMarks } from './week-marks.ts';
import { buildWidgetSnapshot } from './widget-snapshot-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const SCHEDULED = Date.UTC(2026, 11, 20, 7);
const at = (offsetMs: number) => new Date(SCHEDULED + offsetMs);
const iso = (offsetMs: number) => at(offsetMs).toISOString();
/** Postgres writes the same moment differently. */
const pg = (value: string) => value.replace('.000Z', '+00:00');

const miss = (overrides: Partial<FailureHistoryEntry> = {}): FailureHistoryEntry => ({
  alarmId: 'meds',
  label: 'Meds',
  scheduledFor: iso(0),
  failedAt: iso(2 * MINUTE_MS),
  ...overrides,
});

Deno.test('a miss can be logged late for 24 hours after its time', () => {
  assertEquals(canChangeLateLog(miss(), SCHEDULED + 23 * HOUR_MS + 59 * MINUTE_MS), true);
  assertEquals(canChangeLateLog(miss(), SCHEDULED + 24 * HOUR_MS + MINUTE_MS), false);
  // The phone may only notice the miss hours later. That doesn't extend the time.
  assertEquals(canChangeLateLog(miss({ failedAt: iso(20 * HOUR_MS) }), SCHEDULED + 25 * HOUR_MS), false);
});

Deno.test('a miss that was tried again cannot be logged late', () => {
  assertEquals(canChangeLateLog(miss({ retryScheduledFor: iso(HOUR_MS) }), SCHEDULED + 2 * HOUR_MS), false);
});

Deno.test('the window closes at its end, not when the phone noticed the miss', () => {
  assertEquals(getWindowClosedAt(miss({ failedAt: iso(3 * HOUR_MS) }), 120).toISOString(), iso(2 * MINUTE_MS));
  // A window made longer since then doesn't move an earlier miss.
  assertEquals(getWindowClosedAt(miss(), 900).toISOString(), iso(2 * MINUTE_MS));
  assertEquals(getWindowClosedAt(miss({ scheduledFor: undefined }), 120).toISOString(), iso(2 * MINUTE_MS));
});

Deno.test('a picked time lands on the right day', () => {
  const closedAt = new Date(2026, 11, 20, 23, 52);
  const now = new Date(2026, 11, 21, 0, 20);

  assertEquals(resolveLateTime(0, 20, closedAt, now), new Date(2026, 11, 21, 0, 20));
  assertEquals(resolveLateTime(0, 5, closedAt, now), new Date(2026, 11, 21, 0, 5));
  assertEquals(resolveLateTime(23, 55, closedAt, now), new Date(2026, 11, 20, 23, 55));
});

Deno.test('a time before the window closed or still to come is refused', () => {
  const closedAt = new Date(2026, 11, 20, 7, 2);
  const now = new Date(2026, 11, 20, 8, 20, 30);

  assertEquals(resolveLateTime(7, 1, closedAt, now), null);
  assertEquals(resolveLateTime(8, 21, closedAt, now), null);
  assertEquals(resolveLateTime(8, 20, closedAt, now), new Date(2026, 11, 20, 8, 20));
});

Deno.test('the minute the window closed in can be picked', () => {
  const closedAt = new Date(2026, 11, 20, 7, 1, 30);
  assertEquals(resolveLateTime(7, 1, closedAt, new Date(2026, 11, 20, 8, 0)), closedAt);
});

Deno.test('undo removes the time and counts as a newer change', () => {
  const logged = setLateLog(miss(), at(80 * MINUTE_MS), at(80 * MINUTE_MS));
  assertEquals(logged.doneLateAt, iso(80 * MINUTE_MS));

  const undone = setLateLog(logged, null, at(81 * MINUTE_MS));
  assertEquals(undone.doneLateAt, undefined);
  assertEquals(undone.lateLoggedAt, iso(81 * MINUTE_MS));
});

Deno.test('a change here is newest even when another phone has a faster clock', () => {
  const fromFastPhone = miss({ doneLateAt: iso(HOUR_MS), lateLoggedAt: iso(3 * HOUR_MS) });
  const undone = setLateLog(fromFastPhone, null, at(2 * HOUR_MS));
  assertEquals(mergeLateLog(undone, fromFastPhone).doneLateAt, undefined);
});

Deno.test('the newest change wins in either order', () => {
  const older = { doneLateAt: iso(HOUR_MS), lateLoggedAt: iso(HOUR_MS) };
  const newer = { doneLateAt: iso(30 * MINUTE_MS), lateLoggedAt: iso(2 * HOUR_MS) };
  const undo = { lateLoggedAt: iso(3 * HOUR_MS) };

  assertEquals(mergeLateLog(older, newer), newer);
  assertEquals(mergeLateLog(newer, older), newer);
  assertEquals(mergeLateLog(newer, undo), undo);
  assertEquals(mergeLateLog(undo, newer), undo);
  assertEquals(mergeLateLog(older, undefined), older);
  assertEquals(mergeLateLog({}, older), older);
  assertEquals(mergeLateLog({}, {}), {});
});

Deno.test('a saved change is put back only on the miss it belongs to', () => {
  const saved = miss({ doneLateAt: iso(HOUR_MS), lateLoggedAt: iso(HOUR_MS) });
  const other = miss({ scheduledFor: iso(-24 * HOUR_MS) });
  // How the same miss comes back from the account.
  const remote = miss({ scheduledFor: pg(iso(0)), gracedAt: iso(HOUR_MS) });
  const [first, second] = applyLateLogs([remote, other], [saved]);

  assertEquals(first.doneLateAt, iso(HOUR_MS));
  assertEquals(first.gracedAt, iso(HOUR_MS));
  assertEquals(second, other);

  const undone = miss({ lateLoggedAt: iso(2 * HOUR_MS) });
  assertEquals(applyLateLogs([undone], [saved])[0].doneLateAt, undefined);
});

Deno.test('only changes the account is missing are uploaded', () => {
  const logged = miss({ doneLateAt: iso(HOUR_MS), lateLoggedAt: iso(HOUR_MS) });
  const inAccount = (overrides: Partial<FailureHistoryEntry> = {}) => miss({ scheduledFor: pg(iso(0)), ...overrides });

  assertEquals(getUnsyncedLateLogs([logged], [inAccount()]), [logged]);
  assertEquals(getUnsyncedLateLogs([logged], [inAccount({ lateLoggedAt: pg(iso(0)) })]), [logged]);
  // The same moment written the way Postgres writes it.
  assertEquals(getUnsyncedLateLogs([logged], [inAccount({ lateLoggedAt: pg(iso(HOUR_MS)) })]), []);
  assertEquals(getUnsyncedLateLogs([logged], [inAccount({ lateLoggedAt: iso(2 * HOUR_MS) })]), []);
  // The miss itself hasn't arrived yet, so there is nothing to add the time to.
  assertEquals(getUnsyncedLateLogs([logged], []), []);
  assertEquals(getUnsyncedLateLogs([miss()], [inAccount()]), []);
  // An undo has to reach the account too.
  const undone = miss({ lateLoggedAt: iso(2 * HOUR_MS) });
  assertEquals(getUnsyncedLateLogs([undone], [inAccount({ lateLoggedAt: iso(HOUR_MS) })]), [undone]);
});

Deno.test('event metadata is read only when it is complete and valid', () => {
  const log = { doneLateAt: iso(HOUR_MS), lateLoggedAt: iso(HOUR_MS) };

  assertEquals(readLateLog({ gracePeriodSeconds: 120, ...log }), log);
  assertEquals(readLateLog({ lateLoggedAt: log.lateLoggedAt }), { lateLoggedAt: log.lateLoggedAt });
  for (const metadata of [null, 'oops', {}, { doneLateAt: log.doneLateAt }, { doneLateAt: 'soon', lateLoggedAt: 5 }]) {
    assertEquals(readLateLog(metadata), {});
  }
});

/** Seven clears, a miss, and a banked pass that can still cover it. */
function createStore(failure: FailureHistoryEntry): AlarmStore {
  return withStreakTotals({
    alarms: [{ id: 'meds', label: 'Meds', isActive: true, scheduledFor: iso(24 * HOUR_MS), gracePeriodSeconds: 120 } as Alarm],
    lifetimeAlarmCreations: 1,
    currentStreak: 0,
    longestStreak: 0,
    checkpointPresets: [],
    gracePasses: 1,
    successHistory: Array.from({ length: 7 }, (_, index) => ({
      alarmId: 'meds',
      label: 'Meds',
      scheduledFor: iso(-(index + 1) * 24 * HOUR_MS),
      confirmedAt: iso(-(index + 1) * 24 * HOUR_MS),
      timeToScanSeconds: 20,
      gracePeriodSeconds: 120,
    })),
    failureHistory: [failure],
  });
}

Deno.test('a late time changes no score', () => {
  const now = SCHEDULED + 2 * HOUR_MS;
  const score = (failure: FailureHistoryEntry) => {
    const store = createStore(failure);
    const recovery = getGracePassRecovery(store, 'meds');

    return {
      streaks: [store.currentStreak, store.longestStreak],
      summary: getProgressSummary(store, now),
      weekly: getWeeklyCompletionStats(store, now),
      pass: [recovery.eligible, recovery.preservedStreak],
      comeback: getComebackMoment(store, [], now),
      week: getWeekMarks(store.successHistory, store.failureHistory, new Date(now)),
      widget: buildWidgetSnapshot(store, now),
    };
  };
  const without = score(miss());

  assertEquals(without.pass, [true, 7]);
  assertEquals(without.weekly.failures, 1);
  assertEquals(score(setLateLog(miss(), at(80 * MINUTE_MS), at(80 * MINUTE_MS))), without);
});

Deno.test('a Grace Pass and a late time survive each other', () => {
  const logged = setLateLog(miss(), at(HOUR_MS), at(HOUR_MS));
  const covered = spendGracePass(createStore(logged), 'meds')!.failureHistory[0];
  assertEquals(covered.doneLateAt, iso(HOUR_MS));
  assertEquals(Boolean(covered.gracedAt), true);

  const loggedAfter = setLateLog(miss({ gracedAt: iso(HOUR_MS) }), at(2 * HOUR_MS), at(2 * HOUR_MS));
  assertEquals(loggedAfter.gracedAt, iso(HOUR_MS));
  assertEquals(setLateLog(loggedAfter, null, at(3 * HOUR_MS)).gracedAt, iso(HOUR_MS));
});

Deno.test('after an emergency stop, a late time counts from the stop', () => {
  const stopped = miss({ failedAt: iso(3 * MINUTE_MS), emergencyStoppedAt: iso(3 * MINUTE_MS) });
  const closedAt = getWindowClosedAt(stopped, 600);
  assertEquals(closedAt.toISOString(), iso(3 * MINUTE_MS));
  assertEquals(wasClosedByStop(stopped, closedAt), true);

  // Saving the stop failed, and the window then ran out.
  const savedLater = { ...stopped, failedAt: iso(10 * MINUTE_MS) };
  assertEquals(wasClosedByStop(savedLater, getWindowClosedAt(savedLater, 600)), false);
  assertEquals(wasClosedByStop(miss(), getWindowClosedAt(miss(), 600)), false);
});

Deno.test('a late time keeps the emergency stop on the miss', () => {
  const stopped = miss({ emergencyStoppedAt: iso(MINUTE_MS) });
  const logged = setLateLog(stopped, at(HOUR_MS), at(HOUR_MS));
  assertEquals(logged.emergencyStoppedAt, iso(MINUTE_MS));
  assertEquals(applyLateLogs([stopped], [logged])[0].emergencyStoppedAt, iso(MINUTE_MS));
});
