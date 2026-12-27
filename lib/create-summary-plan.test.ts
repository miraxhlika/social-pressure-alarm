import { describeDays, describeNextRun, getCreateSummary } from './create-summary-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

// Saturday.
const NOW = new Date(2026, 11, 26, 10, 20);
const day = (date: number, hour = 0) => new Date(2026, 11, date, hour);
const FORM: Parameters<typeof getCreateSummary>[0] = {
  canTapTag: true,
  canWalk: true,
  firstRun: null,
  formattedTime: '07:00',
  isAlarmRefused: false,
  isWindowValid: true,
  proof: 'walk',
  reach: 'alarm',
  repeatSchedule: 'weekdays',
  scheduleDate: day(27),
  time: day(27, 7),
  windowSeconds: 600,
};
const summarize = (change: Partial<typeof FORM>) => getCreateSummary({ ...FORM, ...change }, NOW);

Deno.test('an alarm rings, a reminder reminds', () => {
  assertEquals(summarize({}), {
    kind: 'rings',
    short: 'Rings at 07:00 · 10 min to walk 30 steps',
    text: 'Rings at 07:00 on weekdays. You have 10 minutes to walk 30 steps.',
  });
  assertEquals(summarize({ reach: 'reminder', repeatSchedule: 'daily', proof: 'confirm', windowSeconds: 300 }), {
    kind: 'reminds',
    short: 'Reminds you at 07:00 · 5 min to check in',
    text: 'Reminds you at 07:00 every day. You have 5 minutes to check in.',
  });
  // iOS asks on saving, and the line under the button says so.
  assertEquals(summarize({ reach: 'ask-alarms' }).kind, 'rings');
  assertEquals(summarize({ reach: 'ask-notifications' }).kind, 'reminds');
});

Deno.test('a refused alarm never says it rings', () => {
  assertEquals(
    summarize({ isAlarmRefused: true, reach: 'reminder' }).text,
    'Alarms are off, so this reminds you at 07:00 on weekdays. You have 10 minutes to walk 30 steps.'
  );
  assertEquals(summarize({ isAlarmRefused: true, reach: 'ask-notifications' }).kind, 'reminds');
  assertEquals(summarize({ isAlarmRefused: true, reach: 'nothing' }), {
    kind: 'silent',
    short: 'Alarms and notifications are off, so nothing will reach you',
    text: 'Alarms and notifications are off, so nothing will reach you at 07:00 on weekdays. You have 10 minutes to walk 30 steps.',
  });
});

Deno.test('a reminder without notifications reaches nobody', () => {
  assertEquals(
    summarize({ reach: 'nothing', repeatSchedule: 'once', proof: 'confirm' }).text,
    'Notifications are off, so nothing will reach you tomorrow at 07:00. You have 10 minutes to check in.'
  );
});

Deno.test('a time too close to another alarm is a plain reminder, because alarms do work here', () => {
  // The form turns it into a reminder first, so it arrives here as one.
  assertEquals(summarize({ reach: 'reminder' }).text.startsWith('Reminds you at 07:00'), true);
});

Deno.test('a one-time run says its date', () => {
  const once = { repeatSchedule: 'once' } as const;
  assertEquals(summarize(once).text, 'Rings once, tomorrow at 07:00. You have 10 minutes to walk 30 steps.');
  assertEquals(
    summarize({ ...once, scheduleDate: day(26), time: day(26, 18), formattedTime: '18:00' }).text,
    'Rings once, today at 18:00. You have 10 minutes to walk 30 steps.'
  );
  const later = summarize({ ...once, reach: 'reminder', scheduleDate: day(30) }).text;
  assertEquals(/^Reminds you once, on .*30.* at 07:00\. /.test(later), true);
});

Deno.test('a one-time run in the past promises nothing', () => {
  assertEquals(summarize({ repeatSchedule: 'once', scheduleDate: day(26) }), {
    kind: 'past',
    short: '07:00 today has already passed',
    text: '07:00 today has already passed. Pick a later time or another day.',
  });
});

Deno.test('a new checkpoint also says when it starts', () => {
  const start = (firstRun: Date, change: Partial<typeof FORM> = {}) => summarize({ firstRun, ...change }).text.split('. ')[0];
  assertEquals(start(day(28, 7)), 'Rings at 07:00 on weekdays, starting Monday');
  assertEquals(start(day(27, 7), { repeatSchedule: 'daily' }), 'Rings at 07:00 every day, starting tomorrow');
  assertEquals(start(day(26, 18), { repeatSchedule: 'daily' }), 'Rings at 07:00 every day, starting today');
  // "every Tuesday" already says which day is first, unless today's is over.
  const single = (repeatDay: 2 | 6) => ({ repeatSchedule: 'custom', repeatDays: [repeatDay] }) as Partial<typeof FORM>;
  assertEquals(start(day(29, 7), single(2)), 'Rings at 07:00 every Tuesday');
  assertEquals(start(new Date(2027, 0, 2, 7), single(6)), 'Rings at 07:00 every Saturday, starting next week');
});

Deno.test('it asks for what this phone can do', () => {
  const task = (change: Partial<typeof FORM>) => summarize(change).text.split(' minutes to ')[1];
  assertEquals(task({ proof: 'scan' }), 'scan your code.');
  assertEquals(task({ proof: 'tag' }), 'tap your tag.');
  assertEquals(task({ proof: 'confirm' }), 'check in.');
  assertEquals(task({ canWalk: false }), 'check in.');
  assertEquals(task({ canTapTag: false, proof: 'tag' }), 'check in.');
});

Deno.test('a window that can’t be saved is left out', () => {
  assertEquals(summarize({ isWindowValid: false, windowSeconds: NaN }).text, 'Rings at 07:00 on weekdays.');
});

Deno.test('days read the way people say them', () => {
  assertEquals(describeDays([0, 6]), 'on weekends');
  assertEquals(describeDays([1]), 'every Monday');
  assertEquals(describeDays([0, 3]), 'on Wednesday and Sunday');
  assertEquals(describeDays([1, 3, 5]), 'on Mon, Wed and Fri');
  assertEquals(describeDays([1, 2, 3, 4]), 'from Monday to Thursday');
  assertEquals(describeDays([0, 1, 2, 4, 5, 6]), 'every day except Wednesday');
});

Deno.test('within a day it counts down, after that it names the day', () => {
  const next = (run: Date, time = '07:00') => describeNextRun(run, time, NOW);
  assertEquals(next(new Date(2026, 11, 26, 10, 35)), 'in 15 min');
  assertEquals(next(day(26, 18)), 'in 7 h 40 min');
  assertEquals(describeNextRun(day(26, 18), '18:00', new Date(2026, 11, 26, 10, 0, 30)), 'in 8 h');
  assertEquals(next(day(27, 7)), 'in 20 h 40 min');
  assertEquals(next(day(27, 18), '18:00'), 'tomorrow at 18:00');
  assertEquals(next(day(28, 7)), 'Monday at 07:00');
  assertEquals(/30|2|Jan/.test(next(new Date(2027, 0, 2, 7))), true);
});

Deno.test('the short line leaves out what the form shows', () => {
  assertEquals(summarize({ firstRun: day(28, 7) }).short, 'Rings Monday at 07:00 · 10 min to walk 30 steps');
  assertEquals(
    summarize({ isAlarmRefused: true, reach: 'reminder', firstRun: day(27, 7), proof: 'confirm' }).short,
    'Only reminds you in 20 h 40 min · 10 min to check in'
  );
  assertEquals(summarize({ isWindowValid: false, windowSeconds: NaN, repeatSchedule: 'once' }).short, 'Rings in 20 h 40 min');
});
