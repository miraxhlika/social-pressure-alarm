import { getDayScaleMinutes } from './day-scale-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

// Local times, because the line shows local hours.
const now = new Date(2026, 11, 13, 15, 0);
const runAt = (...parts: [number, number, number, number, number]) => ({
  scheduledFor: new Date(...parts).toISOString(),
  hour: parts[3],
  minute: parts[4],
});

Deno.test('runs today and within the next 24 hours are on the line', () => {
  assertEquals(getDayScaleMinutes(runAt(2026, 11, 13, 19, 30), now), 19 * 60 + 30);
  assertEquals(getDayScaleMinutes(runAt(2026, 11, 13, 7, 0), now), 7 * 60);
  assertEquals(getDayScaleMinutes(runAt(2026, 11, 14, 7, 0), now), 7 * 60);
});

Deno.test('a run further off is not drawn as one today', () => {
  // Due in 6 days and 23 hours: this used to sit right at NOW.
  assertEquals(getDayScaleMinutes(runAt(2026, 11, 20, 14, 0), now), null);
  assertEquals(getDayScaleMinutes(runAt(2026, 11, 14, 15, 0), now), null);
  assertEquals(getDayScaleMinutes(runAt(2026, 11, 14, 18, 0), now), null);
});

Deno.test('a run from an earlier day is only drawn while it is still live', () => {
  const justAfterMidnight = new Date(2026, 11, 14, 0, 5);
  const run = runAt(2026, 11, 13, 23, 55);

  assertEquals(getDayScaleMinutes(run, justAfterMidnight), null);
  assertEquals(getDayScaleMinutes(run, justAfterMidnight, true), 23 * 60 + 55);
});

Deno.test('a checkpoint without a date falls back to its time', () => {
  assertEquals(getDayScaleMinutes({ hour: 8, minute: 15 }, now), 8 * 60 + 15);
  assertEquals(getDayScaleMinutes(null, now), null);
});
