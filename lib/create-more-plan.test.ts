import { getMoreChanges, getMoreSubtitle, isMoreField } from './create-more-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const USUAL: Parameters<typeof getMoreChanges>[0] = {
  attention: 'alarm',
  canChooseAttention: true,
  checklistCount: 0,
  hasNotes: false,
  label: 'Wake up',
  place: '',
  soundLabel: null,
  stillUpMinutes: 0,
  suggestedWindowSeconds: 600,
  useCaseType: 'wake_up',
  windowSeconds: 600,
};

Deno.test('the usual settings of a routine are nothing to mention', () => {
  assertEquals(getMoreChanges(USUAL), []);
  assertEquals(
    getMoreChanges({ ...USUAL, attention: 'reminder', label: 'Piano', suggestedWindowSeconds: 300, useCaseType: 'custom', windowSeconds: 300 }),
    []
  );
  // Choosing an alarm makes a short window longer by itself.
  assertEquals(getMoreChanges({ ...USUAL, suggestedWindowSeconds: 120, windowSeconds: 300 }), []);
});

Deno.test('everything that was changed is named, in the order of the rows', () => {
  assertEquals(
    getMoreChanges({
      ...USUAL,
      attention: 'reminder',
      checklistCount: 3,
      hasNotes: true,
      label: 'Up you get',
      place: ' Mailbox ',
      soundLabel: 'Sunrise Pulse',
      stillUpMinutes: 5,
      windowSeconds: 90,
    }),
    ['Reminder', 'Still up after 5 min', '1m 30s to check in', '3 to tick off', 'Wake up', 'Sunrise Pulse', 'Mailbox', 'Notes']
  );
});

Deno.test('a phone that can’t ring doesn’t mention the choice', () => {
  assertEquals(getMoreChanges({ ...USUAL, attention: 'reminder', canChooseAttention: false }), []);
});

Deno.test('the subtitle names the changes, or else what is there', () => {
  assertEquals(getMoreSubtitle(['Reminder', 'Notes'], true), 'Reminder · Notes');
  assertEquals(getMoreSubtitle([], true).startsWith('Alarm, time to check in'), true);
  assertEquals(getMoreSubtitle([], false).startsWith('Time to check in'), true);
});

Deno.test('the five fields on the form are not under More', () => {
  assertEquals(['window', 'notes', 'completion', 'sharing', 'name'].map(isMoreField), [true, true, false, false, false]);
});
