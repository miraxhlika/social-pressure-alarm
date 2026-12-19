import {
  getDayRuns,
  getDayScaleMinutes,
  getDialAngle,
  getDialMarks,
  isDayCleared,
  isDayScaleTickActive,
  isNightMinute,
  isWithinLitSpan,
} from './day-scale-plan.ts';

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

Deno.test('the highlighted ticks cross midnight in both directions without lighting midday', () => {
  const ticks = [0, 15, 720, 1425, 1440];
  assertEquals(ticks.filter(t => isDayScaleTickActive(t, 1435, 10, false, true)), [0, 1440]);
  assertEquals(ticks.filter(t => isDayScaleTickActive(t, 10, 1435, true, false)), [0, 1440]);
  assertEquals(ticks.filter(t => isDayScaleTickActive(t, 15, 720, false, false)), [15, 720]);
  assertEquals(ticks.filter(t => isDayScaleTickActive(t, 720, 15, true, false)), [15, 720]);
});

Deno.test('the dial has noon at the top and runs clockwise', () => {
  assertEquals([0, 360, 720, 1080].map(getDialAngle), [180, 270, 0, 90]);
});

Deno.test('night on the dial is 20:00 to 06:00', () => {
  assertEquals([0, 345, 360, 1200, 1215].map(isNightMinute), [true, true, false, false, true]);
});

Deno.test('today’s outcome keeps the mark when the same checkpoint is due again at that time', () => {
  const mark = (alarmId: string, minutesOfDay: number, status: string) => ({ alarmId, minutesOfDay, status });
  const missed = mark('a', 23, 'missed');
  const moved = mark('a', 40, 'upcoming');
  const other = mark('b', 23, 'upcoming');
  const live = mark('a', 23, 'ringing');

  assertEquals(getDialMarks([missed, mark('a', 23, 'upcoming'), moved, other, live]), [missed, moved, other, live]);
});

Deno.test('the track lights for a checkpoint up to half a day away', () => {
  assertEquals(isWithinLitSpan(22 * 60, 6 * 60 + 45), true);
  assertEquals(isWithinLitSpan(12 * 60, 11 * 60), false);
});

Deno.test('a day counts as cleared only when nothing is missed or left', () => {
  const iso = (hour: number, day = 13) => new Date(2026, 11, day, hour, 0).toISOString();
  const success = (alarmId: string, hour: number) =>
    ({ alarmId, scheduledFor: iso(hour), confirmedAt: iso(hour) }) as never;
  // Cleared this morning and already due again tomorrow.
  const daily = { id: 'a', isActive: true, scheduledFor: iso(7, 14) } as never;
  const cleared = getDayRuns({ alarms: [daily], successHistory: [success('b', 9), success('a', 7)], failureHistory: [] }, now);

  assertEquals(cleared, [
    { alarmId: 'a', minutesOfDay: 7 * 60, status: 'completed' },
    { alarmId: 'b', minutesOfDay: 9 * 60, status: 'completed' },
  ]);
  assertEquals(isDayCleared(cleared), true);
  assertEquals(isDayCleared(cleared.slice(0, 1)), false);

  const later = { id: 'c', isActive: true, scheduledFor: iso(20) } as never;
  const missed = { alarmId: 'c', scheduledFor: iso(8), failedAt: iso(8) } as never;
  const day = { alarms: [daily], successHistory: [success('a', 7), success('b', 9)], failureHistory: [] };
  assertEquals(isDayCleared(getDayRuns({ ...day, alarms: [daily, later] }, now)), false);
  assertEquals(isDayCleared(getDayRuns({ ...day, failureHistory: [missed] }, now)), false);
});
