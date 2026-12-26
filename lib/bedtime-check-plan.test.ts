import type { Alarm, AlarmNotificationRegistration } from '../types/alarm';
import { resolveAttention, type AlarmAccess } from './attention-plan';
import {
  describeBedtimeNotice,
  findBedtimeProblems,
  getBedtimeProblemKey,
  normalizeBedtimeFix,
  planBedtimeNotice,
  type BedtimeInput,
} from './bedtime-check-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const ZONE = 'Europe/Tirane';
/** Saturday 26 December 2026, 18:00 in Tirana, which is an hour ahead of UTC in winter. */
const NOW = Date.parse('2026-12-26T17:00:00.000Z');
const SUNDAY_7 = '2026-12-27T06:00:00.000Z';
const SATURDAY_21 = '2026-12-26T20:00:00.000Z';

const RING: AlarmNotificationRegistration = { identifier: 'ring:1', kind: 'ring', triggerSignature: 's' };
const REMINDER: AlarmNotificationRegistration = {
  identifier: 'checkpoint:wake:r3:primary:daily',
  kind: 'primary',
  triggerSignature: 's',
};

function checkpoint(overrides: Partial<Alarm> = {}): Alarm {
  return {
    id: 'wake',
    hour: 7,
    minute: 0,
    label: 'Wake up',
    useCaseType: 'wake_up',
    completionMethod: 'confirm',
    expectedQrPayload: '',
    attention: 'alarm',
    repeatSchedule: 'daily',
    timezone: ZONE,
    scheduleRevision: 3,
    gracePeriodSeconds: 600,
    isActive: true,
    createdAt: '2026-12-01T08:00:00.000Z',
    scheduledFor: SUNDAY_7,
    notificationRegistrations: [RING],
    ...overrides,
  };
}

function look(
  alarms: Alarm[],
  { access = 'granted' as AlarmAccess, isCameraOff = false, now = NOW, isSwitchedOn = true } = {}
) {
  const input: BedtimeInput = {
    alarms,
    access,
    getAttention: (alarm) => resolveAttention(alarm, access, isSwitchedOn),
    isCameraOff,
    now,
  };
  const problems = findBedtimeProblems(input);
  const notice = planBedtimeNotice(problems, now);
  return {
    problems,
    notice,
    summary: notice && [notice.problem.alarmId, notice.problem.kind, new Date(notice.noticeAtMs).toISOString(), notice.otherCount],
  };
}

const formatTime = (atMs: number) => new Date(atMs).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: ZONE });

Deno.test('says nothing when the alarm is set', () => {
  assertEquals(look([checkpoint()]).problems, []);
  assertEquals(look([]).summary, null);
});

Deno.test('says nothing about a reminder someone chose, or where alarms don’t exist or are switched off', () => {
  const reminder = checkpoint({ attention: 'reminder', notificationRegistrations: [REMINDER] });
  const fallen = checkpoint({ notificationRegistrations: [REMINDER] });
  assertEquals(look([reminder]).problems, []);
  assertEquals(look([{ ...reminder, attention: undefined }]).problems, []);
  assertEquals(look([fallen], { access: 'unsupported' }).problems, []);
  assertEquals(look([fallen], { isSwitchedOn: false }).problems, []);
});

Deno.test('alarms that aren’t allowed are told the evening before', () => {
  for (const access of ['denied', 'undetermined'] as const) {
    assertEquals(look([checkpoint({ notificationRegistrations: [REMINDER] })], { access }).summary, [
      'wake', 'alarms-off', SATURDAY_21, 0,
    ]);
  }
});

Deno.test('an alarm iOS doesn’t hold is a reminder, or nothing at all', () => {
  assertEquals(look([checkpoint({ notificationRegistrations: [REMINDER] })]).summary, ['wake', 'reminder-only', SATURDAY_21, 0]);
  assertEquals(look([checkpoint({ notificationRegistrations: [] })]).summary, ['wake', 'no-alert', SATURDAY_21, 0]);
});

Deno.test('the camera matters only for a scan', () => {
  const scan = checkpoint({ completionMethod: 'scan', expectedQrPayload: 'sink' });
  assertEquals(look([scan], { isCameraOff: true }).summary, ['wake', 'camera-off', SATURDAY_21, 0]);
  assertEquals(look([scan]).summary, null);
  assertEquals(look([checkpoint()], { isCameraOff: true }).summary, null);
  // It can't be cleared without the camera, however it calls.
  const asReminder = { ...scan, attention: 'reminder' as const, notificationRegistrations: [REMINDER] };
  assertEquals(look([asReminder], { isCameraOff: true }).summary, ['wake', 'camera-off', SATURDAY_21, 0]);
});

Deno.test('paused, practice and afternoon checkpoints are left out', () => {
  const broken = { notificationRegistrations: [] };
  assertEquals(look([checkpoint({ ...broken, isActive: false })]).problems, []);
  assertEquals(look([checkpoint({ ...broken, isPracticeRun: true })]).problems, []);
  assertEquals(look([checkpoint({ ...broken, scheduledFor: undefined })]).problems, []);
  assertEquals(look([checkpoint({ ...broken, hour: 12, scheduledFor: '2026-12-27T11:00:00.000Z' })]).problems, []);
  assertEquals(look([checkpoint({ ...broken, hour: 11, minute: 59, scheduledFor: '2026-12-27T10:59:00.000Z' })]).problems.length, 1);
});

Deno.test('just after midnight counts as the evening before', () => {
  const early = checkpoint({ hour: 0, minute: 30, scheduledFor: '2026-12-26T23:30:00.000Z', notificationRegistrations: [] });
  assertEquals(look([early]).summary, ['wake', 'no-alert', SATURDAY_21, 0]);
});

Deno.test('after nine it stays quiet tonight and speaks tomorrow if nobody fixes it', () => {
  const late = Date.parse('2026-12-26T21:30:00.000Z');
  const broken = checkpoint({ notificationRegistrations: [] });
  const { problems, summary } = look([broken], { now: late });
  assertEquals(summary, ['wake', 'no-alert', '2026-12-27T20:00:00.000Z', 0]);
  // Tonight's is still known, so a notice that is already on the Lock Screen can stay.
  assertEquals(problems.map(({ runAtMs }) => new Date(runAtMs).toISOString()), [SUNDAY_7, '2026-12-28T06:00:00.000Z']);
  assertEquals(look([{ ...broken, repeatSchedule: 'once' }], { now: late }).summary, null);
});

Deno.test('the next evening skips days it doesn’t run', () => {
  const friday = checkpoint({
    repeatSchedule: 'weekdays',
    scheduledFor: '2026-12-28T06:00:00.000Z',
    notificationRegistrations: [],
  });
  assertEquals(look([friday]).summary, ['wake', 'no-alert', '2026-12-27T20:00:00.000Z', 0]);
});

Deno.test('a day off moves the notice to the evening before it starts again', () => {
  const away = checkpoint({ scheduledFor: '2027-01-04T06:00:00.000Z', notificationRegistrations: [] });
  assertEquals(look([away]).summary, ['wake', 'no-alert', '2027-01-03T20:00:00.000Z', 0]);
});

Deno.test('only the runs that fell back are told', () => {
  const tuesday = '2026-12-29T06:00:00.000Z';
  const ring = { ...RING, fallbackDates: ['2026-12-25T06:00:00.000Z', tuesday] };
  const dated = { ...REMINDER, identifier: `checkpoint:wake:r3:primary:${tuesday}` };
  assertEquals(look([checkpoint({ notificationRegistrations: [ring, dated] })]).summary, [
    'wake', 'reminder-only', '2026-12-28T20:00:00.000Z', 0,
  ]);
  assertEquals(look([checkpoint({ notificationRegistrations: [ring] })]).summary, [
    'wake', 'no-alert', '2026-12-28T20:00:00.000Z', 0,
  ]);
});

Deno.test('one notice names the worst and counts the other checkpoints of that evening', () => {
  const scan = checkpoint({
    id: 'scan',
    completionMethod: 'scan',
    expectedQrPayload: 'sink',
    scheduledFor: '2026-12-27T05:00:00.000Z',
    hour: 6,
    notificationRegistrations: [REMINDER],
  });
  const none = checkpoint({ id: 'none', hour: 9, scheduledFor: '2026-12-27T08:00:00.000Z', notificationRegistrations: [] });
  const monday = checkpoint({ id: 'monday', scheduledFor: '2026-12-28T06:00:00.000Z', notificationRegistrations: [] });
  // `scan` has two problems and counts once. `monday` is for another evening.
  assertEquals(look([scan, monday, none], { isCameraOff: true }).summary, ['none', 'no-alert', SATURDAY_21, 1]);
});

Deno.test('nine o’clock is on the wall, also when the clocks change that night', () => {
  // Clocks go forward at 02:00 on Sunday 28 March 2027.
  const spring = checkpoint({ scheduledFor: '2027-03-28T05:00:00.000Z', notificationRegistrations: [] });
  assertEquals(look([spring], { now: Date.parse('2027-03-27T12:00:00.000Z') }).summary?.[2], '2027-03-27T20:00:00.000Z');
});

Deno.test('the first of a month is told on the last evening of the one before', () => {
  const first = checkpoint({ scheduledFor: '2027-01-01T06:00:00.000Z', notificationRegistrations: [] });
  assertEquals(look([first], { now: Date.parse('2026-12-31T12:00:00.000Z') }).summary?.[2], '2026-12-31T20:00:00.000Z');
});

Deno.test('a notice stays while its problem does', () => {
  const broken = checkpoint({ notificationRegistrations: [REMINDER] });
  const [problem] = look([broken]).problems;
  const isKnown = (alarms: Alarm[], now = NOW) =>
    look(alarms, { now }).problems.some((other) => getBedtimeProblemKey(other) === getBedtimeProblemKey(problem));
  assertEquals(isKnown([broken], Date.parse('2026-12-26T21:30:00.000Z')), true);
  assertEquals(isKnown([checkpoint()]), false);
  // The next morning it is about a run that has been and gone.
  assertEquals(isKnown([broken], Date.parse(SUNDAY_7) + 1000), false);
});

Deno.test('says what is wrong, why, and what a tap does', () => {
  const describe = (alarms: Alarm[], options = {}) => {
    const { notice } = look(alarms, options);
    return notice && describeBedtimeNotice(notice, formatTime);
  };
  const fallen = checkpoint({ notificationRegistrations: [REMINDER] });

  assertEquals(describe([fallen], { access: 'denied' }), {
    title: 'Tomorrow’s alarm won’t ring',
    body: '“Wake up” at 07:00 will only come as a reminder, because alarms are off. Tap to allow them.',
    fix: 'alarms',
  });
  assertEquals(describe([fallen]), {
    title: 'Tomorrow’s alarm won’t ring',
    body: '“Wake up” at 07:00 will only come as a reminder, because the alarm couldn’t be set. Tap to review it.',
    fix: 'checkpoint',
  });
  assertEquals(describe([checkpoint({ notificationRegistrations: [] })]), {
    title: 'Tomorrow’s alarm isn’t set',
    body: '“Wake up” at 07:00 has no alarm and no reminder. Tap to review it.',
    fix: 'checkpoint',
  });
  assertEquals(describe([checkpoint({ completionMethod: 'scan', expectedQrPayload: 'x' })], { isCameraOff: true }), {
    title: 'Tomorrow needs your camera',
    body: '“Wake up” at 07:00 asks you to scan a code, and camera access is off. Tap to allow it.',
    fix: 'camera',
  });
});

Deno.test('names the alarm in the way, and how many others need a look', () => {
  const inTheWay = checkpoint({ id: 'meds', label: 'Medication', minute: 10, scheduledFor: '2026-12-27T06:10:00.000Z' });
  const fallen = checkpoint({ notificationRegistrations: [REMINDER] });
  const { notice } = look([inTheWay, fallen]);
  assertEquals(
    notice && describeBedtimeNotice(notice, formatTime).body,
    '“Wake up” at 07:00 will only come as a reminder, because “Medication” rings at 07:10. Tap to review it.'
  );

  const others = [8, 9].map((hour) =>
    checkpoint({
      id: `later-${hour}`,
      hour: hour + 1,
      scheduledFor: `2026-12-27T0${hour}:00:00.000Z`,
      notificationRegistrations: [REMINDER],
    })
  );
  const describeOthers = (alarms: Alarm[]) => {
    const found = look(alarms).notice;
    return found && describeBedtimeNotice(found, formatTime).body.split('. ').at(-1);
  };
  assertEquals(describeOthers([fallen, others[0]]), '1 other checkpoint needs a look too.');
  assertEquals(describeOthers([fallen, ...others]), '2 other checkpoints need a look too.');
});

Deno.test('a tap from an older or broken notice still opens something', () => {
  assertEquals(normalizeBedtimeFix('camera'), 'camera');
  assertEquals(normalizeBedtimeFix('checkpoint'), 'checkpoint');
  assertEquals(normalizeBedtimeFix(undefined), 'alarms');
});
