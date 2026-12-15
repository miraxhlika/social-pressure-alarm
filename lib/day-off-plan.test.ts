import type { Alarm } from '../types/alarm.ts';
import {
  getDayOff,
  getNextSkipDate,
  normalizeDayOffRecords,
  planPauseUntil,
  planSkipNextRun,
  rezoneRecurringRun,
} from './day-off-plan.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const emptyHistory = { successHistory: [], failureHistory: [] };

// 15 Dec 2026 is a Tuesday.
function daily(overrides: Partial<Alarm> = {}) {
  return {
    id: 'walk',
    hour: 7,
    minute: 0,
    repeatSchedule: 'daily',
    timezone: 'UTC',
    isActive: true,
    scheduledFor: '2026-12-16T07:00:00.000Z',
    ...overrides,
  } as Alarm;
}

const now = new Date('2026-12-15T12:00:00Z');

Deno.test('skipping the next run resumes with the one after it', () => {
  const plan = planSkipNextRun(daily(), now);

  assertEquals(plan?.resumesAt.toISOString(), '2026-12-17T07:00:00.000Z');
  const dayOff = getDayOff(daily({ scheduledFor: plan?.resumesAt.toISOString() }), emptyHistory, now);
  assertEquals(dayOff?.skippedRun.toISOString(), '2026-12-16T07:00:00.000Z');
  assertEquals(dayOff?.skippedCount, 1);
});

Deno.test('skipping a Friday on a weekday checkpoint resumes on Monday', () => {
  const plan = planSkipNextRun(
    daily({ repeatSchedule: 'weekdays', scheduledFor: '2026-12-18T07:00:00.000Z' }),
    now
  );
  assertEquals(plan?.resumesAt.toISOString(), '2026-12-21T07:00:00.000Z');
});

Deno.test('a run that is already open cannot be skipped', () => {
  assertEquals(planSkipNextRun(daily(), new Date('2026-12-16T07:01:00Z')), null);
  assertEquals(planPauseUntil(daily(), new Date(2026, 11, 20), new Date('2026-12-16T07:01:00Z')), null);
});

Deno.test('one-time and paused checkpoints have no days off', () => {
  assertEquals(planSkipNextRun(daily({ repeatSchedule: 'once' }), now), null);
  assertEquals(planSkipNextRun(daily({ isActive: false }), now), null);
});

Deno.test('pausing until a day resumes with the first run on or after it', () => {
  const plan = planPauseUntil(daily(), new Date(2026, 11, 20), now);

  assertEquals(plan?.resumesAt.toISOString(), '2026-12-20T07:00:00.000Z');
  assertEquals(plan?.skippedCount, 4);
  assertEquals(planPauseUntil(daily(), new Date(2026, 11, 16), now), null);
});

Deno.test('a normal schedule is not a day off', () => {
  assertEquals(getDayOff(daily(), emptyHistory, now), null);
});

Deno.test('a run checked in early is not a day off, but a skip after it is', () => {
  const early = new Date('2026-12-16T06:50:00Z');
  const history = {
    successHistory: [
      {
        alarmId: 'walk',
        label: 'Walk',
        scheduledFor: '2026-12-16T07:00:00.000Z',
        confirmedAt: early.toISOString(),
        timeToScanSeconds: 0,
        gracePeriodSeconds: 600,
      },
    ],
    failureHistory: [],
  };

  assertEquals(getDayOff(daily({ scheduledFor: '2026-12-17T07:00:00.000Z' }), history, early), null);
  assertEquals(
    getDayOff(daily({ scheduledFor: '2026-12-18T07:00:00.000Z' }), history, early)?.skippedRun.toISOString(),
    '2026-12-17T07:00:00.000Z'
  );
});

Deno.test('a skip is available again after a week', () => {
  const record = { skippedRun: '2026-12-16T07:00:00.000Z', usedAt: now.toISOString() };

  assertEquals(getNextSkipDate(undefined, now), null);
  assertEquals(getNextSkipDate(record, now)?.toISOString(), '2026-12-22T12:00:00.000Z');
  assertEquals(getNextSkipDate(record, new Date('2026-12-22T12:00:00Z')), null);
});

Deno.test('unusable saved skips are dropped', () => {
  assertEquals(normalizeDayOffRecords({ a: { skippedRun: 'x', usedAt: 'not a date' }, b: null }), {});
  assertEquals(normalizeDayOffRecords(null), {});
});

Deno.test('a pause keeps its date when the timezone changes', () => {
  const paused = daily({ scheduledFor: '2026-12-25T07:00:00.000Z' });

  assertEquals(rezoneRecurringRun(paused, 'Asia/Tokyo', now).toISOString(), '2026-12-24T22:00:00.000Z');
  // Without a pause, the next 07:00 in the new place.
  assertEquals(rezoneRecurringRun(daily(), 'Asia/Tokyo', now).toISOString(), '2026-12-15T22:00:00.000Z');
});
