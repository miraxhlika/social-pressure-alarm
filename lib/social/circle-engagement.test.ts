import {
  EventReactionState,
  applyCheerToggle,
  computeCircleStreak,
  createEmptyReactionSummary,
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

Deno.test('circle streak counts consecutive clean days including today', () => {
  assertEquals(computeCircleStreak([cleared(0), cleared(1), cleared(1, 18), cleared(2)], NOW), 3);
});

Deno.test('no activity yet today keeps yesterday’s run alive', () => {
  assertEquals(computeCircleStreak([cleared(1), cleared(2)], NOW), 2);
});

Deno.test('a miss today zeroes the streak; a miss earlier ends the run there', () => {
  assertEquals(computeCircleStreak([cleared(0), missed(0, 10), cleared(1)], NOW), 0);
  assertEquals(computeCircleStreak([cleared(0), cleared(1), missed(2), cleared(2), cleared(3)], NOW), 2);
});

Deno.test('a quiet day breaks the streak', () => {
  assertEquals(computeCircleStreak([cleared(0), cleared(2), cleared(3)], NOW), 1);
  assertEquals(computeCircleStreak([], NOW), 0);
});

Deno.test('the streak walks across month boundaries', () => {
  const now = new Date(2026, 11, 2, 12, 0, 0);
  const items = [0, 1, 2, 3].map((daysAgo) => ({
    outcome: 'confirmed' as const,
    resolvedAt: new Date(2026, 11, 2 - daysAgo, 8, 0, 0).toISOString(),
  }));
  assertEquals(computeCircleStreak(items, now), 4);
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
