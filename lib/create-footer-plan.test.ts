import { getFirstRunCopy, getFooter, getSaveHelper } from './create-footer-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const NOW = new Date(2026, 11, 26, 10, 20).getTime();
const HELPER = { asksForSteps: false, firstRunCopy: 'First alarm tomorrow at 7:00', isAlarmChosen: true, reach: 'alarm' } as const;
const FORM = {
  activeStep: 1,
  canSave: true,
  isAlarmChosen: false,
  isReadingTag: false,
  isTag: false,
  notifications: 'granted',
  reach: 'reminder',
  saveHelper: 'First reminder today at 11:00',
  saveLabel: 'Save checkpoint',
  tagTaps: 0,
} as const;

Deno.test('the first run is named after what will really happen', () => {
  const firstRun = new Date(2026, 11, 27, 7, 0);
  assertEquals(getFirstRunCopy({ firstRun, formattedTime: '7:00', reach: 'alarm' }, NOW), 'First alarm tomorrow at 7:00');
  assertEquals(getFirstRunCopy({ firstRun, formattedTime: '7:00', reach: 'reminder' }, NOW), 'First reminder tomorrow at 7:00');
  assertEquals(getFirstRunCopy({ firstRun: new Date(NOW), formattedTime: '10:20', reach: 'alarm' }, NOW), '');
  assertEquals(getFirstRunCopy({ firstRun: null, formattedTime: '7:00', reach: 'alarm' }, NOW), '');
});

Deno.test('a question from iOS is announced before it comes', () => {
  assertEquals(getSaveHelper(HELPER), 'First alarm tomorrow at 7:00');
  assertEquals(getSaveHelper({ ...HELPER, asksForSteps: true }), 'You’ll be asked to allow step counting when you save.');
  assertEquals(
    getSaveHelper({ ...HELPER, asksForSteps: true, reach: 'ask-alarms' }),
    'You’ll be asked to allow alarms and step counting when you save.'
  );
  assertEquals(
    getSaveHelper({ ...HELPER, reach: 'ask-notifications' }),
    'You’ll be asked to allow notifications when you save.'
  );
  assertEquals(getSaveHelper({ ...HELPER, reach: 'nothing' }), 'Alarms and notifications are off. You can still save.');
  assertEquals(
    getSaveHelper({ ...HELPER, isAlarmChosen: false, reach: 'nothing' }),
    'Allow notifications to save a reminder.'
  );
});

Deno.test('the button saves as soon as nothing has to be linked, on either step', () => {
  for (const activeStep of [1, 2] as const) {
    assertEquals(getFooter({ ...FORM, activeStep }), {
      action: 'save',
      helper: 'First reminder today at 11:00',
      label: 'Save checkpoint',
    });
  }
});

Deno.test('a reminder that nobody would notice opens Settings, an alarm still saves', () => {
  assertEquals(getFooter({ ...FORM, reach: 'nothing' }).action, 'open-settings');
  assertEquals(getFooter({ ...FORM, isAlarmChosen: true, reach: 'nothing' }).action, 'save');
});

Deno.test('quiet notifications are mentioned instead of the first run', () => {
  assertEquals(
    getFooter({ ...FORM, notifications: 'provisional' }).helper,
    'Notifications are delivered quietly. Enable alerts in Settings for sound.'
  );
});

Deno.test('a missing code or tag comes first', () => {
  const missing = { ...FORM, canSave: false };
  assertEquals(getFooter(missing), { action: 'go-to-link', helper: '', label: 'Link a proof code' });
  assertEquals(getFooter({ ...missing, isTag: true, reach: 'ask-alarms' }), {
    action: 'go-to-link',
    helper: 'Link your tag next. We’ll ask about alarms when you save.',
    label: 'Link a tag',
  });
  assertEquals(
    getFooter({ ...missing, reach: 'ask-notifications' }).helper,
    'Choose a code next. We’ll ask about notifications when you save.'
  );
  // Also when a reminder could not be saved yet.
  assertEquals(getFooter({ ...missing, activeStep: 2, reach: 'nothing' }).action, 'scan-code');
});

Deno.test('linking a tag says which tap it waits for', () => {
  const tag = { ...FORM, activeStep: 2, canSave: false, isTag: true } as const;
  assertEquals(getFooter(tag).label, 'Tap your tag');
  assertEquals(getFooter({ ...tag, tagTaps: 1 }).label, 'Tap it again');
  assertEquals(getFooter({ ...tag, isReadingTag: true, tagTaps: 1 }).label, 'Waiting for your tag');
  assertEquals(getFooter(tag).action, 'tap-tag');
});
