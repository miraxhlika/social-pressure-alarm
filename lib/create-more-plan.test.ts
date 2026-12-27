import { getMoreChanges, isMoreField } from './create-more-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const USUAL: Parameters<typeof getMoreChanges>[0] = {
  attention: 'alarm',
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
    getMoreChanges({ ...USUAL, label: 'Piano', suggestedWindowSeconds: 300, useCaseType: 'custom', windowSeconds: 300 }),
    []
  );
  // Choosing an alarm makes a short window longer by itself.
  assertEquals(getMoreChanges({ ...USUAL, suggestedWindowSeconds: 120, windowSeconds: 300 }), []);
});

Deno.test('everything that was changed is named, in the order of the rows', () => {
  assertEquals(
    getMoreChanges({
      ...USUAL,
      checklistCount: 3,
      hasNotes: true,
      label: 'Up you get',
      place: ' Mailbox ',
      soundLabel: 'Sunrise Pulse',
      stillUpMinutes: 5,
      windowSeconds: 90,
    }),
    ['Still up after 5 min', '1m 30s to check in', '3 to tick off', 'Wake up', 'Sunrise Pulse', 'Mailbox', 'Notes']
  );
});

Deno.test('an alarm or a reminder is on the form, so More doesn’t repeat it', () => {
  assertEquals(getMoreChanges({ ...USUAL, attention: 'reminder' }), []);
});

Deno.test('what is on the form is not under More', () => {
  assertEquals(['window', 'notes', 'attention', 'days', 'completion', 'sharing', 'name'].map(isMoreField), [true, true, false, false, false, false, false]);
});
