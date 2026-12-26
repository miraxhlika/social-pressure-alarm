import { applyTagTap, getTagCheckIn, normalizeTagId, TAG_ID_PREFIX, type TagLink } from './checkpoint-tag-plan';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const FRIDGE = `${TAG_ID_PREFIX}${'a1'.repeat(32)}`;
const DOOR = `${TAG_ID_PREFIX}${'b2'.repeat(32)}`;

Deno.test('only a hash is accepted as a tag', () => {
  assertEquals([normalizeTagId(FRIDGE), normalizeTagId(` ${FRIDGE} `)], [FRIDGE, FRIDGE]);
  for (const value of ['04A2B91C5F6180', FRIDGE.slice(0, -1), FRIDGE.toUpperCase(), '', null, 7]) {
    assertEquals(normalizeTagId(value), undefined);
  }
});

Deno.test('a tag is saved after the same one was tapped twice', () => {
  const once = applyTagTap({}, { status: 'read', tagId: FRIDGE });
  assertEquals(once, { firstTagId: FRIDGE });
  assertEquals(applyTagTap(once, { status: 'read', tagId: FRIDGE }), { tagId: FRIDGE });

  const mixedUp = applyTagTap(once, { status: 'read', tagId: DOOR });
  assertEquals([mixedUp.tagId, mixedUp.firstTagId, Boolean(mixedUp.problem)], [undefined, undefined, true]);
});

Deno.test('a problem keeps the first tap, and closing the sheet says nothing', () => {
  const once: TagLink = { firstTagId: FRIDGE };

  for (const status of ['random', 'timed-out', 'busy', 'failed'] as const) {
    const next = applyTagTap(once, { status });
    assertEquals([next.firstTagId, next.tagId, Boolean(next.problem)], [FRIDGE, undefined, true]);
    assertEquals(applyTagTap(next, { status: 'cancelled' }), once);
  }
});

Deno.test('only the saved tag checks in', () => {
  assertEquals(getTagCheckIn({ status: 'read', tagId: FRIDGE }, FRIDGE), { isMatch: true, needsButton: false });

  const wrong = getTagCheckIn({ status: 'read', tagId: DOOR }, FRIDGE);
  assertEquals([wrong.isMatch, wrong.needsButton, Boolean(wrong.problem)], [false, false, true]);
  assertEquals(getTagCheckIn({ status: 'cancelled' }, FRIDGE), { isMatch: false, needsButton: false });
});

Deno.test('the button only comes when tags can’t be read at all', () => {
  for (const status of ['random', 'cancelled', 'timed-out', 'busy'] as const) {
    assertEquals(getTagCheckIn({ status }, FRIDGE).needsButton, false);
  }
  assertEquals(getTagCheckIn({ status: 'failed' }, FRIDGE).needsButton, true);
});

Deno.test('the app, the native reader and the database agree on what a saved tag looks like', async () => {
  const swift = await Deno.readTextFile('modules/checkpoint-tag/ios/TagIdentity.swift');
  const sql = await Deno.readTextFile('supabase/migrations/20261228090000_checkpoint_proof_method.sql');
  assertEquals(/static let prefix = "([^"]+)"/.exec(swift)?.[1], TAG_ID_PREFIX);
  assertEquals(sql.includes(`'^${TAG_ID_PREFIX}[0-9a-f]{64}$'`), true);
});
