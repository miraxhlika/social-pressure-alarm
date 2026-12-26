import type { Alarm } from '../types/alarm.ts';
import {
  findOpenedRing,
  getNextRingAt,
  getNextRingMoment,
  getRingsInProgress,
  planSpacedRings,
  type HeldRing,
} from './alarm-engine-plan.ts';
import { getAlarmTestConflict } from './alarm-test-plan.ts';
import { pickRingsToStop } from './emergency-stop-plan.ts';
import { NOTIFICATION_ACTION_IDS, NOTIFICATION_CATEGORY_IDS } from './notification-categories.ts';
import {
  describeStillUpChoice,
  findStillUpRings,
  getStillUpCardCopy,
  getStillUpCheckDelay,
  getStillUpQuestion,
  getStillUpRingsInTheWay,
  getStillUpSuccessLine,
  getStillUpTag,
  isStillUpWanted,
  normalizeStillUpMinutes,
  pickUnwantedStillUpRings,
  planStillUp,
} from './still-up-plan.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const at = (time: string, day = '28') => Date.parse(`2026-12-${day}T${time}:00.000Z`);
const clock = (ms: number) => new Date(ms).toISOString().slice(11, 16);
const NOW = at('07:02');

/** The checkpoint that was just checked in, with its next run tomorrow. */
const wake = {
  id: 'wake',
  isActive: true,
  scheduledFor: '2026-12-29T07:00:00.000Z',
  gracePeriodSeconds: 1800,
  stillUpMinutes: 10,
};
const other = (time: string, gracePeriodSeconds = 600) => ({
  id: 'other',
  isActive: true,
  scheduledFor: new Date(at(time)).toISOString(),
  gracePeriodSeconds,
});
const ringOf = (ownerId: string | undefined, time: string, rest: Partial<HeldRing> = {}): HeldRing => ({
  id: `${ownerId}-${time}`,
  isRinging: false,
  firesAtMs: at(time),
  ownerId,
  ...rest,
});
const question = (askAt: string, ringAt: string, rest: Partial<HeldRing> = {}): HeldRing => ({
  id: 'question',
  isRinging: false,
  firesAtMs: at(ringAt),
  ...getStillUpTag({ id: 'wake', scheduleRevision: 3 }, { askAtMs: at(askAt), ringAtMs: at(ringAt) }),
  ...rest,
});
const plan = (changes: Partial<Parameters<typeof planStillUp>[0]> = {}) =>
  planStillUp({
    alarm: wake,
    checkedInAtMs: NOW,
    canNotify: true,
    ringingAlarms: [wake],
    held: [],
    limit: 48,
    now: NOW,
    timezone: 'UTC',
    ...changes,
  });

Deno.test('it asks after the chosen minutes, and rings two minutes later', () => {
  assertEquals(plan(), { askAtMs: at('07:12'), ringAtMs: at('07:14') });
  assertEquals(plan({ alarm: { ...wake, stillUpMinutes: 5 } }), { askAtMs: at('07:07'), ringAtMs: at('07:09') });
});

Deno.test('with notifications off the alarm asks by itself, at the time that was chosen', () => {
  assertEquals(plan({ canNotify: false }), { askAtMs: at('07:12'), ringAtMs: at('07:12') });
});

Deno.test('the time counts from the check-in, and one that is read too late asks nothing', () => {
  assertEquals(plan({ now: at('07:05') }), { askAtMs: at('07:12'), ringAtMs: at('07:14') });
  assertEquals(plan({ now: at('07:12') }), { skipped: 'too-late' });
  assertEquals(plan({ now: at('09:00') }), { skipped: 'too-late' });
});

Deno.test('a checkpoint that starts soon after wins', () => {
  assertEquals(plan({ ringingAlarms: [wake, other('07:20')] }), { skipped: 'other-alarm' });
  assertEquals(plan({ ringingAlarms: [wake, other('07:29')] }), { skipped: 'other-alarm' });
  assertEquals(plan({ ringingAlarms: [wake, other('07:30')] }), { askAtMs: at('07:12'), ringAtMs: at('07:14') });
  // Before the question, so it could still be sounding.
  assertEquals(plan({ ringingAlarms: [wake, other('07:05', 300)] }), { skipped: 'other-alarm' });
});

Deno.test('a checkpoint whose window is open wins until the window closes, because it can ring again', () => {
  assertEquals(plan({ ringingAlarms: [wake, other('06:50', 1800)] }), { skipped: 'other-alarm' });
  // This window closes before the question.
  assertEquals(plan({ ringingAlarms: [wake, other('06:50', 900)] }), { askAtMs: at('07:12'), ringAtMs: at('07:14') });
  // Over since before the check-in.
  assertEquals(plan({ ringingAlarms: [wake, other('06:55', 300)] }), { askAtMs: at('07:12'), ringAtMs: at('07:14') });
  assertEquals(plan({ ringingAlarms: [wake, { ...other('07:20'), isActive: false }] }), {
    askAtMs: at('07:12'),
    ringAtMs: at('07:14'),
  });
});

Deno.test('the next run of the same checkpoint wins too, as after trying a missed run again', () => {
  const retried = { ...wake, scheduledFor: '2026-12-28T07:20:00.000Z' };
  assertEquals(plan({ alarm: retried, ringingAlarms: [retried] }), { skipped: 'other-alarm' });
});

Deno.test('any alarm iOS holds nearby wins, also one that sounds now, a weekly one or a test', () => {
  const skipped = { skipped: 'other-alarm' };
  assertEquals(plan({ held: [ringOf('other', '07:29')] }), skipped);
  assertEquals(plan({ held: [ringOf('other', '06:40', { isRinging: true })] }), skipped);
  assertEquals(plan({ held: [ringOf(undefined, '07:03', { slot: 'alarm-test' })] }), skipped);
  const weekly = (minute: number) =>
    plan({ held: [ringOf('other', '07:00', { firesAtMs: undefined, weekly: { hour: 7, minute, days: [1] } })] });
  assertEquals(weekly(25), skipped);
  assertEquals(weekly(40), { askAtMs: at('07:12'), ringAtMs: at('07:14') });
});

Deno.test('rings left from the run that was just finished, and an earlier question, are not in the way', () => {
  assertEquals(plan({ held: [ringOf('wake', '07:16'), question('07:08', '07:10')] }), {
    askAtMs: at('07:12'),
    ringAtMs: at('07:14'),
  });
});

Deno.test('with no room left nothing is asked', () => {
  const held = [ringOf('other', '18:00'), question('07:08', '07:10')];
  assertEquals(plan({ held, limit: 1 }), { skipped: 'no-room' });
  assertEquals(plan({ held, limit: 2 }), { askAtMs: at('07:12'), ringAtMs: at('07:14') });
});

Deno.test('a question gives way to a checkpoint that is set later, by the same rule', () => {
  const held = [question('07:12', '07:14'), ringOf('other', '07:14')];
  const removed = (start: string, windowSeconds = 600) =>
    getStillUpRingsInTheWay(held, [at(start)], windowSeconds).map(({ id }) => id);

  assertEquals(removed('07:20'), ['question']);
  assertEquals(removed('07:30'), []);
  assertEquals(removed('06:50', 1800), ['question']);
  assertEquals(removed('06:50', 900), []);
  assertEquals(getStillUpRingsInTheWay(held, [], 600), []);
});

Deno.test('what was planned is never removed again by setting the same checkpoints', () => {
  for (let start = at('06:00'); start < at('09:00'); start += 60_000) {
    for (const gracePeriodSeconds of [300, 900, 1800, 3600]) {
      const near = { ...other('07:00', gracePeriodSeconds), scheduledFor: new Date(start).toISOString() };
      const result = plan({ ringingAlarms: [wake, near] });
      if ('skipped' in result || start <= NOW) continue;
      const held = [question(clock(result.askAtMs), clock(result.ringAtMs))];
      assertEquals(getStillUpRingsInTheWay(held, [start], gracePeriodSeconds), []);
    }
  }
});

Deno.test('nothing that handles the alarms of checkpoints sees the question', () => {
  const held = [question('07:12', '07:14', { isRinging: true })];
  const run = { ...wake, scheduledFor: '2026-12-28T07:00:00.000Z' };
  const late = at('07:14');

  assertEquals(getNextRingAt(run, [question('07:12', '07:14')], NOW), null);
  assertEquals(getNextRingMoment([wake], [question('07:12', '07:14')], NOW), Date.parse(wake.scheduledFor));
  assertEquals(findOpenedRing([wake], held, NOW, late), null);
  assertEquals(getRingsInProgress(held.filter((ring) => ring.ownerId === 'wake'), at('07:00'), late), []);
  assertEquals(pickRingsToStop(held, 'wake', run, late), { cancelIds: [], silenceIds: [] });
});

Deno.test('a question never costs a checkpoint an alarm', () => {
  const alarm = {
    id: 'other',
    hour: 7,
    minute: 20,
    label: 'Other',
    repeatSchedule: 'daily',
    timezone: 'UTC',
    scheduleRevision: 1,
    gracePeriodSeconds: 1800,
  } as const;
  const planWith = (held: HeldRing[]) =>
    planSpacedRings({ alarm, scheduledFor: new Date(at('07:20')), now: new Date(NOW), held, timezone: 'UTC' });

  assertEquals(planWith([question('07:12', '07:14')]), planWith([]));
});

Deno.test('the alarm test waits for a question like for any other alarm', () => {
  assertEquals(getAlarmTestConflict([question('07:12', '07:14')], NOW + 10_000, NOW, 'UTC'), 'other-soon');
});

Deno.test('the question is read back from what iOS holds', () => {
  assertEquals(findStillUpRings([question('07:12', '07:14')]), [
    {
      id: 'question',
      alarmId: 'wake',
      scheduleRevision: 3,
      askAtMs: at('07:12'),
      ringAtMs: at('07:14'),
      isRinging: false,
    },
  ]);
  const odd = { ...question('07:12', '07:14'), ...getStillUpTag({ id: 'a|b', scheduleRevision: 1 }, { askAtMs: 1, ringAtMs: 2 }) };
  assertEquals(findStillUpRings([odd])[0].alarmId, 'a|b');
  for (const ring of [
    ringOf('wake', '07:14'),
    ringOf(undefined, '07:14', { slot: 'alarm-test' }),
    question('07:12', '07:14', { signature: undefined }),
    question('07:12', '07:14', { ownerId: 'wake' }),
  ]) {
    assertEquals(findStillUpRings([ring]), []);
  }
});

Deno.test('it goes from waiting to asking to ringing', () => {
  const phase = (now: string, rest: Partial<HeldRing> = {}) =>
    getStillUpQuestion([question('07:12', '07:14', rest)], at(now))?.phase;

  assertEquals([phase('07:05'), phase('07:12'), phase('07:13'), phase('07:14')], ['waiting', 'asking', 'asking', 'ringing']);
  assertEquals(phase('07:13', { isRinging: true }), 'ringing');
  assertEquals(getStillUpQuestion([question('07:12', '07:12')], at('07:12'))?.phase, 'ringing');
  assertEquals(getStillUpQuestion([ringOf('wake', '07:14')], NOW), null);
});

Deno.test('an edit, a pause, a delete or switching it off takes the question back', () => {
  const ring = { scheduleRevision: 3 };
  const saved: Pick<Alarm, 'isActive' | 'lastOutcome' | 'repeatSchedule' | 'scheduleRevision' | 'stillUpMinutes'> = {
    isActive: true,
    lastOutcome: 'confirmed',
    repeatSchedule: 'daily',
    scheduleRevision: 3,
    stillUpMinutes: 10,
  };

  assertEquals(isStillUpWanted(ring, saved), true);
  assertEquals(isStillUpWanted(ring, undefined), false);
  assertEquals(isStillUpWanted(ring, { ...saved, scheduleRevision: 4 }), false);
  assertEquals(isStillUpWanted(ring, { ...saved, isActive: false }), false);
  assertEquals(isStillUpWanted(ring, { ...saved, stillUpMinutes: 0 }), false);
  assertEquals(isStillUpWanted(ring, { ...saved, stillUpMinutes: undefined }), false);
  // A one-time checkpoint is no longer active once it is done.
  assertEquals(isStillUpWanted(ring, { ...saved, isActive: false, repeatSchedule: 'once' }), true);
  assertEquals(isStillUpWanted(ring, { ...saved, isActive: false, repeatSchedule: 'once', lastOutcome: 'missed' }), false);
});

Deno.test('questions of another account, or from hours ago, are taken back', () => {
  const alarm = {
    id: 'wake',
    isActive: true,
    repeatSchedule: 'daily',
    scheduleRevision: 3,
    stillUpMinutes: 10,
  } as const;
  const picked = (alarms: (typeof alarm)[], now: string, rest: Partial<HeldRing> = {}) =>
    pickUnwantedStillUpRings([question('07:12', '07:14', rest), ringOf('wake', '07:30')], alarms, at(now)).length;

  assertEquals(picked([alarm], '07:05'), 0);
  assertEquals(picked([alarm], '07:20'), 0);
  assertEquals(picked([], '07:05'), 1);
  assertEquals(picked([alarm], '09:00'), 1);
  assertEquals(picked([alarm], '09:00', { isRinging: true }), 0);
});

Deno.test('an open screen looks again when the question changes', () => {
  const delay = (now: number) => getStillUpCheckDelay(getStillUpQuestion([question('07:12', '07:14')], now)!, now);

  assertEquals(delay(at('07:05')), 15_000);
  assertEquals(delay(at('07:12') - 1000), 1250);
  assertEquals(delay(at('07:14') - 1000), 1250);
  assertEquals(delay(at('07:14')), 1500);
});

Deno.test('off that was chosen is not the same as no choice', () => {
  assertEquals([0, 5, 10, 15].map(normalizeStillUpMinutes), [0, 5, 10, 15]);
  for (const value of [undefined, null, 1, 7, -5, '10', true, NaN]) {
    assertEquals(normalizeStillUpMinutes(value), undefined);
  }
});

Deno.test('the words say when it asks and what happens then', () => {
  const card = (askAt: string, ringAt: string, now: string) =>
    getStillUpCardCopy(getStillUpQuestion([question(askAt, ringAt)], at(now))!, clock);

  assertEquals(card('07:12', '07:14', '07:05').title, 'Still up at 07:12?');
  assertEquals(card('07:12', '07:14', '07:13').body, 'An alarm rings at 07:14 if you don’t answer.');
  assertEquals(card('07:12', '07:12', '07:05').body, 'An alarm will ring once to check. You can also answer now.');
  assertEquals(getStillUpSuccessLine(plan(), clock), 'We’ll ask if you’re still up at 07:12.');
  assertEquals(getStillUpSuccessLine(plan({ canNotify: false }), clock), 'An alarm rings at 07:12 to check you’re still up.');
  assertEquals(
    getStillUpSuccessLine({ skipped: 'other-alarm' }, clock),
    'We won’t ask if you’re still up. Another alarm is too close.'
  );
  assertEquals(getStillUpSuccessLine(null, clock), '');
  assertEquals(describeStillUpChoice(5, true), 'An alarm rings once, 5 min after you check in.');
});

Deno.test('the native answer knows the same names', async () => {
  const swift = await Deno.readTextFile('modules/checkpoint-alarm/ios/StillUpAnswer.swift');

  for (const name of [NOTIFICATION_CATEGORY_IDS.STILL_UP, NOTIFICATION_ACTION_IDS.IM_UP, 'stillUpRingId']) {
    assertEquals(swift.includes(`"${name}"`), true);
  }
});
