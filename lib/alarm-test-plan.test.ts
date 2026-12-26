import {
  ALARM_TEST_DETAIL,
  findPendingTest,
  getAlarmTestSummary,
  getAlarmTestConflict,
  getConflictingTestId,
  getSilenceCauses,
  isOtherAlarmRinging,
  normalizeAlarmTestResult,
  readAlarmTest,
} from './alarm-test-plan';
import type { RingEvent } from './ring-test-plan';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const DUE = 1_000_000;
const test = { alarmId: 'test', dueAtMs: DUE };
const held = { id: 'test', isRinging: false, firesAtMs: DUE, slot: ALARM_TEST_DETAIL };
const event = (kind: RingEvent['kind'], atMs = DUE + 4000, alarmId = 'test'): RingEvent => ({ kind, alarmId, atMs });

Deno.test('counts down in whole seconds while iOS holds the alarm', () => {
  assertEquals(readAlarmTest(test, [], [held], DUE - 9400), { kind: 'waiting', secondsLeft: 10 });
  assertEquals(readAlarmTest(test, [], [held], DUE - 1), { kind: 'waiting', secondsLeft: 1 });
  assertEquals(readAlarmTest(test, [], [held], DUE + 1000), { kind: 'waiting', secondsLeft: 0 });
});

Deno.test('rings, then ends with a tap', () => {
  assertEquals(readAlarmTest(test, [], [{ ...held, isRinging: true }], DUE + 500), { kind: 'ringing' });
  for (const kind of ['stopped', 'opened', 'silenced'] as const) {
    assertEquals(readAlarmTest(test, [event(kind)], [], DUE + 5000), { kind: 'ended', endedAtMs: DUE + 4000 });
  }
});

Deno.test('without a tap it ends too, but claims nothing', () => {
  assertEquals(readAlarmTest(test, [], [], DUE + 1000), { kind: 'ended', endedAtMs: null });
  assertEquals(readAlarmTest(test, [], [held], DUE + 20_000), { kind: 'ended', endedAtMs: null });
});

Deno.test('an alarm that was removed before it rang is not a result', () => {
  assertEquals(readAlarmTest(test, [event('cancelled', DUE - 3000)], [], DUE - 2000), { kind: 'cancelled' });
  assertEquals(readAlarmTest(test, [], [], DUE - 2000), { kind: 'cancelled' });
});

Deno.test('taps on other alarms do not end the test', () => {
  assertEquals(readAlarmTest(test, [event('stopped', DUE - 5000, 'wake')], [held], DUE - 4000), {
    kind: 'waiting',
    secondsLeft: 4,
  });
});

Deno.test('finds a test that is still set, and no other alarm', () => {
  assertEquals(findPendingTest([{ id: 'wake', isRinging: false, firesAtMs: DUE, ownerId: 'wake', slot: 'weekly' }]), null);
  assertEquals(findPendingTest([held]), test);
});

Deno.test('notices another alarm that is ringing', () => {
  assertEquals(isOtherAlarmRinging([{ ...held, isRinging: true }]), false);
  assertEquals(isOtherAlarmRinging([{ id: 'wake', isRinging: true, slot: 'weekly' }]), true);
  assertEquals(isOtherAlarmRinging([{ id: 'wake', isRinging: false }]), false);
});

Deno.test('alarms being off is only given as a cause when iOS says so', () => {
  assertEquals(getSilenceCauses('granted').map((cause) => cause.id), ['volume', 'headphones']);
  assertEquals(getSilenceCauses('denied').map((cause) => cause.id), ['access', 'volume', 'headphones']);
});

Deno.test('Settings shows the last answer, also a bad one', () => {
  const formatDate = () => '25 Dec';
  assertEquals(getAlarmTestSummary(null, formatDate), undefined);
  assertEquals(getAlarmTestSummary({ atMs: DUE, wasHeard: true }, formatDate), 'Heard on 25 Dec');
  assertEquals(getAlarmTestSummary({ atMs: DUE, wasHeard: false }, formatDate), 'Not heard on 25 Dec');
});

Deno.test('a damaged saved result counts as none', () => {
  assertEquals(normalizeAlarmTestResult({ atMs: 'x', wasHeard: true }), null);
  assertEquals(normalizeAlarmTestResult(null), null);
  assertEquals(normalizeAlarmTestResult({ atMs: DUE, wasHeard: true }), { atMs: DUE, wasHeard: true });
});

const now = DUE - 10_000;
const alarm = { id: 'wake', ownerId: 'checkpoint', isRinging: false };
const minute = 60_000;

Deno.test('a new test leaves room before a dated alarm, including a follow-up or one due during the countdown', () => {
  for (const firesAtMs of [now, now + 1, DUE, DUE + 16 * minute - 1]) {
    assertEquals(getAlarmTestConflict([{ ...alarm, firesAtMs }], DUE, now), 'other-soon');
  }
  assertEquals(getAlarmTestConflict([{ ...alarm, firesAtMs: DUE + 16 * minute }], DUE, now), null);
  assertEquals(getAlarmTestConflict([{ ...alarm, isRinging: true }], DUE, now), 'other-ringing');
  assertEquals(getAlarmTestConflict([held], DUE, now), null);
});

Deno.test('a test before midnight checks the next weekly ring on the local day', () => {
  const start = Date.parse('2026-12-25T22:59:55Z');
  const weekly = { hour: 0, minute: 10, days: [6] };
  const check = (days: number[]) =>
    getAlarmTestConflict([{ ...alarm, weekly: { ...weekly, days } }], start + 10_000, start, 'Europe/Tirane');
  assertEquals(check([6]), 'other-soon');
  assertEquals(check([5]), null);
  assertEquals(check([]), null);
});

Deno.test('a rescheduled checkpoint displaces only a conflicting test, even while its screen is closed', () => {
  const dated = { dueAtMs: DUE + 5 * minute };
  assertEquals(getConflictingTestId([held], [dated], now), test.alarmId);
  assertEquals(getConflictingTestId([held], [{ dueAtMs: DUE + 16 * minute }], now), null);
  assertEquals(getConflictingTestId([{ ...held, isRinging: true }], [dated], DUE + 2000), test.alarmId);
  assertEquals(getConflictingTestId([{ ...held, slot: 'ring-test' }], [dated], now), null);
  assertEquals(getConflictingTestId([{ ...held, ownerId: 'checkpoint' }], [dated], now), null);
});

Deno.test('a checkpoint cannot be mistaken for a test, even if it carries the test slot', () => {
  const owned = { ...held, ownerId: 'checkpoint' };
  assertEquals(findPendingTest([owned]), null);
  assertEquals(findPendingTest([{ ...held, weekly: { hour: 7, minute: 0, days: [1] } }]), null);
  assertEquals(findPendingTest([{ ...held, firesAtMs: undefined }]), null);
  assertEquals(isOtherAlarmRinging([{ ...owned, isRinging: true }]), true);
  assertEquals(readAlarmTest(test, [], [owned], now), { kind: 'cancelled' });
});

Deno.test('a resumed test yields to a checkpoint that arrived after the countdown started', () => {
  const conflict = { ...alarm, firesAtMs: DUE + 5 * minute };
  assertEquals(readAlarmTest(test, [], [held, conflict], now), { kind: 'other-soon' });
  assertEquals(readAlarmTest(test, [], [held, { ...alarm, isRinging: true }], now), { kind: 'other-ringing' });
  assertEquals(readAlarmTest(test, [], [conflict], now), { kind: 'other-soon' });
  assertEquals(readAlarmTest(test, [event('stopped')], [conflict], DUE + 5000), {
    kind: 'ended', endedAtMs: DUE + 4000,
  });
});

Deno.test('the 16-minute boundary stays fixed as the test rings, but a stale alert yields to an imminent checkpoint', () => {
  const next = { ...alarm, firesAtMs: DUE + 16 * minute };
  const active = { ...held, isRinging: true };
  assertEquals(readAlarmTest(test, [], [active, next], DUE + 2000), { kind: 'ringing' });
  assertEquals(readAlarmTest(test, [], [active, next], next.firesAtMs - 3000), { kind: 'other-soon' });
});
