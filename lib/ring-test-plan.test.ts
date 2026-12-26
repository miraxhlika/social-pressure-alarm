import {
  buildRingTests,
  describeRingStatus,
  formatRingTests,
  getPendingRingId,
  normalizeRingEvents,
  type RingEvent,
} from './ring-test-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const NOW = Date.UTC(2026, 11, 20, 7, 0, 0);
const SECOND = 1000;
const MINUTE = 60 * SECOND;

const firstSet: RingEvent = {
  kind: 'scheduled',
  alarmId: 'first',
  atMs: NOW,
  firesAtMs: NOW + 2 * MINUTE,
  detail: 'Locked',
};
const firstStopped: RingEvent = { kind: 'stopped', alarmId: 'first', atMs: NOW + 2 * MINUTE + 4 * SECOND };
const secondSet: RingEvent = {
  kind: 'scheduled',
  alarmId: 'second',
  originId: 'first',
  atMs: NOW + 2 * MINUTE + 4 * SECOND,
  firesAtMs: NOW + 3 * MINUTE + 4 * SECOND,
};
const secondStopped: RingEvent = { kind: 'stopped', alarmId: 'second', atMs: NOW + 3 * MINUTE + 10 * SECOND };

Deno.test('a full test shows how long after the due time each ring was stopped', () => {
  const [test] = buildRingTests([firstSet, firstStopped, secondSet, secondStopped], [], NOW + 10 * MINUTE);

  assertEquals(test.situation, 'Locked');
  assertEquals(test.first.status, { kind: 'stopped', secondsAfterDue: 4 });
  assertEquals(test.second?.status, { kind: 'stopped', secondsAfterDue: 6 });
  assertEquals(getPendingRingId(test), undefined);
});

Deno.test('a ring is set, then ringing, then unconfirmed when nobody stops it', () => {
  const read = (alarms: { id: string; isRinging: boolean }[], now: number) =>
    buildRingTests([firstSet], alarms, now)[0].first.status.kind;

  assertEquals(read([{ id: 'first', isRinging: false }], NOW), 'waiting');
  assertEquals(read([{ id: 'first', isRinging: true }], NOW + 2 * MINUTE), 'ringing');
  assertEquals(read([], NOW + 20 * MINUTE), 'unconfirmed');
});

Deno.test('a second ring that was never set is reported, with the reason when there is one', () => {
  const failed: RingEvent = { kind: 'failed', alarmId: 'first', atMs: firstStopped.atMs, detail: 'limit' };

  assertEquals(buildRingTests([firstSet, firstStopped], [], firstStopped.atMs + SECOND)[0].second, undefined);
  assertEquals(buildRingTests([firstSet, firstStopped], [], firstStopped.atMs + MINUTE)[0].second?.status.kind, 'not-set');
  assertEquals(buildRingTests([firstSet, firstStopped, failed], [], firstStopped.atMs)[0].second?.status, {
    kind: 'not-set',
    reason: 'limit',
  });
});

Deno.test('cancelling targets whichever ring is still to come', () => {
  const held = [{ id: 'second', isRinging: false }];
  const [waiting] = buildRingTests([firstSet, firstStopped, secondSet], held, NOW + 3 * MINUTE);
  assertEquals(getPendingRingId(waiting), 'second');

  const cancelled: RingEvent = { kind: 'cancelled', alarmId: 'first', atMs: NOW + MINUTE };
  const [ended] = buildRingTests([firstSet, cancelled], [], NOW + MINUTE);
  assertEquals(ended.first.status.kind, 'cancelled');
  assertEquals(getPendingRingId(ended), undefined);
});

Deno.test('tests are listed newest first and a repeat is not its own test', () => {
  const later: RingEvent = { ...firstSet, alarmId: 'later', detail: 'In Focus' };
  const tests = buildRingTests([firstSet, firstStopped, secondSet, later], [], NOW);
  assertEquals(tests.map((test) => test.id), ['later', 'first']);
});

Deno.test('broken log entries are dropped', () => {
  assertEquals(normalizeRingEvents(undefined), []);
  assertEquals(
    normalizeRingEvents([null, { kind: 'rang', alarmId: 'a', atMs: 1 }, { kind: 'stopped', alarmId: 'a' }, firstStopped]).length,
    1
  );
});

Deno.test('checkpoint rings never show as ring tests', () => {
  const owned = { ownerId: 'checkpoint', slot: 'weekly' };
  const events: RingEvent[] = [
    firstSet,
    { kind: 'opened', alarmId: 'ring', atMs: NOW, ...owned },
    { kind: 'silenced', alarmId: 'ring-2', atMs: NOW, ...owned },
    { kind: 'failed', alarmId: 'ring-3', atMs: NOW, detail: 'limit', ...owned },
  ];

  assertEquals(buildRingTests(events, [], NOW).map((test) => test.id), ['first']);
  // The ring record needs them, so reading the log keeps them.
  const read = normalizeRingEvents(events);
  assertEquals(read.map((event) => event.kind), ['scheduled', 'opened', 'silenced', 'failed']);
  assertEquals([read[1].ownerId, read[1].slot], ['checkpoint', 'weekly']);
});

Deno.test('a ring test ended in the app is not called stopped, and waits for no second ring', () => {
  for (const kind of ['silenced', 'opened'] as const) {
    const ended: RingEvent = { kind, alarmId: 'first', atMs: NOW + 2 * MINUTE + 5 * SECOND };
    const [test] = buildRingTests([firstSet, ended], [], NOW + 10 * MINUTE);

    assertEquals(describeRingStatus(test.first.status), 'Ended in the app 5 s after it was due');
    assertEquals(test.second, undefined);
    assertEquals(getPendingRingId(test), undefined);
  }
});

Deno.test('an early stop is never shown as late, and results can be shared as text', () => {
  assertEquals(describeRingStatus({ kind: 'stopped', secondsAfterDue: -3 }), 'Stopped 3 s early');
  assertEquals(
    formatRingTests(buildRingTests([firstSet, firstStopped], [], firstStopped.atMs), () => '07:02'),
    'Locked\nFirst ring: due 07:02, Stopped 4 s after it was due\nSecond ring: waits for Stop'
  );
});

Deno.test('the event names and keys match the native ring log', async () => {
  const source = await Deno.readTextFile('modules/checkpoint-alarm/ios/RingLog.swift');

  for (const kind of ['scheduled', 'stopped', 'opened', 'silenced', 'cancelled', 'failed']) {
    assertEquals(source.includes(`case ${kind}`), true);
  }
  for (const key of ['"kind"', '"alarmId"', '"atMs"', '"originId"', '"firesAtMs"', '"detail"', '"ownerId"', '"slot"']) {
    assertEquals(source.includes(key), true);
  }
});
