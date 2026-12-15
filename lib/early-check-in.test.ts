import { canCheckInEarly, getEarlyCheckInLead } from './early-check-in.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (actual !== expected) {
    throw new Error(`Expected ${String(expected)}, received ${String(actual)}`);
  }
}

const alarm = { isActive: true, scheduledFor: '2026-12-16T07:00:00.000Z' };
const at = (time: string) => new Date(`2026-12-16T${time}Z`).getTime();

Deno.test('a run can be checked in from 15 minutes before it opens', () => {
  assertEquals(canCheckInEarly(alarm, at('06:44:59')), false);
  assertEquals(canCheckInEarly(alarm, at('06:45:00')), true);
  assertEquals(getEarlyCheckInLead(alarm, at('06:50:00')), 10 * 60_000);
});

Deno.test('an open run is live, not early', () => {
  assertEquals(canCheckInEarly(alarm, at('07:00:00')), false);
  assertEquals(canCheckInEarly(alarm, at('07:05:00')), false);
});

Deno.test('a paused or unscheduled checkpoint cannot be checked in early', () => {
  assertEquals(canCheckInEarly({ ...alarm, isActive: false }, at('06:50:00')), false);
  assertEquals(canCheckInEarly({ isActive: true, scheduledFor: undefined }, at('06:50:00')), false);
});
