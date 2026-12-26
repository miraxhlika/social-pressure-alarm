import { CROWDED_REASON } from './alarm-engine-plan';
import {
  EMPTY_RING_RECORD,
  MAX_RINGS,
  type Ring,
  type RingExpectation,
  type RingRecord,
  describeRefusal,
  normalizeRingRecord,
  planRings,
  refuseRing,
  settleRings,
  stopExpecting,
  summarizeRings,
} from './ring-record-plan';
import type { RingEvent } from './ring-test-plan';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const BERLIN = 'Europe/Berlin';
const at = (iso: string) => new Date(iso).getTime();

function expectation(overrides: Partial<RingExpectation> = {}): RingExpectation {
  return { alarmId: 'wake', label: 'Wake up', gracePeriodSeconds: 600, timezone: BERLIN, datedMs: [], ...overrides };
}

const daily = expectation({ weekly: { hour: 7, minute: 0, days: [0, 1, 2, 3, 4, 5, 6] } });

function event(iso: string, kind: RingEvent['kind'] = 'stopped', ownerId = 'wake'): RingEvent {
  return { kind, alarmId: `${ownerId}-ring`, atMs: at(iso), ownerId };
}

function plan(record: RingRecord, next: RingExpectation, iso: string, events: RingEvent[] = [], timezone = BERLIN) {
  return planRings(record, next, { events, now: at(iso), timezone });
}

function settle(record: RingRecord, iso: string, events: RingEvent[] = [], timezone = BERLIN) {
  return settleRings(record, { events, now: at(iso), timezone });
}

function outcomes(record: RingRecord) {
  return record.rings.map((ring) => [new Date(ring.dueAtMs).toISOString(), ring.outcome, ring.secondsAfterDue ?? null]);
}

Deno.test('a Stop after the due time confirms the ring', () => {
  const planned = plan(EMPTY_RING_RECORD, expectation({ datedMs: [at('2026-12-26T06:00:00Z')] }), '2026-12-25T20:00:00Z');
  const settled = settle(planned, '2026-12-26T06:01:00Z', [event('2026-12-26T06:00:15Z')]);
  assertEquals(outcomes(settled), [['2026-12-26T06:00:00.000Z', 'confirmed', 15]]);
});

Deno.test('opening the app or silencing the ring from it confirms it too', () => {
  for (const kind of ['opened', 'silenced'] as const) {
    const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
    assertEquals(outcomes(settle(planned, '2026-12-26T06:01:00Z', [event('2026-12-26T06:00:20Z', kind)])), [
      ['2026-12-26T06:00:00.000Z', 'confirmed', 20],
    ]);
  }
});

Deno.test('other events and other checkpoints prove nothing', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
  const events = [
    event('2026-12-26T06:00:15Z', 'cancelled'),
    event('2026-12-26T06:00:15Z', 'failed'),
    event('2026-12-26T06:00:15Z', 'stopped', 'gym'),
    event('2026-12-26T05:59:59Z'),
    { kind: 'stopped', alarmId: 'test', atMs: at('2026-12-26T06:00:15Z') } as RingEvent,
  ];
  assertEquals(outcomes(settle(planned, '2026-12-26T06:20:00Z', events)), [['2026-12-26T06:00:00.000Z', 'unconfirmed', null]]);
});

Deno.test('a ring waits for the end of its window before it is unconfirmed', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
  const during = settle(planned, '2026-12-26T06:09:59Z');
  assertEquals(outcomes(during), [['2026-12-26T06:00:00.000Z', 'waiting', null]]);
  assertEquals(outcomes(settle(during, '2026-12-26T06:10:00Z')), [['2026-12-26T06:00:00.000Z', 'unconfirmed', null]]);
});

Deno.test('nothing is due before its time', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
  assertEquals(settle(planned, '2026-12-26T05:59:59Z').rings, []);
});

Deno.test('a Stop just before the next repeat still belongs to the first ring', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
  const settled = settle(planned, '2026-12-26T06:03:00Z', [event('2026-12-26T06:01:59Z'), event('2026-12-26T06:02:10Z')]);
  assertEquals(outcomes(settled), [['2026-12-26T06:00:00.000Z', 'confirmed', 119]]);
});

Deno.test('settling twice changes nothing', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-24T20:00:00Z');
  const events = [event('2026-12-25T06:00:15Z')];
  const once = settle(planned, '2026-12-26T12:00:00Z', events);
  assertEquals(settle(once, '2026-12-26T12:00:00Z', events), once);
  assertEquals(once.rings.length, 2);
});

Deno.test('several days without opening the app are all accounted for', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-20T20:00:00Z');
  const events = [event('2026-12-21T06:00:05Z'), event('2026-12-23T06:04:00Z')];
  assertEquals(outcomes(settle(planned, '2026-12-24T12:00:00Z', events)), [
    ['2026-12-21T06:00:00.000Z', 'confirmed', 5],
    ['2026-12-22T06:00:00.000Z', 'unconfirmed', null],
    ['2026-12-23T06:00:00.000Z', 'confirmed', 240],
    ['2026-12-24T06:00:00.000Z', 'unconfirmed', null],
  ]);
});

Deno.test('only the chosen weekdays are due', () => {
  const mondayAndFriday = expectation({ weekly: { hour: 7, minute: 0, days: [1, 5] } });
  const planned = plan(EMPTY_RING_RECORD, mondayAndFriday, '2026-12-20T20:00:00Z');
  assertEquals(
    settle(planned, '2026-12-27T12:00:00Z').rings.map((ring) => new Date(ring.dueAtMs).toISOString()),
    ['2026-12-21T06:00:00.000Z', '2026-12-25T06:00:00.000Z']
  );
});

Deno.test('the clock time holds when summer time starts and ends', () => {
  const spring = settle(plan(EMPTY_RING_RECORD, daily, '2026-03-27T20:00:00Z'), '2026-03-30T12:00:00Z');
  assertEquals(
    spring.rings.map((ring) => new Date(ring.dueAtMs).toISOString()),
    ['2026-03-28T06:00:00.000Z', '2026-03-29T05:00:00.000Z', '2026-03-30T05:00:00.000Z']
  );
  const autumn = settle(plan(EMPTY_RING_RECORD, daily, '2026-10-23T20:00:00Z'), '2026-10-26T12:00:00Z');
  assertEquals(
    autumn.rings.map((ring) => new Date(ring.dueAtMs).toISOString()),
    ['2026-10-24T05:00:00.000Z', '2026-10-25T06:00:00.000Z', '2026-10-26T06:00:00.000Z']
  );
});

Deno.test('rings removed before they were due never count', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
  // Checked in early: only the later days are left.
  const early = plan(planned, expectation({ datedMs: [at('2026-12-27T06:00:00Z')] }), '2026-12-26T05:50:00Z');
  assertEquals(settle(early, '2026-12-26T20:00:00Z').rings, []);
  const paused = stopExpecting(planned, ['wake'], { events: [], now: at('2026-12-26T05:50:00Z'), timezone: BERLIN });
  assertEquals(settle(paused, '2026-12-30T20:00:00Z').rings, []);
});

Deno.test('a plan replaced mid-window keeps the ring that came due', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
  const later = expectation({ label: 'Up', weekly: { hour: 8, minute: 0, days: [0, 1, 2, 3, 4, 5, 6] } });
  const replaced = plan(planned, later, '2026-12-26T06:02:00Z');
  assertEquals(outcomes(replaced), [['2026-12-26T06:00:00.000Z', 'waiting', null]]);
  assertEquals(outcomes(settle(replaced, '2026-12-26T06:05:00Z', [event('2026-12-26T06:03:00Z')])), [
    ['2026-12-26T06:00:00.000Z', 'confirmed', 180],
  ]);
  assertEquals(outcomes(settle(replaced, '2026-12-26T07:30:00Z')), [
    ['2026-12-26T06:00:00.000Z', 'unconfirmed', null],
    ['2026-12-26T07:00:00.000Z', 'unconfirmed', null],
  ]);
});

Deno.test('removing a checkpoint mid-window keeps the ring that came due', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
  const removed = stopExpecting(planned, ['wake'], {
    events: [event('2026-12-26T06:00:15Z')],
    now: at('2026-12-26T06:02:00Z'),
    timezone: BERLIN,
  });
  assertEquals(outcomes(settle(removed, '2026-12-30T12:00:00Z')), [['2026-12-26T06:00:00.000Z', 'confirmed', 15]]);
});

Deno.test('a confirmed ring stays confirmed after the log is cleared', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
  const confirmed = settle(planned, '2026-12-26T06:01:00Z', [event('2026-12-26T06:00:15Z')]);
  const replanned = plan(confirmed, daily, '2026-12-26T06:01:30Z');
  assertEquals(outcomes(settle(replanned, '2026-12-26T20:00:00Z')), [['2026-12-26T06:00:00.000Z', 'confirmed', 15]]);
});

Deno.test('a Stop after the window still proves the ring, but not a ring from long before', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
  const unconfirmed = settle(planned, '2026-12-26T06:11:00Z');
  assertEquals(outcomes(settle(unconfirmed, '2026-12-26T06:20:00Z', [event('2026-12-26T06:15:00Z')])), [
    ['2026-12-26T06:00:00.000Z', 'confirmed', 900],
  ]);
  assertEquals(outcomes(settle(unconfirmed, '2026-12-26T20:00:00Z', [event('2026-12-26T19:00:00Z')])), [
    ['2026-12-26T06:00:00.000Z', 'unconfirmed', null],
  ]);
});

Deno.test('a Stop belongs to the last ring that was due before it', () => {
  const twice = expectation({ datedMs: [at('2026-12-26T06:00:00Z'), at('2026-12-26T06:15:00Z')] });
  const planned = plan(EMPTY_RING_RECORD, twice, '2026-12-25T20:00:00Z');
  assertEquals(outcomes(settle(planned, '2026-12-26T07:00:00Z', [event('2026-12-26T06:15:05Z')])), [
    ['2026-12-26T06:00:00.000Z', 'unconfirmed', null],
    ['2026-12-26T06:15:00.000Z', 'confirmed', 5],
  ]);
});

Deno.test('a weekly ring and a dated one at the same moment are one ring', () => {
  const both = { ...daily, datedMs: [at('2026-12-26T06:00:00Z')] };
  assertEquals(settle(plan(EMPTY_RING_RECORD, both, '2026-12-25T20:00:00Z'), '2026-12-26T12:00:00Z').rings.length, 1);
});

Deno.test('a refused ring shows once its time has come, whichever call came first', () => {
  const refusal = { alarmId: 'wake', label: 'Wake up', dueAtMs: at('2026-12-26T06:00:00Z'), reason: 'maximumLimitReached' };
  const context = { events: [], now: at('2026-12-25T20:00:00Z'), timezone: BERLIN };
  const refusedFirst = plan(refuseRing(EMPTY_RING_RECORD, refusal, context), expectation(), '2026-12-25T20:00:01Z');
  const plannedFirst = refuseRing(plan(EMPTY_RING_RECORD, expectation(), '2026-12-25T20:00:00Z'), refusal, context);

  for (const record of [refusedFirst, plannedFirst]) {
    assertEquals(settle(record, '2026-12-26T05:00:00Z').rings, []);
    const [ring] = settle(record, '2026-12-26T06:00:00Z').rings;
    assertEquals([ring.outcome, ring.reason], ['refused', 'maximumLimitReached']);
  }
});

Deno.test('a refusal is forgotten when a retry works, or the checkpoint changes', () => {
  const dueAtMs = at('2026-12-26T06:00:00Z');
  const refused = refuseRing(
    EMPTY_RING_RECORD,
    { alarmId: 'wake', label: 'Wake up', dueAtMs, reason: 'busy' },
    { events: [], now: at('2026-12-25T20:00:00Z'), timezone: BERLIN }
  );
  const retried = plan(refused, expectation({ datedMs: [dueAtMs] }), '2026-12-25T20:00:01Z');
  assertEquals(outcomes(settle(retried, '2026-12-26T06:01:00Z', [event('2026-12-26T06:00:10Z')])), [
    ['2026-12-26T06:00:00.000Z', 'confirmed', 10],
  ]);
  const retriedWeekly = plan(refused, daily, '2026-12-25T20:00:01Z');
  assertEquals(settle(retriedWeekly, '2026-12-26T06:20:00Z').rings[0].outcome, 'unconfirmed');
  const edited = plan(refused, expectation({ datedMs: [at('2026-12-26T09:00:00Z')] }), '2026-12-25T21:00:00Z');
  assertEquals(settle(edited, '2026-12-26T08:00:00Z').rings, []);
  const removed = stopExpecting(refused, ['wake'], { events: [], now: at('2026-12-25T21:00:00Z'), timezone: BERLIN });
  assertEquals(settle(removed, '2026-12-26T08:00:00Z').rings, []);
  // Without its next ring the whole checkpoint becomes a reminder, so the other rings are removed at once.
  const fellBack = stopExpecting(refused, ['wake'], { events: [], now: at('2026-12-25T20:00:02Z'), timezone: BERLIN });
  assertEquals(settle(fellBack, '2026-12-26T08:00:00Z').rings.map((ring) => ring.outcome), ['refused']);
});

Deno.test('after a flight only proven weekly rings count, at either clock', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z');
  // Rang at 07:00 in New York, which is 12:00 UTC.
  assertEquals(outcomes(settle(planned, '2026-12-26T14:00:00Z', [event('2026-12-26T12:00:08Z')], 'America/New_York')), [
    ['2026-12-26T12:00:00.000Z', 'confirmed', 8],
  ]);
  assertEquals(outcomes(settle(planned, '2026-12-26T14:00:00Z', [event('2026-12-26T06:00:08Z')], 'America/New_York')), [
    ['2026-12-26T06:00:00.000Z', 'confirmed', 8],
  ]);
  assertEquals(settle(planned, '2026-12-26T14:00:00Z', [], 'America/New_York').rings, []);
  // One hour apart, one tap is still one ring.
  assertEquals(outcomes(settle(planned, '2026-12-26T14:00:00Z', [event('2026-12-26T07:00:08Z')], 'Europe/London')), [
    ['2026-12-26T07:00:00.000Z', 'confirmed', 8],
  ]);
});

Deno.test('dated rings are one moment, so a flight changes nothing', () => {
  const planned = plan(EMPTY_RING_RECORD, expectation({ datedMs: [at('2026-12-26T06:00:00Z')] }), '2026-12-25T20:00:00Z');
  assertEquals(settle(planned, '2026-12-26T14:00:00Z', [], 'America/New_York').rings[0].outcome, 'unconfirmed');
});

Deno.test('old rings go, and the newest are kept', () => {
  const now = at('2026-12-26T12:00:00Z');
  const ring = (dueAtMs: number): Ring => ({
    alarmId: 'wake', label: 'Wake up', dueAtMs, endsAtMs: dueAtMs + 600_000, outcome: 'confirmed', secondsAfterDue: 5,
  });
  const old = settleRings({ ...EMPTY_RING_RECORD, rings: [ring(now - 91 * DAY), ring(now - 89 * DAY)] }, { events: [], now, timezone: BERLIN });
  assertEquals(old.rings.map((entry) => entry.dueAtMs), [now - 89 * DAY]);
  const many = Array.from({ length: MAX_RINGS + 20 }, (_, index) => ring(now - (MAX_RINGS + 20 - index) * MINUTE));
  const capped = settleRings({ ...EMPTY_RING_RECORD, rings: many }, { events: [], now, timezone: BERLIN });
  assertEquals([capped.rings.length, capped.rings.at(-1)?.dueAtMs], [MAX_RINGS, now - MINUTE]);
  assertEquals(summarizeRings(capped.rings, now).isCapped, true);
});

Deno.test('a long absence does not run away', () => {
  const planned = plan(EMPTY_RING_RECORD, daily, '2024-01-01T20:00:00Z');
  assertEquals(settle(planned, '2026-12-26T12:00:00Z').rings.length, 90);
});

Deno.test('the summary covers 30 days, leaves out open windows and lists what went wrong, newest first', () => {
  const now = at('2026-12-26T12:00:00Z');
  const ring = (daysAgo: number, overrides: Partial<Ring>): Ring => ({
    alarmId: 'wake', label: 'Wake up', dueAtMs: now - daysAgo * DAY, endsAtMs: 0, outcome: 'confirmed', secondsAfterDue: 5, ...overrides,
  });
  const summary = summarizeRings(
    [
      ring(40, { outcome: 'unconfirmed' }),
      ring(5, {}),
      ring(4, { outcome: 'refused', reason: 'x' }),
      ring(3, { secondsAfterDue: 400 }),
      ring(2, { outcome: 'unconfirmed' }),
      ring(0, { outcome: 'waiting' }),
    ],
    now
  );
  assertEquals([summary.rangCount, summary.rings.length, summary.isCapped], [2, 4, false]);
  assertEquals(summary.toExplain.map((entry) => entry.dueAtMs), [now - 2 * DAY, now - 3 * DAY, now - 4 * DAY]);
});

Deno.test('saved data that is damaged is dropped, not trusted', () => {
  assertEquals(normalizeRingRecord(null), EMPTY_RING_RECORD);
  assertEquals(normalizeRingRecord({ plans: 'x', refusals: [null], rings: [{ alarmId: 'a' }] }), EMPTY_RING_RECORD);
  const saved = settle(plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z'), '2026-12-26T06:20:00Z');
  assertEquals(normalizeRingRecord(JSON.parse(JSON.stringify(saved))), saved);
});

Deno.test('removing one checkpoint leaves the others planned', () => {
  const gym = expectation({ alarmId: 'gym', datedMs: [at('2026-12-26T17:00:00Z')] });
  const both = plan(plan(EMPTY_RING_RECORD, daily, '2026-12-25T20:00:00Z'), gym, '2026-12-25T20:00:00Z');
  assertEquals(stopExpecting(both, ['wake'], { events: [], now: at('2026-12-25T21:00:00Z'), timezone: BERLIN }).plans.map((entry) => entry.alarmId), ['gym']);
});

Deno.test('a refusal is explained in plain words', () => {
  assertEquals(describeRefusal('iOS can\'t hold more alarms for this app.'), 'iOS is already holding as many alarms as it allows');
  assertEquals(describeRefusal(CROWDED_REASON), 'Another alarm is less than 16 minutes away');
  assertEquals(describeRefusal('something else'), 'iOS didn’t set it');
});
