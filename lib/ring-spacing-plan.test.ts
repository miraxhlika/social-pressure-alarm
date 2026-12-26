import { strict as assert } from 'node:assert';
import { getRepeatRingOffsets } from './attention-plan.ts';
import { areStartsTooClose, findCrowdingAlarm } from './ring-spacing-plan.ts';

const timezone = 'Europe/Berlin';
const now = new Date('2026-12-25T12:00:00Z'); // a Friday
const daily = (hour: number, minute: number) => ({ hour, minute, repeatSchedule: 'daily' as const, timezone });
const on = (hour: number, minute: number, ...repeatDays: (0 | 1 | 2 | 3 | 4 | 5 | 6)[]) => ({
  hour,
  minute,
  repeatSchedule: 'custom' as const,
  repeatDays,
  timezone,
});
const once = (scheduledFor: string, hour: number, minute: number) => ({
  hour,
  minute,
  repeatSchedule: 'once' as const,
  scheduledFor,
  timezone,
});

Deno.test('even a long window gets at most one backup with a minute left to check in', () => {
  assert.deepEqual(getRepeatRingOffsets(300), []);
  assert.deepEqual(getRepeatRingOffsets(16 * 60), []);
  assert.deepEqual(getRepeatRingOffsets(17 * 60), [960]);
  assert.deepEqual(getRepeatRingOffsets(3 * 3600), [960]);
});

Deno.test('alarms need 16 minutes between them', () => {
  assert.ok(areStartsTooClose(daily(7, 0), daily(7, 0), now));
  assert.ok(areStartsTooClose(daily(7, 0), daily(7, 15), now));
  assert.ok(areStartsTooClose(daily(7, 15), daily(7, 0), now));
  assert.ok(!areStartsTooClose(daily(7, 0), daily(7, 16), now));
});

Deno.test('only days they share count, also across midnight and the end of the week', () => {
  assert.ok(!areStartsTooClose(on(7, 0, 1, 3), on(7, 0, 2, 4), now));
  assert.ok(areStartsTooClose(on(7, 0, 1, 3), on(7, 5, 3), now));
  assert.ok(areStartsTooClose(on(23, 55, 1), on(0, 5, 2), now));
  assert.ok(!areStartsTooClose(on(23, 55, 1), on(0, 5, 1), now));
  assert.ok(areStartsTooClose(on(23, 55, 6), on(0, 5, 0), now));
});

Deno.test('a one-time alarm counts on its own date', () => {
  // Monday 28 December, 07:05 in Berlin.
  const single = once('2026-12-28T06:05:00Z', 7, 5);
  assert.ok(areStartsTooClose(single, on(7, 0, 1), now));
  assert.ok(!areStartsTooClose(single, on(7, 0, 2), now));
  assert.ok(!areStartsTooClose(single, once('2027-01-04T06:05:00Z', 7, 5), now));
  assert.ok(areStartsTooClose(single, once('2026-12-28T06:10:00Z', 7, 10), now));
});

Deno.test('names the alarm in the way, never itself', () => {
  const wake = { id: 'wake', ...daily(7, 0) };
  const gym = { id: 'gym', ...daily(18, 0) };
  assert.equal(findCrowdingAlarm({ id: 'pills', ...daily(7, 10) }, [gym, wake], now)?.id, 'wake');
  assert.equal(findCrowdingAlarm(wake, [gym, wake], now), null);
  assert.equal(findCrowdingAlarm(daily(12, 0), [gym, wake], now), null);
});
