import {
  REPEAT_PRESETS,
  type RepeatChoice,
  chooseDays,
  combineDateAndTime,
  createFirstRunTime,
  createInitialTime,
  describeChosenDays,
  formatScheduleDateLabel,
  getChosenDays,
  getDefaultScheduleDate,
  getOneTimeError,
  getRepeatPreset,
  normalizeRepeatScheduleParam,
  toggleRepeatDay,
} from './create-schedule-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

// Saturday, in the phone's own time.
const NOW = new Date(2026, 11, 26, 10, 20, 30);
const at = (hour: number, minute = 0, day = 26) => new Date(2026, 11, day, hour, minute);

Deno.test('a new checkpoint starts at the next full hour, also across midnight', () => {
  assertEquals(createInitialTime(NOW), at(11));
  assertEquals(createInitialTime(at(23, 5)), at(0, 0, 27));
});

Deno.test('the first run starts at the routine’s time today', () => {
  assertEquals(createFirstRunTime('wake_up', NOW), at(7));
  assertEquals(createFirstRunTime('workout', NOW), at(18));
  assertEquals(createFirstRunTime('custom', NOW), at(11));
});

Deno.test('without a date, a one-time run is today while that is still ahead', () => {
  assertEquals(getDefaultScheduleDate(at(10, 21), NOW), at(0));
  assertEquals(getDefaultScheduleDate(at(10, 20), NOW), at(0, 0, 27));
  assertEquals(getDefaultScheduleDate(at(7), NOW), at(0, 0, 27));
});

Deno.test('the date and the time come from two different days', () => {
  assertEquals(combineDateAndTime(at(0, 0, 30), new Date(2020, 0, 1, 6, 45, 12)), at(6, 45, 30));
});

Deno.test('dates read as today and tomorrow, and name the year only when it is another one', () => {
  assertEquals(formatScheduleDateLabel(at(23), NOW), 'Today');
  assertEquals(formatScheduleDateLabel(at(0, 0, 27), NOW), 'Tomorrow');
  assertEquals(formatScheduleDateLabel(at(0, 0, 30), NOW).includes('2026'), false);
  assertEquals(formatScheduleDateLabel(new Date(2027, 0, 4), NOW).includes('2027'), true);
});

Deno.test('only schedules a link may ask for are taken from it', () => {
  assertEquals(normalizeRepeatScheduleParam('once', 'daily'), 'once');
  assertEquals(normalizeRepeatScheduleParam('weekdays', 'daily'), 'weekdays');
  assertEquals(normalizeRepeatScheduleParam('custom', 'weekdays'), 'weekdays');
  assertEquals(normalizeRepeatScheduleParam(undefined, 'daily'), 'daily');
});

Deno.test('every saved schedule shows its days and is saved the same again', () => {
  const saved: RepeatChoice[] = [
    { repeatSchedule: 'once' },
    { repeatSchedule: 'daily' },
    { repeatSchedule: 'weekdays' },
    { repeatSchedule: 'custom', repeatDays: [0, 6] },
    { repeatSchedule: 'custom', repeatDays: [1, 3, 5] },
    { repeatSchedule: 'custom', repeatDays: [2] },
  ];

  assertEquals(saved.map(getChosenDays), [[], [0, 1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5], [0, 6], [1, 3, 5], [2]]);
  assertEquals(saved.map((choice) => chooseDays(getChosenDays(choice))), saved);
});

Deno.test('a day that completes every day or weekdays is saved as that', () => {
  assertEquals(toggleRepeatDay({ repeatSchedule: 'custom', repeatDays: [1, 2, 3, 4] }, 5), { repeatSchedule: 'weekdays' });
  assertEquals(toggleRepeatDay({ repeatSchedule: 'custom', repeatDays: [0, 1, 2, 3, 4, 5] }, 6), { repeatSchedule: 'daily' });
  assertEquals(toggleRepeatDay({ repeatSchedule: 'weekdays', repeatDays: [1, 3] }, 5), {
    repeatSchedule: 'custom',
    repeatDays: [1, 2, 3, 4],
  });
  assertEquals(toggleRepeatDay({ repeatSchedule: 'daily' }, 0), {
    repeatSchedule: 'custom',
    repeatDays: [1, 2, 3, 4, 5, 6],
  });
});

Deno.test('without any day it runs once, and a day makes it repeat again', () => {
  assertEquals(toggleRepeatDay({ repeatSchedule: 'custom', repeatDays: [2] }, 2), { repeatSchedule: 'once' });
  assertEquals(toggleRepeatDay({ repeatSchedule: 'once', repeatDays: [1, 3] }, 4), {
    repeatSchedule: 'custom',
    repeatDays: [4],
  });
});

Deno.test('a preset is marked however its days were picked', () => {
  assertEquals(getRepeatPreset({ repeatSchedule: 'once' }), 'once');
  assertEquals(getRepeatPreset({ repeatSchedule: 'daily' }), 'daily');
  assertEquals(getRepeatPreset({ repeatSchedule: 'custom', repeatDays: [6, 0] }), 'weekends');
  assertEquals(getRepeatPreset({ repeatSchedule: 'custom', repeatDays: [1, 6] }), undefined);
  for (const { days, id } of REPEAT_PRESETS) {
    assertEquals(getRepeatPreset(chooseDays(days)), id);
  }
});

Deno.test('only a one-time run can be in the past', () => {
  const past = { scheduleDate: at(0), time: at(10, 20) };
  assertEquals(typeof getOneTimeError({ repeatSchedule: 'once', ...past }, NOW.getTime()), 'string');
  assertEquals(getOneTimeError({ repeatSchedule: 'daily', ...past }, NOW.getTime()), undefined);
  assertEquals(
    getOneTimeError({ repeatSchedule: 'once', scheduleDate: at(0, 0, 27), time: at(10, 20) }, NOW.getTime()),
    undefined
  );
});

Deno.test('the row for the days answers in a word or two', () => {
  const describe = (choice: RepeatChoice, day = 26) => describeChosenDays({ ...choice, scheduleDate: at(0, 0, day) }, NOW);
  assertEquals(describe({ repeatSchedule: 'daily' }), 'Every day');
  assertEquals(describe({ repeatSchedule: 'weekdays' }), 'Weekdays');
  assertEquals(describe({ repeatSchedule: 'once' }), 'Once · today');
  assertEquals(describe({ repeatSchedule: 'once' }, 27), 'Once · tomorrow');
  assertEquals(describe({ repeatSchedule: 'once' }, 30), `Once · ${formatScheduleDateLabel(at(0, 0, 30), NOW)}`);
});
