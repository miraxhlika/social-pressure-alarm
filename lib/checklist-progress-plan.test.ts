import {
  ChecklistRun,
  getCheckedItemIds,
  parseChecklistProgress,
  withCheckedItemIds,
} from './checklist-progress-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const now = new Date('2026-12-13T07:02:00.000Z').getTime();
const run: ChecklistRun = {
  id: 'morning',
  scheduledFor: '2026-12-13T07:00:00.000Z',
  gracePeriodSeconds: 600,
  checklistItems: [
    { id: 'water', label: 'Drink water' },
    { id: 'curtains', label: 'Open curtains' },
  ],
};

Deno.test('ticks survive leaving and reopening the same run', () => {
  const saved = JSON.stringify(withCheckedItemIds({}, run, ['water'], now));

  assertEquals(getCheckedItemIds(parseChecklistProgress(saved), run), ['water']);
  // The same moment written the way the server returns it.
  assertEquals(
    getCheckedItemIds(parseChecklistProgress(saved), { ...run, scheduledFor: '2026-12-13T07:00:00+00:00' }),
    ['water']
  );
});

Deno.test('another run of the checkpoint starts with nothing ticked', () => {
  const store = withCheckedItemIds({}, run, ['water'], now);
  assertEquals(getCheckedItemIds(store, { ...run, scheduledFor: '2026-12-14T07:00:00.000Z' }), []);
});

Deno.test('a ticked item that was removed from the checklist is ignored', () => {
  const store = withCheckedItemIds({}, run, ['water', 'curtains'], now);
  assertEquals(
    getCheckedItemIds(store, { ...run, checklistItems: [{ id: 'curtains', label: 'Open curtains' }] }),
    ['curtains']
  );
});

Deno.test('runs whose window has closed are forgotten on the next save', () => {
  const store = withCheckedItemIds({}, run, ['water'], now);
  const nextRun = { ...run, id: 'evening', scheduledFor: '2026-12-13T19:00:00.000Z' };
  const nextStore = withCheckedItemIds(store, nextRun, [], now + 12 * 60 * 60 * 1000);

  assertEquals(Object.keys(nextStore), ['evening::2026-12-13T19:00:00.000Z']);
});

Deno.test('unreadable saved data counts as no ticks', () => {
  assertEquals(parseChecklistProgress(null), {});
  assertEquals(parseChecklistProgress('not json'), {});
  assertEquals(parseChecklistProgress('{"run":{"itemIds":"water"},"other":null}'), {});
});
