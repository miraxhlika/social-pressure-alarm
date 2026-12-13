import {
  advanceRecurringOccurrence,
  canonicalizeRepeatDays,
  createAlarmOccurrenceKey,
  createNextOccurrenceDate,
  createOneTimeOccurrenceDate,
  enumerateElapsedOccurrences,
  formatRepeatDays,
  getRepeatRule,
  getRepeatRuleKey,
  isOnRepeatDay,
  normalizeRepeat,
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
    repeat: 'daily',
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

// 2026-07-15 is a Wednesday.
Deno.test('custom days skip to the next chosen day', () => {
  const next = createNextOccurrenceDate(7, 0, { days: [1, 3, 5] }, new Date('2026-07-15T09:00:00.000Z'), 'UTC');
  assertEquals(next.toISOString(), '2026-07-17T07:00:00.000Z');
});

Deno.test('custom days fire later today when the chosen day is today', () => {
  const next = createNextOccurrenceDate(18, 0, { days: [3] }, new Date('2026-07-15T09:00:00.000Z'), 'UTC');
  assertEquals(next.toISOString(), '2026-07-15T18:00:00.000Z');
});

Deno.test('a single custom day wraps a full week', () => {
  const next = createNextOccurrenceDate(7, 0, { days: [3] }, new Date('2026-07-15T09:00:00.000Z'), 'UTC');
  assertEquals(next.toISOString(), '2026-07-22T07:00:00.000Z');
});

Deno.test('custom days use the wall-clock weekday of the checkpoint timezone', () => {
  // Sunday 23:30 in New York is already Monday in UTC.
  const next = createNextOccurrenceDate(
    23,
    30,
    { days: [0] },
    new Date('2026-07-15T12:00:00.000Z'),
    'America/New_York'
  );
  assertEquals(next.toISOString(), '2026-07-20T03:30:00.000Z');
});

Deno.test('catch-up enumerates only the chosen custom days', () => {
  const result = enumerateElapsedOccurrences({
    scheduledFor: '2026-07-13T08:00:00.000Z',
    hour: 8,
    minute: 0,
    repeat: { days: [1, 3, 5] },
    timezone: 'UTC',
    gracePeriodSeconds: 120,
    now: new Date('2026-07-19T12:00:00.000Z').getTime(),
  });

  assertEquals(result.occurrences, [
    '2026-07-13T08:00:00.000Z',
    '2026-07-15T08:00:00.000Z',
    '2026-07-17T08:00:00.000Z',
  ]);
  assertEquals(result.nextScheduledFor, '2026-07-20T08:00:00.000Z');
});

Deno.test('picked days collapse to the matching preset', () => {
  assertEquals(canonicalizeRepeatDays([0, 1, 2, 3, 4, 5, 6]), { repeatSchedule: 'daily' });
  assertEquals(canonicalizeRepeatDays([5, 4, 3, 2, 1]), { repeatSchedule: 'weekdays' });
  assertEquals(canonicalizeRepeatDays([5, 1, 3, 3, 9]), { repeatSchedule: 'custom', repeatDays: [1, 3, 5] });
});

Deno.test('stored schedules normalize safely', () => {
  assertEquals(normalizeRepeat('custom', [6, 0]), { repeatSchedule: 'custom', repeatDays: [0, 6] });
  assertEquals(normalizeRepeat('custom', []), { repeatSchedule: 'daily' });
  assertEquals(normalizeRepeat('custom', null), { repeatSchedule: 'daily' });
  assertEquals(normalizeRepeat('weekdays', [1]), { repeatSchedule: 'weekdays' });
  assertEquals(normalizeRepeat('fortnightly', undefined), { repeatSchedule: 'once' });
});

Deno.test('repeat rules and keys distinguish custom day sets', () => {
  assertEquals(getRepeatRule({ repeatSchedule: 'weekdays', repeatDays: [1] }), 'weekdays');
  assertEquals(getRepeatRule({ repeatSchedule: 'custom', repeatDays: [3, 1] }), { days: [1, 3] });
  assertEquals(getRepeatRule({ repeatSchedule: 'custom' }), 'daily');
  assertEquals(getRepeatRuleKey({ days: [1, 3, 5] }), 'days-135');
  assertEquals(getRepeatRuleKey('weekdays'), 'weekdays');
});

Deno.test('repeat day labels read naturally', () => {
  assertEquals(formatRepeatDays([1, 3, 5]), 'Mon, Wed, Fri');
  assertEquals(formatRepeatDays([4, 1, 2, 3]), 'Mon–Thu');
  assertEquals(formatRepeatDays([5, 6, 0]), 'Fri–Sun');
  assertEquals(formatRepeatDays([0, 6]), 'Weekends');
  assertEquals(formatRepeatDays([1, 2, 3, 4, 5]), 'Weekdays');
  assertEquals(formatRepeatDays([2, 4]), 'Tue, Thu');
});

Deno.test('a run moved to a day outside the repeat is not covered by its triggers', () => {
  const sundays = getRepeatRule({ repeatSchedule: 'custom', repeatDays: [0] });
  const sunday = new Date('2026-12-13T07:00:00.000Z');
  const monday = new Date('2026-12-14T07:00:00.000Z');
  const saturday = new Date('2026-12-19T07:00:00.000Z');

  assertEquals(isOnRepeatDay(sunday, sundays, 'UTC'), true);
  assertEquals(isOnRepeatDay(monday, sundays, 'UTC'), false);
  assertEquals(isOnRepeatDay(saturday, 'weekdays', 'UTC'), false);
  assertEquals(isOnRepeatDay(monday, 'daily', 'UTC'), true);
  assertEquals(isOnRepeatDay(monday, 'once', 'UTC'), true);
});

Deno.test('the repeat day is read in the checkpoint timezone', () => {
  const sundays = getRepeatRule({ repeatSchedule: 'custom', repeatDays: [0] });
  // Already Monday in UTC, still Sunday evening in New York.
  const sundayEvening = new Date('2026-12-14T01:00:00.000Z');

  assertEquals(isOnRepeatDay(sundayEvening, sundays, 'America/New_York'), true);
  assertEquals(isOnRepeatDay(sundayEvening, sundays, 'UTC'), false);
});

Deno.test('a retry on another day rolls back onto the repeat afterwards', () => {
  const sundays = getRepeatRule({ repeatSchedule: 'custom', repeatDays: [0] });
  const next = advanceRecurringOccurrence('2026-12-14T07:00:00.000Z', 7, 0, sundays, 'UTC');
  assertEquals(next.toISOString(), '2026-12-20T07:00:00.000Z');
});
