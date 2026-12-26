import type { Alarm } from '../types/alarm';
import {
  describeCrowding,
  describeFallback,
  fitWindow,
  getAlarmSuggestion,
  getNextFallback,
  getReach,
  getReachWarning,
  getRingingCheckpoints,
  getShownAttention,
  hasRing,
  makeAlarm,
  withFallbackDates,
} from './attention-choice-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const NOW = new Date(2026, 11, 26, 12).getTime();
const inHours = (hours: number) => new Date(NOW + hours * 60 * 60 * 1000).toISOString();

function checkpoint(overrides: Partial<Alarm> = {}): Alarm {
  return {
    id: 'wake',
    hour: 7,
    minute: 0,
    label: 'Wake up',
    useCaseType: 'wake_up',
    completionMethod: 'confirm',
    expectedQrPayload: '',
    repeatSchedule: 'daily',
    timezone: 'Europe/Tirane',
    scheduleRevision: 3,
    gracePeriodSeconds: 600,
    isActive: true,
    createdAt: inHours(-48),
    scheduledFor: inHours(19),
    ...overrides,
  };
}

Deno.test('choosing an alarm raises a short window, and going back restores it', () => {
  const raised = fitWindow({ seconds: '120', raisedFrom: null }, 'alarm');
  assertEquals(raised, { seconds: '300', raisedFrom: '120' });
  assertEquals(fitWindow(raised, 'alarm'), raised);
  assertEquals(fitWindow(raised, 'reminder'), { seconds: '120', raisedFrom: null });
});

Deno.test('a window that is long enough, or not a number yet, is left alone', () => {
  for (const seconds of ['300', '900', '']) {
    assertEquals(fitWindow({ seconds, raisedFrom: null }, 'alarm'), { seconds, raisedFrom: null });
  }
  assertEquals(fitWindow({ seconds: '15', raisedFrom: null }, 'reminder'), { seconds: '15', raisedFrom: null });
});

Deno.test('an allowed alarm needs no notifications', () => {
  for (const notifications of ['granted', 'provisional', 'denied', 'undetermined'] as const) {
    assertEquals(getReach({ attention: 'alarm', access: 'granted', notifications }), 'alarm');
    assertEquals(getReach({ attention: 'alarm', access: 'undetermined', notifications }), 'ask-alarms');
  }
});

Deno.test('a refused alarm is a reminder, and needs what a reminder needs', () => {
  for (const [attention, access] of [
    ['alarm', 'denied'],
    ['alarm', 'unsupported'],
    ['reminder', 'granted'],
    ['reminder', 'undetermined'],
  ] as const) {
    assertEquals(getReach({ attention, access, notifications: 'granted' }), 'reminder');
    assertEquals(getReach({ attention, access, notifications: 'provisional' }), 'reminder');
    assertEquals(getReach({ attention, access, notifications: 'undetermined' }), 'ask-notifications');
    assertEquals(getReach({ attention, access, notifications: 'denied' }), 'nothing');
  }
});

Deno.test('Today warns once, about the thing to fix', () => {
  const alarm = { id: 'wake', label: 'Wake up', attention: 'alarm' } as const;
  const waiting = { id: 'wake', label: 'Wake up', attention: 'needs-access' } as const;
  const reminder = { id: 'study', label: 'Study', attention: 'reminder' } as const;

  // Real alarms don't need notifications.
  assertEquals(getReachWarning([alarm], false), null);
  assertEquals(getReachWarning([alarm, reminder], true), null);
  assertEquals(getReachWarning([], false), null);
  assertEquals(getReachWarning([alarm, reminder], false), { kind: 'reminders-off' });
  assertEquals(getReachWarning([waiting, reminder], true), { kind: 'alarms-off', labels: ['Wake up'] });
  assertEquals(getReachWarning([waiting, reminder], false), { kind: 'nothing-on' });
  // An alarm that could not be set needs notifications like any reminder.
  assertEquals(getReachWarning([{ id: 'wake', label: 'Wake up', attention: 'fell-back' }], true), null);
  assertEquals(getReachWarning([{ id: 'wake', label: 'Wake up', attention: 'not-set' }], false), { kind: 'not-set', id: 'wake', label: 'Wake up', notificationsOff: true });
});

Deno.test('the next wake-up from before the choice is suggested as an alarm', () => {
  const later = checkpoint({ id: 'later', scheduledFor: inHours(40) });
  assertEquals(getAlarmSuggestion([later, checkpoint()], 'granted', [], NOW)?.id, 'wake');
  assertEquals(getAlarmSuggestion([checkpoint()], 'undetermined', [], NOW)?.id, 'wake');
});

Deno.test('nothing is suggested when it can’t ring, was chosen, or is running', () => {
  assertEquals(getAlarmSuggestion([checkpoint()], 'denied', [], NOW), null);
  assertEquals(getAlarmSuggestion([checkpoint()], 'unsupported', [], NOW), null);

  for (const overrides of [
    { attention: 'reminder' },
    { attention: 'alarm' },
    { useCaseType: 'study_start' },
    { isActive: false },
    { isPracticeRun: true },
    { scheduledFor: inHours(-0.01) },
    { scheduledFor: undefined },
  ] satisfies Partial<Alarm>[]) {
    assertEquals(getAlarmSuggestion([checkpoint(overrides)], 'granted', [], NOW), null);
  }
});

Deno.test('making a checkpoint an alarm keeps its schedule', () => {
  const alarm = makeAlarm(checkpoint({ gracePeriodSeconds: 120 }));
  assertEquals([alarm.attention, alarm.gracePeriodSeconds, alarm.scheduleRevision], ['alarm', 300, 4]);
  assertEquals(alarm.scheduledFor, inHours(19));
  assertEquals(makeAlarm(checkpoint()).gracePeriodSeconds, 600);
});

Deno.test('an alarm only counts as set when iOS holds a ring for it', () => {
  assertEquals(hasRing({ notificationRegistrations: [{ identifier: 'a', kind: 'ring', triggerSignature: 's' }] }), true);
  assertEquals(hasRing({ notificationRegistrations: [{ identifier: 'a', kind: 'primary', triggerSignature: 's' }] }), false);
  assertEquals([hasRing({}), hasRing(null)], [false, false]);
});

const RING = [{ identifier: 'r', kind: 'ring', triggerSignature: 's' }] satisfies Alarm['notificationRegistrations'];
const NOTIFICATION = [{ identifier: 'n', kind: 'primary', triggerSignature: 's' }] satisfies Alarm['notificationRegistrations'];
const ids = (alarms: readonly Alarm[]) => alarms.map(({ id }) => id);
const at = new Date(NOW);

Deno.test('an alarm that iOS does not hold is not shown as one', () => {
  const alarm = checkpoint({ attention: 'alarm' });
  assertEquals(getShownAttention({ ...alarm, notificationRegistrations: RING }, 'alarm'), 'alarm');
  assertEquals(getShownAttention({ ...alarm, notificationRegistrations: NOTIFICATION }, 'alarm'), 'fell-back');
  assertEquals(getShownAttention({ ...alarm, notificationRegistrations: [] }, 'alarm'), 'not-set');
  assertEquals(getShownAttention(alarm, 'alarm'), 'not-set');
  assertEquals(getShownAttention({
    ...alarm,
    notificationRegistrations: [{ ...NOTIFICATION[0], kind: 'readiness' }],
  }, 'alarm'), 'not-set');
  // Nothing is set while it is switched off, so it shows what was chosen.
  assertEquals(getShownAttention({ ...alarm, isActive: false }, 'alarm'), 'alarm');
  assertEquals(getShownAttention({ ...alarm, notificationRegistrations: NOTIFICATION }, 'needs-access'), 'needs-access');
  assertEquals(getShownAttention({ ...alarm, notificationRegistrations: NOTIFICATION }, 'reminder'), 'reminder');
});

Deno.test('only checkpoints that ring, or will once alarms are allowed, are in the way', () => {
  const alarm = checkpoint({ attention: 'alarm', notificationRegistrations: RING });
  const others = [
    checkpoint({ id: 'unset' }),
    checkpoint({ id: 'reminder', attention: 'reminder' }),
    checkpoint({ id: 'paused', attention: 'alarm', isActive: false }),
    checkpoint({ id: 'practice', attention: 'alarm', isPracticeRun: true }),
    checkpoint({ id: 'over', attention: 'alarm', repeatSchedule: 'once', scheduledFor: inHours(-5) }),
  ];

  assertEquals(ids(getRingingCheckpoints([alarm, ...others], 'granted', at)), ['wake']);
  assertEquals(ids(getRingingCheckpoints([alarm, ...others], 'undetermined', at)), ['wake']);
  assertEquals(getRingingCheckpoints([alarm], 'denied', at), []);
  assertEquals(getRingingCheckpoints([alarm], 'unsupported', at), []);
});

Deno.test('one that made way for another alarm blocks nobody, one still waiting for its ring does', () => {
  const alarm = checkpoint({ attention: 'alarm', notificationRegistrations: RING });
  const madeWay = checkpoint({ id: 'near', minute: 10, attention: 'alarm', notificationRegistrations: NOTIFICATION });
  const waiting = checkpoint({ id: 'far', hour: 9, attention: 'alarm', notificationRegistrations: NOTIFICATION });

  assertEquals(ids(getRingingCheckpoints([alarm, madeWay, waiting], 'granted', at)), ['wake', 'far']);
});

Deno.test('a wake-up too close to an alarm is not suggested, a later one can be', () => {
  const ringing = [checkpoint({ id: 'gym', hour: 7, minute: 15, attention: 'alarm' })];
  const later = checkpoint({ id: 'later', hour: 9, scheduledFor: inHours(21) });

  assertEquals(getAlarmSuggestion([checkpoint()], 'granted', ringing, NOW), null);
  assertEquals(getAlarmSuggestion([checkpoint(), later], 'granted', ringing, NOW)?.id, 'later');
  assertEquals(getAlarmSuggestion([checkpoint({ minute: 31 })], 'granted', ringing, NOW)?.id, 'wake');
});

Deno.test('the reason names the other alarm, its time and what helps', () => {
  assertEquals(
    describeCrowding('Wake up', '07:00'),
    '“Wake up” is an alarm at 07:00. Leave at least 16 minutes between alarms or use a reminder.'
  );
  assertEquals(
    describeFallback('fell-back', { label: 'Wake up', time: '07:00' }),
    '“Wake up” is an alarm at 07:00. Leave at least 16 minutes between alarms.'
  );
  assertEquals(describeFallback('fell-back', null), 'You chose an alarm, but it couldn’t be set.');
  assertEquals(
    describeFallback('not-set', null),
    'Neither an alarm nor a reminder could be set.'
  );
});

Deno.test('a long name is cut short in the reason, also between emoji', () => {
  assertEquals(describeCrowding('Wake up and take the dog outside before work', '07:00').startsWith('“Wake up and take the dog…”'), true);
  const long = describeCrowding('Take the morning vitamins with a big glass of water in the kitchen', '7:00 AM');
  assertEquals(long.startsWith('“Take the morning vitamins with…” is an alarm at 7:00 AM.'), true);
  assertEquals(describeCrowding('💊'.repeat(80), '07:00').startsWith(`“${'💊'.repeat(31)}…”`), true);
});

Deno.test('a daily alarm that gave up Saturday still warns when notifications are off', () => {
  const saturday = inHours(6 * 24 + 19);
  const registrations = withFallbackDates(RING, [new Date(saturday)]);
  const fallback = getNextFallback(registrations, false, NOW);
  assertEquals(fallback, { date: saturday, hasReminder: false });
  assertEquals(getShownAttention({ isActive: true, notificationRegistrations: registrations }, 'alarm'), 'alarm');
  assertEquals(getReachWarning([{ id: 'wake', label: 'Wake up', attention: 'alarm', fallback }], false), {
    kind: 'later-run', id: 'wake', label: 'Wake up', date: saturday, hasReminder: false, notificationsOff: true,
  });
  assertEquals(getNextFallback(registrations, false, Date.parse(saturday)), null);
  assertEquals(getNextFallback(withFallbackDates(RING, []), false, NOW), null);
  assertEquals(getNextFallback(undefined, false, NOW), null);
});

Deno.test('only a primary reminder for the right run covers a gap, and a missing alert takes priority', () => {
  const early = inHours(19);
  const late = inHours(43);
  const registrations = withFallbackDates(RING, [new Date(late), new Date(early)]);
  const primary = { ...NOTIFICATION[0], identifier: 'checkpoint:wake:r3:primary:' + early };
  const both = [...registrations, primary, { ...primary, kind: 'readiness' as const }];
  assertEquals(getNextFallback(both, true, NOW), { date: late, hasReminder: false });
  assertEquals(getNextFallback(both, false, NOW), { date: early, hasReminder: false });
  const fallback = getNextFallback([...both, { ...primary, identifier: 'checkpoint:wake:r3:primary:' + late }], true, NOW);
  assertEquals(fallback, { date: early, hasReminder: true });
  assertEquals(getReachWarning([
    { id: 'wake', label: 'Wake up', attention: 'alarm', fallback },
    { id: 'gym', label: 'Gym', attention: 'alarm', fallback: { date: late, hasReminder: false } },
  ], true), { kind: 'later-run', id: 'gym', label: 'Gym', date: late, hasReminder: false, notificationsOff: false });
  assertEquals(getReachWarning([{ id: 'gym', label: 'Gym', attention: 'reminder', fallback }], true), null);
});

Deno.test('a failed alarm with no reminder is visible even with notifications allowed', () => {
  assertEquals(getReachWarning([{ id: 'gym', label: 'Gym', attention: 'not-set' }], true), { kind: 'not-set', id: 'gym', label: 'Gym', notificationsOff: false });
  assertEquals(describeFallback('not-set', { label: 'Wake up', time: '07:00' }),
    '“Wake up” is an alarm at 07:00. Leave at least 16 minutes between alarms. No reminder is set.');
});
