import {
  advanceRecurringOccurrence,
  createAlarmOccurrenceKey,
  createNextOccurrenceDate,
  createOneTimeOccurrenceDate,
  enumerateElapsedOccurrences,
  rezoneOneTimeOccurrence,
  shiftWeekdayAndTime,
} from './alarm-schedule';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('daily recurrence advances without requiring application lifecycle work', () => {
  const next = createNextOccurrenceDate(8, 30, 'daily', new Date('2026-07-13T09:00:00.000Z'), 'UTC');
  assertEquals(next.toISOString(), '2026-07-14T08:30:00.000Z');
});

Deno.test('weekday recurrence rolls Friday forward to Monday', () => {
  const next = createNextOccurrenceDate(8, 0, 'weekdays', new Date('2026-07-17T09:00:00.000Z'), 'UTC');
  assertEquals(next.toISOString(), '2026-07-20T08:00:00.000Z');
});

Deno.test('wall-clock time survives the spring DST transition', () => {
  const next = createNextOccurrenceDate(
    8,
    0,
    'daily',
    new Date('2026-03-07T14:00:00.000Z'),
    'America/New_York'
  );
  assertEquals(next.toISOString(), '2026-03-08T12:00:00.000Z');
});

Deno.test('wall-clock time survives the fall DST transition', () => {
  const next = createNextOccurrenceDate(
    8,
    0,
    'daily',
    new Date('2026-10-31T13:00:00.000Z'),
    'America/New_York'
  );
  assertEquals(next.toISOString(), '2026-11-01T13:00:00.000Z');
});

Deno.test('timezone changes preserve the requested local hour', () => {
  const newYork = createNextOccurrenceDate(8, 0, 'daily', new Date('2026-07-13T00:00:00.000Z'), 'America/New_York');
  const skopje = createNextOccurrenceDate(8, 0, 'daily', new Date('2026-07-13T00:00:00.000Z'), 'Europe/Skopje');
  assertEquals(newYork.toISOString(), '2026-07-13T12:00:00.000Z');
  assertEquals(skopje.toISOString(), '2026-07-13T06:00:00.000Z');
});

Deno.test('catch-up enumerates each elapsed occurrence and returns the next one', () => {
  const result = enumerateElapsedOccurrences({
    scheduledFor: '2026-07-10T08:00:00.000Z',
    hour: 8,
    minute: 0,
    repeatSchedule: 'daily',
    timezone: 'UTC',
    gracePeriodSeconds: 120,
    now: new Date('2026-07-13T07:00:00.000Z').getTime(),
  });

  assertEquals(result.occurrences, [
    '2026-07-10T08:00:00.000Z',
    '2026-07-11T08:00:00.000Z',
    '2026-07-12T08:00:00.000Z',
  ]);
  assertEquals(result.nextScheduledFor, '2026-07-13T08:00:00.000Z');
  assertEquals(result.hasMore, false);
});

Deno.test('occurrence keys do not depend on outcome', () => {
  const scheduledFor = advanceRecurringOccurrence(
    '2026-07-13T08:00:00.000Z',
    8,
    0,
    'daily',
    'UTC'
  ).toISOString();
  assertEquals(createAlarmOccurrenceKey('alarm-1', scheduledFor), 'alarm-1::2026-07-14T08:00:00.000Z');
});

Deno.test('urgency reminder shifts across midnight and weekday boundaries', () => {
  assertEquals(shiftWeekdayAndTime(6, 23, 50, 30), {
    weekday: 7,
    hour: 0,
    minute: 20,
  });
});

Deno.test('one-time checkpoint resolves a picked future date in its timezone', () => {
  const date = createOneTimeOccurrenceDate({ year: 2026, month: 12, day: 18 }, 15, 0, 'America/New_York');
  assertEquals(date.toISOString(), '2026-12-18T20:00:00.000Z');
});

Deno.test('one-time checkpoint picked across a DST change keeps its wall-clock time', () => {
  const date = createOneTimeOccurrenceDate({ year: 2027, month: 3, day: 15 }, 9, 0, 'America/New_York');
  assertEquals(date.toISOString(), '2027-03-15T13:00:00.000Z');
});

Deno.test('timezone change keeps a one-time checkpoint on its picked date', () => {
  const next = rezoneOneTimeOccurrence({
    scheduledFor: '2026-12-18T20:00:00.000Z',
    hour: 15,
    minute: 0,
    fromTimezone: 'America/New_York',
    toTimezone: 'Europe/Berlin',
    now: new Date('2026-12-01T12:00:00.000Z'),
  });
  assertEquals(next.toISOString(), '2026-12-18T14:00:00.000Z');
});

Deno.test('timezone change falls back to the next occurrence when the re-zoned date passed', () => {
  const next = rezoneOneTimeOccurrence({
    scheduledFor: '2026-12-01T13:00:00.000Z',
    hour: 8,
    minute: 0,
    fromTimezone: 'America/New_York',
    toTimezone: 'Europe/Berlin',
    now: new Date('2026-12-01T12:00:00.000Z'),
  });
  assertEquals(next.toISOString(), '2026-12-02T07:00:00.000Z');
});
