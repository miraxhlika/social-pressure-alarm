import {
  EventReactionState,
  applyCheerToggle,
  createEmptyReactionSummary,
  formatCircleDays,
  summarizeEventReactions,
} from './circle-engagement.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

// Local-time noon keeps these tests stable across the host timezone.
const NOW = new Date(2026, 10, 29, 12, 0, 0);

function localDay(daysAgo: number, hour = 9) {
  return new Date(2026, 10, 29 - daysAgo, hour, 0, 0).toISOString();
}

function cleared(daysAgo: number, hour?: number) {
  return { outcome: 'confirmed' as const, resolvedAt: localDay(daysAgo, hour) };
}

function missed(daysAgo: number, hour?: number) {
  return { outcome: 'missed' as const, resolvedAt: localDay(daysAgo, hour) };
}

Deno.test('a circle day is kept when nobody missed, and quiet days are left out', () => {
  assertEquals(formatCircleDays([cleared(0), cleared(1), cleared(1, 18), cleared(3)], NOW), '3 of 3 days');
  assertEquals(formatCircleDays([cleared(0), missed(1, 10), cleared(1), cleared(2)], NOW), '2 of 3 days');
  // The week before is not part of it.
  assertEquals(formatCircleDays([cleared(0), cleared(6), missed(7), cleared(8)], NOW), '2 of 2 days');
});

Deno.test('a run belongs to the day it was due, as in a person’s own week', () => {
  const lateMiss = { outcome: 'missed' as const, scheduledFor: localDay(1, 23), resolvedAt: localDay(0, 0) };
  assertEquals(formatCircleDays([cleared(0), cleared(2), lateMiss], NOW), '2 of 3 days');
});

Deno.test('a low number is not shown, because it would only point at whoever missed', () => {
  assertEquals(formatCircleDays([], NOW), null);
  assertEquals(formatCircleDays([missed(0), missed(1), cleared(2)], NOW), null);
});

Deno.test('nothing is said about a week that is only partly loaded', () => {
  const items = [cleared(0), cleared(1), cleared(2)];
  assertEquals(formatCircleDays(items, NOW, localDay(2)), null);
  assertEquals(formatCircleDays(items, NOW, localDay(6)), null);
  assertEquals(formatCircleDays(items, NOW, localDay(7)), '3 of 3 days');
});

Deno.test('reaction rows summarize per event and flag the viewer', () => {
  const summary = summarizeEventReactions(
    [
      { event_id: 'e1', actor_id: 'me', reaction_type: 'cheer' },
      { event_id: 'e1', actor_id: 'friend', reaction_type: 'fire' },
      { event_id: 'e2', actor_id: 'friend', reaction_type: 'cheer' },
      { event_id: 'e2', actor_id: 'other', reaction_type: 'bogus' },
    ],
    'me'
  );

  assertEquals(summary.get('e1'), {
    reactions: { total: 2, byType: { cheer: 1, fire: 1, proud: 0 } },
    viewerHasCheered: true,
    viewerReactionType: 'cheer',
  });
  assertEquals(summary.get('e2')?.reactions.total, 1);
  assertEquals(summary.get('e2')?.viewerHasCheered, false);
});

Deno.test('applyCheerToggle adds, removes, and swaps the viewer’s reaction', () => {
  const base: EventReactionState & { id: string } = {
    id: 'e1',
    reactions: createEmptyReactionSummary(),
    viewerHasCheered: false,
  };
  const cheered = applyCheerToggle(base, 'cheer');
  assertEquals(cheered.reactions.total, 1);
  assertEquals(cheered.viewerHasCheered, true);
  assertEquals(cheered.id, 'e1');

  const removed = applyCheerToggle(cheered, 'cheer');
  assertEquals(removed.reactions, createEmptyReactionSummary());
  assertEquals(removed.viewerHasCheered, false);

  const swapped = applyCheerToggle(cheered, 'fire');
  assertEquals(swapped.reactions, { total: 1, byType: { cheer: 0, fire: 1, proud: 0 } });
  assertEquals(swapped.viewerReactionType, 'fire');
});
