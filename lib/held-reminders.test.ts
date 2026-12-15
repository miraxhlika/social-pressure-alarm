import { HELD_RUN_COUNT, getHeldDays, getHeldRuns } from './held-reminders.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

// 15 Dec 2026 is a Tuesday.
const base = { hour: 7, minute: 0, repeat: 'daily' as const, timezone: 'UTC' };

Deno.test('a normal schedule holds nothing', () => {
  assertEquals(
    getHeldDays({ ...base, now: new Date('2026-12-15T06:00:00Z'), scheduledFor: new Date('2026-12-15T07:00:00Z') }),
    []
  );
});

Deno.test('clearing early holds only that weekday', () => {
  const input = { ...base, now: new Date('2026-12-15T06:50:00Z'), scheduledFor: new Date('2026-12-16T07:00:00Z') };
  const held = getHeldDays(input);

  assertEquals(held, [2]);
  const runs = getHeldRuns(input, held);
  assertEquals(runs.length, HELD_RUN_COUNT);
  assertEquals(runs[0].toISOString(), '2026-12-22T07:00:00.000Z');
  assertEquals(runs[1].toISOString(), '2026-12-29T07:00:00.000Z');
});

Deno.test('a long pause holds every day and resumes with the first run that counts', () => {
  const input = { ...base, now: new Date('2026-12-15T12:00:00Z'), scheduledFor: new Date('2027-01-04T07:00:00Z') };
  const held = getHeldDays(input);

  assertEquals(held, [0, 1, 2, 3, 4, 5, 6]);
  assertEquals(getHeldRuns(input, held)[0].toISOString(), '2027-01-04T07:00:00.000Z');
});

Deno.test('a last-call reminder is held once its run is cleared', () => {
  const input = { ...base, now: new Date('2026-12-15T07:02:00Z'), scheduledFor: new Date('2026-12-16T07:00:00Z') };
  const lastCall = (run: Date) => new Date(run.getTime() + 5 * 60_000);

  assertEquals(getHeldDays(input, lastCall), [2]);
  // The reminder at the start of the window has already fired, so it can stay as it is.
  assertEquals(getHeldDays(input), []);
  // Once the last call has passed there is nothing left to hold.
  assertEquals(getHeldDays({ ...input, now: new Date('2026-12-15T07:06:00Z') }, lastCall), []);
});

Deno.test('the evening-before reminder is held for a skipped run only', () => {
  const eveningBefore = (run: Date) => new Date(run.getTime() - 11 * 60 * 60_000);
  const scheduledFor = new Date('2026-12-17T07:00:00Z');

  assertEquals(getHeldDays({ ...base, now: new Date('2026-12-15T12:00:00Z'), scheduledFor }, eveningBefore), [3]);
  assertEquals(getHeldDays({ ...base, now: new Date('2026-12-15T21:00:00Z'), scheduledFor }, eveningBefore), []);
});

Deno.test('a retry between repeat days holds nothing', () => {
  assertEquals(
    getHeldDays({
      ...base,
      repeat: { days: [1, 4] },
      now: new Date('2026-12-14T08:00:00Z'),
      scheduledFor: new Date('2026-12-15T07:00:00Z'),
    }),
    []
  );
});

Deno.test('held runs follow the wall clock across a clock change', () => {
  // New York moves its clocks forward on 14 Mar 2027.
  const input = {
    ...base,
    timezone: 'America/New_York',
    now: new Date('2027-03-07T11:50:00Z'),
    scheduledFor: new Date('2027-03-08T12:00:00Z'),
  };
  const runs = getHeldRuns(input, getHeldDays(input));

  assertEquals(runs[0].toISOString(), '2027-03-14T11:00:00.000Z');
});
