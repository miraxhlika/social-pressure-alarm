import type { Alarm, AlarmStore, FailureHistoryEntry, SuccessHistoryEntry } from '../types/alarm';
import { trimStreakHistory } from './checkpoint-streak.ts';
import { describeDay, formatDays, getWeekRecord } from './week-marks.ts';
import { buildWidgetSnapshot } from './widget-snapshot-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

// Saturday 26 December 2026, 09:00 on this phone's clock.
const NOW = new Date(2026, 11, 26, 9, 0);

/** This phone's clock, so the days hold in any timezone the tests run in. */
const at = (daysAgo: number, hour = 7, minute = 0) => new Date(2026, 11, 26 - daysAgo, hour, minute).toISOString();

const clear = (daysAgo: number, overrides: Partial<SuccessHistoryEntry> = {}): SuccessHistoryEntry => ({
  alarmId: 'wake',
  label: 'Wake up',
  scheduledFor: at(daysAgo),
  confirmedAt: at(daysAgo, 7, 1),
  timeToScanSeconds: 60,
  gracePeriodSeconds: 300,
  ...overrides,
});
const miss = (daysAgo: number, overrides: Partial<FailureHistoryEntry> = {}): FailureHistoryEntry => ({
  alarmId: 'wake',
  label: 'Wake up',
  scheduledFor: at(daysAgo),
  failedAt: at(daysAgo, 7, 5),
  ...overrides,
});
const alarm = (overrides: Partial<Alarm> = {}) =>
  ({ id: 'wake', label: 'Wake up', isActive: true, gracePeriodSeconds: 300, ...overrides }) as Alarm;

type History = Pick<AlarmStore, 'alarms' | 'successHistory' | 'failureHistory'>;

function week(history: Partial<History>, now = NOW, alarmId?: string) {
  const record = getWeekRecord({ alarms: [], successHistory: [], failureHistory: [], ...history }, now, alarmId);
  return [formatDays(record), record.marks.map((mark) => mark.status[0]).join('')];
}

/** Runs `check` as if the phone were set to another timezone. */
function inTimezone(timezone: string, check: () => void) {
  const original = Deno.env.get('TZ');
  Deno.env.set('TZ', timezone);
  try {
    check();
  } finally {
    if (original === undefined) {
      Deno.env.delete('TZ');
    } else {
      Deno.env.set('TZ', original);
    }
  }
}

Deno.test('five kept days and two missed read as 5 of 7 days', () => {
  assertEquals(
    week({ successHistory: [0, 1, 3, 4, 6].map((day) => clear(day)), failureHistory: [miss(2), miss(5)] }),
    ['5 of 7 days', 'cmccmcc']
  );
});

Deno.test('a day with nothing due is left out of both numbers', () => {
  // Monday, Wednesday and Friday.
  assertEquals(week({ successHistory: [clear(1), clear(3), clear(5)] }), ['3 of 3 days', 'ececece']);
  assertEquals(week({ failureHistory: [miss(1)] }), ['0 of 1 day', 'eeeeeme']);
});

Deno.test('with nothing finished there is no number at all', () => {
  assertEquals(week({}), [null, 'eeeeeee']);
  assertEquals(week({ successHistory: [clear(7)], failureHistory: [miss(8)] }), [null, 'eeeeeee']);
});

Deno.test('today is open until something is finished, and is never a miss before that', () => {
  const alarms = [alarm({ scheduledFor: at(0, 18) })];

  assertEquals(week({ alarms, successHistory: [clear(1)] }), ['1 of 1 day', 'eeeeeco']);
  // One done and one still to come: nothing on it counts as missed.
  assertEquals(week({ alarms, successHistory: [clear(0), clear(1)] }), ['2 of 2 days', 'eeeeecc']);
  assertEquals(week({ alarms, failureHistory: [miss(0)] }), ['0 of 1 day', 'eeeeeem']);
});

Deno.test('only a run that is really ahead today leaves it open', () => {
  const isOpen = (candidate: Alarm, alarmId?: string) => week({ alarms: [candidate] }, NOW, alarmId)[1]!.endsWith('o');

  assertEquals(isOpen(alarm({ scheduledFor: at(0, 18) })), true);
  assertEquals(isOpen(alarm({ scheduledFor: at(-1) })), false);
  assertEquals(isOpen(alarm({ scheduledFor: at(0, 18), isActive: false })), false);
  assertEquals(isOpen(alarm({ scheduledFor: at(0, 18), isPracticeRun: true })), false);
  assertEquals(isOpen(alarm({ scheduledFor: at(0, 18) }), 'gym'), false);
});

Deno.test('one miss is enough, however much else was done that day', () => {
  assertEquals(
    week({
      successHistory: [clear(1), clear(1, { alarmId: 'gym', scheduledFor: at(1, 18) })],
      failureHistory: [miss(1, { alarmId: 'meds', scheduledFor: at(1, 12) })],
    }),
    ['0 of 1 day', 'eeeeeme']
  );
});

Deno.test('a forgiven miss never counts against the day', () => {
  const forgiven = miss(1, { gracedAt: at(1, 8) });

  assertEquals(week({ successHistory: [clear(2)], failureHistory: [forgiven] }), ['2 of 2 days', 'eeeecce']);
  assertEquals(
    week({ successHistory: [clear(1, { alarmId: 'gym' })], failureHistory: [forgiven, miss(1, { alarmId: 'meds' })] }),
    ['0 of 1 day', 'eeeeeme']
  );
});

Deno.test('done late and tried again are still a missed day', () => {
  assertEquals(week({ failureHistory: [miss(1, { doneLateAt: at(1, 9) })] }), ['0 of 1 day', 'eeeeeme']);
  assertEquals(
    week({
      successHistory: [clear(1, { scheduledFor: at(1, 7, 30), confirmedAt: at(1, 7, 31) })],
      failureHistory: [miss(1, { retryScheduledFor: at(1, 7, 30) })],
    }),
    ['0 of 1 day', 'eeeeeme']
  );
});

Deno.test('the same run twice, or written the way the account writes it, is one day', () => {
  const fromAccount = clear(1, { scheduledFor: at(1).replace('.000Z', '+00:00') });
  assertEquals(week({ successHistory: [clear(1), fromAccount, clear(1)] }), ['1 of 1 day', 'eeeeece']);
});

Deno.test('a check-in that reached the account after it recorded a miss is not a miss', () => {
  const recordedByServer = miss(1, { scheduledFor: at(1).replace('.000Z', '+00:00') });

  assertEquals(week({ successHistory: [clear(1)], failureHistory: [recordedByServer] }), ['1 of 1 day', 'eeeeece']);
  // Another checkpoint due at the same moment is its own run.
  assertEquals(
    week({ successHistory: [clear(1, { alarmId: 'gym' })], failureHistory: [recordedByServer] }),
    ['0 of 1 day', 'eeeeeme']
  );
});

Deno.test('a run belongs to the day it was due, whenever it was finished', () => {
  // Due at 23:58, and the window closed after midnight.
  assertEquals(
    week({ failureHistory: [miss(1, { scheduledFor: at(1, 23, 58), failedAt: at(0, 0, 3) })] }),
    ['0 of 1 day', 'eeeeeme']
  );
  // Checked in at 23:50 for a run at 00:10. It counts once that day begins.
  const early = clear(0, { scheduledFor: at(0, 0, 10), confirmedAt: at(1, 23, 50) });
  assertEquals(week({ successHistory: [early] }, new Date(2026, 11, 25, 23, 55)), [null, 'eeeeeee']);
  assertEquals(week({ successHistory: [early] }), ['1 of 1 day', 'eeeeeec']);
  // Older entries have no scheduled time, so the moment they were finished decides.
  assertEquals(week({ successHistory: [clear(2, { scheduledFor: undefined })] }), ['1 of 1 day', 'eeeecee']);
});

Deno.test('the week moves on at midnight', () => {
  const history = { successHistory: [6, 5, 4, 3, 2, 1, 0].map((day) => clear(day)) };
  assertEquals(week(history, new Date(2026, 11, 26, 23, 59, 59)), ['7 of 7 days', 'ccccccc']);
  assertEquals(week(history, new Date(2026, 11, 27)), ['6 of 6 days', 'cccccce']);
});

Deno.test('one checkpoint is counted on its own', () => {
  const history = {
    successHistory: [clear(1), clear(2, { alarmId: 'gym' })],
    failureHistory: [miss(1, { alarmId: 'gym' })],
  };
  assertEquals(week(history, NOW, 'wake'), ['1 of 1 day', 'eeeeece']);
  assertEquals(week(history, NOW, 'gym'), ['1 of 2 days', 'eeeecme']);
  assertEquals(week(history), ['1 of 2 days', 'eeeecme']);
});

Deno.test('a week across a clock change still has seven different days', () => {
  for (const [timezone, today] of [
    ['Europe/Tirane', [2026, 2, 31]],
    ['America/New_York', [2026, 10, 3]],
    // Here the clock goes forward at midnight, so one day starts at 01:00.
    ['Africa/Cairo', [2026, 3, 27]],
    ['America/Santiago', [2026, 8, 9]],
  ] as const) {
    inTimezone(timezone, () => {
      const [year, month, day] = today;
      const now = new Date(year, month, day, 12);
      const days = [0, 1, 2, 3, 4, 5, 6];
      const successHistory = days.map((ago) => {
        const due = new Date(year, month, day - ago, 0, 30).toISOString();
        return clear(0, { scheduledFor: due, confirmedAt: due });
      });
      const record = getWeekRecord({ alarms: [], successHistory, failureHistory: [] }, now);

      assertEquals([timezone, formatDays(record)], [timezone, '7 of 7 days']);
      assertEquals(new Set(record.marks.map((mark) => mark.date.toDateString())).size, 7);
    });
  }
});

Deno.test('after a flight the days follow the phone, and the number and the marks move together', () => {
  // 22:00 on Thursday and 07:00 on Friday in Tirana.
  const history = {
    alarms: [],
    successHistory: [clear(0, { scheduledFor: '2026-12-24T21:00:00.000Z' })],
    failureHistory: [miss(0, { scheduledFor: '2026-12-25T06:00:00.000Z' })],
  };
  const now = new Date('2026-12-26T06:00:00.000Z');
  const read = () => {
    const record = getWeekRecord(history, now);
    const count = (status: string) => record.marks.filter((mark) => mark.status === status).length;
    assertEquals([record.keptDays, record.countedDays], [count('cleared'), count('cleared') + count('missed')]);
    return formatDays(record);
  };

  inTimezone('Europe/Tirane', () => assertEquals(read(), '1 of 2 days'));
  inTimezone('America/New_York', () => assertEquals(read(), '1 of 2 days'));
  // In Auckland both were on Friday.
  inTimezone('Pacific/Auckland', () => assertEquals(read(), '0 of 1 day'));
});

Deno.test('the week survives the history limit', () => {
  const successHistory = Array.from({ length: 900 }, (_, index) =>
    clear(Math.floor(index / 3), { alarmId: `alarm-${index % 3}` })
  );
  const failureHistory = [miss(3, { alarmId: 'gym' })];
  const trimmed = trimStreakHistory({ successHistory, failureHistory });

  assertEquals(trimmed.successHistory.length + trimmed.failureHistory.length, 400);
  assertEquals(week(trimmed), ['6 of 7 days', 'cccmccc']);
});

Deno.test('the widget is given exactly the days that are drawn in the app', () => {
  const history = {
    alarms: [alarm({ scheduledFor: at(0, 18) })],
    currentStreak: 0,
    successHistory: [clear(1), clear(2), clear(6)],
    failureHistory: [miss(4), miss(5, { gracedAt: at(4) })],
  };
  const record = getWeekRecord(history, NOW);
  const { weekDays } = buildWidgetSnapshot(history, NOW.getTime());

  assertEquals(formatDays(record), '4 of 5 days');
  assertEquals([weekDays.filter((day) => day.isKept).length, weekDays.length], [record.keptDays, record.countedDays]);
});

Deno.test('each day is read out in words', () => {
  const { marks } = getWeekRecord(
    {
      alarms: [alarm({ scheduledFor: at(0, 18) })],
      successHistory: [clear(1)],
      failureHistory: [miss(2)],
    },
    NOW
  );
  const weekday = (index: number) => marks[index].date.toLocaleDateString([], { weekday: 'long' });

  assertEquals(describeDay(marks[6]), 'Today, still open');
  assertEquals(describeDay(marks[5]), `${weekday(5)}, nothing missed`);
  assertEquals(describeDay(marks[4]), `${weekday(4)}, missed`);
  assertEquals(describeDay(marks[3]), `${weekday(3)}, nothing recorded`);
});
