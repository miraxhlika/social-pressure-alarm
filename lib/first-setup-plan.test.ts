import { MAX_CHECKPOINT_NAME_LENGTH } from '../types/alarm.ts';
import {
  buildFirstAlarm,
  EMPTY_FIRST_SETUP,
  getFirstReminder,
  getFullFormParams,
  getOnboardingGate,
  getReminderDayLabel,
  getRoutineStartTime,
  readOnboardingStep,
  readPrefillRepeatDays,
  readPrefillTime,
  resolveFirstSetup,
  toggleDay,
  type FirstSetupDraft,
  withUpcomingRun,
} from './first-setup-plan.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

// 18 December 2026 is a Friday. Local time, because the phone's clock decides.
function december(day: number, hour: number, minute = 0) {
  return new Date(2026, 11, day, hour, minute);
}

const NOON = december(18, 12);
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const WORK_DAYS = [1, 2, 3, 4, 5];

function build(draft: Partial<FirstSetupDraft>, now = NOON) {
  return buildFirstAlarm(resolveFirstSetup({ ...EMPTY_FIRST_SETUP, ...draft }, now), { id: 'first', now });
}

Deno.test('time and days follow the routine until someone picks their own', () => {
  const wakeUp = resolveFirstSetup(EMPTY_FIRST_SETUP, NOON);
  assertEquals([wakeUp.time, wakeUp.days], [{ hour: 7, minute: 0 }, WORK_DAYS]);

  const workout = resolveFirstSetup({ ...EMPTY_FIRST_SETUP, useCaseType: 'workout' }, NOON);
  assertEquals([workout.time, workout.days], [{ hour: 18, minute: 0 }, EVERY_DAY]);

  const ownTime = resolveFirstSetup(
    { ...EMPTY_FIRST_SETUP, time: { hour: 5, minute: 45 }, useCaseType: 'workout' },
    NOON
  );
  assertEquals([ownTime.time, ownTime.days], [{ hour: 5, minute: 45 }, EVERY_DAY]);

  const ownDays = resolveFirstSetup({ ...EMPTY_FIRST_SETUP, days: [2], useCaseType: 'workout' }, NOON);
  assertEquals([ownDays.time, ownDays.days], [{ hour: 18, minute: 0 }, [2]]);
});

Deno.test('each routine starts at its own time', () => {
  assertEquals(getRoutineStartTime('leave_home', NOON), { hour: 8, minute: 0 });
  assertEquals(getRoutineStartTime('study_start', NOON), { hour: 9, minute: 0 });
  assertEquals(getRoutineStartTime('custom', december(18, 12, 20)), { hour: 13, minute: 0 });
});

Deno.test('picked days are saved as the matching schedule', () => {
  assertEquals(build({ days: [5, 4, 3, 2, 1] }).repeatSchedule, 'weekdays');
  assertEquals(build({ days: [1, 2, 3, 4, 5, 6, 0] }).repeatSchedule, 'daily');

  const custom = build({ days: [5, 1, 3] });
  assertEquals([custom.repeatSchedule, custom.repeatDays], ['custom', [1, 3, 5]]);
});

Deno.test('the last day can’t be turned off', () => {
  assertEquals(toggleDay([1, 3], 3), [1]);
  assertEquals(toggleDay([1], 1), [1]);
  assertEquals(toggleDay([1], 0), [0, 1]);
});

Deno.test('the first reminder lands on the next chosen day', () => {
  const wakeUp = resolveFirstSetup(EMPTY_FIRST_SETUP, NOON);
  assertEquals(getFirstReminder(wakeUp, december(18, 23)).getTime(), december(21, 7).getTime());

  const workout = resolveFirstSetup({ ...EMPTY_FIRST_SETUP, useCaseType: 'workout' }, NOON);
  assertEquals(getFirstReminder(workout, december(18, 17)).getTime(), december(18, 18).getTime());
  assertEquals(getFirstReminder(workout, december(18, 18)).getTime(), december(19, 18).getTime());
});

Deno.test('something else late in the evening starts at midnight', () => {
  const now = december(18, 23, 30);
  const setup = resolveFirstSetup({ ...EMPTY_FIRST_SETUP, useCaseType: 'custom' }, now);
  assertEquals(setup.time, { hour: 0, minute: 0 });
  assertEquals(getFirstReminder(setup, now).getTime(), december(19, 0).getTime());
});

Deno.test('the preview names the day', () => {
  assertEquals(getReminderDayLabel(december(18, 18), NOON), 'today');
  assertEquals(getReminderDayLabel(december(19, 7), NOON), 'tomorrow');
  assertEquals(getReminderDayLabel(december(21, 7), NOON), 'on Monday');
  assertEquals(getReminderDayLabel(december(25, 7), NOON), 'next Friday');
});

Deno.test('a checkpoint always has a name that fits', () => {
  assertEquals(build({ useCaseType: 'custom', name: '   ' }).label, 'My checkpoint');
  assertEquals(build({ useCaseType: 'custom', name: ' Vitamins ' }).label, 'Vitamins');
  assertEquals(build({ useCaseType: 'custom', name: 'a'.repeat(200) }).label.length, MAX_CHECKPOINT_NAME_LENGTH);
  // A name typed for something else isn't used once a routine is chosen.
  assertEquals(build({ useCaseType: 'leave_home', name: 'Vitamins' }).label, 'Leave home');
});

Deno.test('waking up is saved without a code to scan', () => {
  const alarm = build({});
  assertEquals(
    [alarm.id, alarm.completionMethod, alarm.expectedQrPayload, alarm.gracePeriodSeconds, alarm.isActive],
    ['first', 'confirm', '', 600, true]
  );
  assertEquals(alarm.scheduledFor, december(21, 7).toISOString());
  assertEquals([alarm.notificationIds, alarm.isPracticeRun], [undefined, undefined]);
});

Deno.test('waking up is proven by walking where the phone can count steps', () => {
  const getProofMethod = (useCaseType: FirstSetupDraft['useCaseType'], canWalk: boolean) => {
    const setup = resolveFirstSetup({ ...EMPTY_FIRST_SETUP, useCaseType }, NOON, { canWalk });
    const alarm = buildFirstAlarm(setup, { id: 'first', now: NOON });
    return [alarm.completionMethod, alarm.proofMethod];
  };

  assertEquals(getProofMethod('wake_up', true), ['confirm', 'walk']);
  assertEquals(getProofMethod('wake_up', false), ['confirm', 'confirm']);
  assertEquals(getProofMethod('leave_home', true), ['confirm', 'confirm']);
});

Deno.test('a run that passed while the prompt was open moves on', () => {
  const alarm = build({ useCaseType: 'workout' }, december(18, 17, 59));
  assertEquals(withUpcomingRun(alarm, december(18, 17, 59)).scheduledFor, december(18, 18).toISOString());
  assertEquals(withUpcomingRun(alarm, december(18, 18, 1)).scheduledFor, december(19, 18).toISOString());
});

Deno.test('steps saved by older versions still open', () => {
  assertEquals(
    ['welcome', 'how', 'permissions', 'setup', 'other', null].map(readOnboardingStep),
    ['welcome', 'setup', 'setup', 'setup', 'welcome', 'welcome']
  );
});

Deno.test('the full form gets every choice', () => {
  const params = getFullFormParams(
    { name: ' Vitamins ', useCaseType: 'custom', time: { hour: 7, minute: 30 }, days: [5, 1, 3], attention: null },
    NOON
  );
  assertEquals(params, {
    onboardingMode: 'first_setup',
    prefillLabel: 'Vitamins',
    prefillRepeatDays: '1,3,5',
    prefillTime: '07:30',
    prefillUseCaseType: 'custom',
  });
  assertEquals(readPrefillTime(params.prefillTime), { hour: 7, minute: 30 });
  assertEquals(readPrefillRepeatDays(params.prefillRepeatDays), [1, 3, 5]);
  assertEquals(getFullFormParams({ ...EMPTY_FIRST_SETUP, useCaseType: 'custom' }, NOON).prefillLabel, '');
  assertEquals(getFullFormParams(EMPTY_FIRST_SETUP, NOON).prefillLabel, 'Wake up');
});

Deno.test('waking up starts as an alarm, and studying as a reminder', () => {
  const attentionOf = (draft: Partial<FirstSetupDraft>, canChooseAttention = true) =>
    resolveFirstSetup({ ...EMPTY_FIRST_SETUP, ...draft }, NOON, { canChooseAttention }).attention;

  assertEquals([attentionOf({}), attentionOf({ useCaseType: 'study_start' })], ['alarm', 'reminder']);
  // Picked by hand, so another routine doesn't change it.
  assertEquals(attentionOf({ attention: 'alarm', useCaseType: 'study_start' }), 'alarm');
  assertEquals(attentionOf({ attention: 'reminder' }), 'reminder');
  // Nobody was asked on this phone.
  assertEquals(attentionOf({}, false), undefined);
});

Deno.test('the choice is saved, and only a picked one is passed to the full form', () => {
  const setup = resolveFirstSetup(EMPTY_FIRST_SETUP, NOON, { canChooseAttention: true });
  assertEquals(buildFirstAlarm(setup, { id: 'first', now: NOON }).attention, 'alarm');
  assertEquals(build({}).attention, undefined);

  assertEquals(getFullFormParams(EMPTY_FIRST_SETUP, NOON).prefillAttention, undefined);
  assertEquals(getFullFormParams({ ...EMPTY_FIRST_SETUP, attention: 'reminder' }, NOON).prefillAttention, 'reminder');
});

Deno.test('a broken link can’t set a time or days', () => {
  assertEquals(['24:00', '7:30', '07:60', '', undefined].map(readPrefillTime), [null, null, null, null, null]);
  assertEquals(['', '7', '1,,3', 'a', undefined].map(readPrefillRepeatDays), [null, null, null, null, null]);
  assertEquals(readPrefillRepeatDays('3,1,3'), [1, 3]);
});

Deno.test('unfinished setup opens first, and never again once a checkpoint exists', () => {
  const gate = (status: Parameters<typeof getOnboardingGate>[0]['status'], rootSegment: string, hasExistingUsage = false) =>
    getOnboardingGate({ hasExistingUsage, rootSegment, status });

  assertEquals([gate('pending', '(tabs)'), gate('active', '(tabs)')], ['open', 'open']);
  // Closed while the notification prompt was open.
  assertEquals([gate('pending', '(tabs)', true), gate('active', '(tabs)', true)], ['complete', 'complete']);
  // Still choosing, signing in, or in the full form.
  assertEquals(
    ['onboarding', 'sync', 'create'].flatMap((segment) => [gate('active', segment), gate('active', segment, true)]),
    Array(6).fill('stay')
  );
  assertEquals([gate('pending', 'onboarding'), gate('pending', 'create')], ['stay', 'open']);
  assertEquals([gate('completed', '(tabs)'), gate('skipped', '(tabs)')], ['stay', 'stay']);
});
