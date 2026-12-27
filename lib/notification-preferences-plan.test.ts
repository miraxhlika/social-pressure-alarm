import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NEW_USER_NOTIFICATION_PREFERENCES,
  getReminderSummary,
  isReminderSwitchedOn,
  resolveNotificationPreferences,
} from './notification-preferences-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const NEW_USER_SINCE = '2026-12-24T09:00:00.000Z';
const NEW_ACCOUNT = '2026-12-24T09:20:00.000Z';
const OLD_ACCOUNT = '2026-03-01T09:00:00.000Z';

type Input = Parameters<typeof resolveNotificationPreferences>[0];

function resolve(overrides: Partial<Input>) {
  return resolveNotificationPreferences({
    scoped: null,
    guest: null,
    newUserSince: NEW_USER_SINCE,
    accountCreatedAt: null,
    ...overrides,
  });
}

Deno.test('only the last call differs for new people', () => {
  assertEquals(NEW_USER_NOTIFICATION_PREFERENCES, {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    urgencyRemindersEnabled: true,
  });
  assertEquals(DEFAULT_NOTIFICATION_PREFERENCES.urgencyRemindersEnabled, false);
});

Deno.test('a saved choice wins over being new', () => {
  const off = JSON.stringify(DEFAULT_NOTIFICATION_PREFERENCES);
  const on = JSON.stringify({ ...DEFAULT_NOTIFICATION_PREFERENCES, urgencyRemindersEnabled: true });

  assertEquals(resolve({ scoped: off }).urgencyRemindersEnabled, false);
  assertEquals(resolve({ scoped: off, guest: on, accountCreatedAt: NEW_ACCOUNT }).urgencyRemindersEnabled, false);
  assertEquals(resolve({ scoped: on, newUserSince: null }).urgencyRemindersEnabled, true);
});

Deno.test('a partial or corrupt saved choice leaves the last call off', () => {
  assertEquals(resolve({ scoped: '{"weeklyReviewRemindersEnabled":true}' }), {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    weeklyReviewRemindersEnabled: true,
  });

  for (const scoped of ['', 'not json', 'null', '[]', '{"urgencyRemindersEnabled":"yes"}']) {
    assertEquals(resolve({ scoped }), DEFAULT_NOTIFICATION_PREFERENCES);
  }
});

Deno.test('the bedtime check is on for everybody until they switch it off', () => {
  // Saved before the check existed.
  const { bedtimeCheckEnabled: _, ...before } = DEFAULT_NOTIFICATION_PREFERENCES;

  assertEquals(resolve({}).bedtimeCheckEnabled, true);
  assertEquals(resolve({ newUserSince: null }).bedtimeCheckEnabled, true);
  assertEquals(resolve({ scoped: JSON.stringify(before) }).bedtimeCheckEnabled, true);
  assertEquals(resolve({ scoped: JSON.stringify({ ...before, bedtimeCheckEnabled: false }) }).bedtimeCheckEnabled, false);
});

Deno.test('someone who had the app before keeps the last call off', () => {
  assertEquals(resolve({ newUserSince: null }), DEFAULT_NOTIFICATION_PREFERENCES);
  assertEquals(resolve({ newUserSince: 'not a date' }), DEFAULT_NOTIFICATION_PREFERENCES);
  assertEquals(resolve({ newUserSince: null, accountCreatedAt: NEW_ACCOUNT }), DEFAULT_NOTIFICATION_PREFERENCES);
});

Deno.test('someone new gets the last call before signing in', () => {
  assertEquals(resolve({}), NEW_USER_NOTIFICATION_PREFERENCES);
});

Deno.test('a new account takes over the choice made while signed out', () => {
  const guest = JSON.stringify({ ...DEFAULT_NOTIFICATION_PREFERENCES, soundId: 'crisp-beacon' });

  assertEquals(resolve({ accountCreatedAt: NEW_ACCOUNT }), NEW_USER_NOTIFICATION_PREFERENCES);
  assertEquals(resolve({ accountCreatedAt: NEW_ACCOUNT, guest }), {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    soundId: 'crisp-beacon',
  });
  assertEquals(resolve({ accountCreatedAt: NEW_ACCOUNT, guest: 'not json' }), DEFAULT_NOTIFICATION_PREFERENCES);
});

Deno.test('an account made just before the first open still counts as new, because clocks differ', () => {
  const minutesBefore = (minutes: number) =>
    new Date(Date.parse(NEW_USER_SINCE) - minutes * 60_000).toISOString();

  assertEquals(resolve({ accountCreatedAt: minutesBefore(5) }), NEW_USER_NOTIFICATION_PREFERENCES);
  assertEquals(resolve({ accountCreatedAt: minutesBefore(10) }), NEW_USER_NOTIFICATION_PREFERENCES);
  assertEquals(resolve({ accountCreatedAt: minutesBefore(11) }), DEFAULT_NOTIFICATION_PREFERENCES);
});

Deno.test('an older account on a new phone keeps the last call off, whatever was chosen signed out', () => {
  const guest = JSON.stringify(NEW_USER_NOTIFICATION_PREFERENCES);

  assertEquals(resolve({ accountCreatedAt: OLD_ACCOUNT }), DEFAULT_NOTIFICATION_PREFERENCES);
  assertEquals(resolve({ accountCreatedAt: OLD_ACCOUNT, guest }), DEFAULT_NOTIFICATION_PREFERENCES);
  assertEquals(resolve({ accountCreatedAt: '' }), DEFAULT_NOTIFICATION_PREFERENCES);
});

Deno.test('Settings names the sound and the extras that are on', () => {
  const base = DEFAULT_NOTIFICATION_PREFERENCES;

  assertEquals(getReminderSummary(base), 'Glacial Chime · No extra reminders');
  assertEquals(getReminderSummary(NEW_USER_NOTIFICATION_PREFERENCES), 'Glacial Chime · Last call on');
  assertEquals(
    getReminderSummary({ ...base, urgencyRemindersEnabled: true, weeklyReviewRemindersEnabled: true }),
    'Glacial Chime · Last call and weekly review on'
  );
  assertEquals(
    getReminderSummary({
      ...base,
      urgencyRemindersEnabled: true,
      eveningReadinessRemindersEnabled: true,
      weeklyReviewRemindersEnabled: true,
    }),
    'Glacial Chime · Last call, evening prep and weekly review on'
  );
});

Deno.test('only switching a reminder on asks for notifications', () => {
  const saved = NEW_USER_NOTIFICATION_PREFERENCES;
  assertEquals(isReminderSwitchedOn({ ...saved, weeklyReviewRemindersEnabled: true }, saved), true);
  assertEquals(isReminderSwitchedOn({ ...saved, urgencyRemindersEnabled: false }, saved), false);
  assertEquals(isReminderSwitchedOn({ ...saved, soundId: 'default' }, saved), false);
});
