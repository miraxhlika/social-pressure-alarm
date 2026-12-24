import {
  REPORT_REASONS,
  getBlockCircleEffect,
  getCircleRunner,
  getServerMessage,
  mapBlockedPerson,
  trimReportDetails,
} from './safety-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('the block text says what happens to the circle, depending on who runs it', () => {
  const describe = (circle: Parameters<typeof getCircleRunner>[0]) =>
    getBlockCircleEffect('Sam', 'Morning crew', getCircleRunner(circle, 'sam'));

  assertEquals(
    describe({ myRole: 'owner', ownerId: 'me' }),
    'Sam is removed from Morning crew, and its invite code changes.'
  );
  assertEquals(describe({ myRole: 'member', ownerId: 'sam' }), 'You leave Morning crew, because Sam runs it.');
  assertEquals(describe({ myRole: 'member', ownerId: 'cleo' }), 'You both stay in Morning crew with the others.');

  // A circle joined a moment ago has no owner yet, so the text doesn't claim to know.
  const unsure = 'If Sam runs Morning crew, you leave it. Otherwise you both stay.';
  assertEquals(describe({ myRole: 'member' }), unsure);
  assertEquals(describe(undefined), unsure);
});

Deno.test('only our own database errors are shown as they are', () => {
  const raised = 'You blocked the person who runs this circle. Unblock them in Settings to join.';
  assertEquals(getServerMessage({ code: 'P0001', message: raised, details: null, hint: null }), raised);
  assertEquals(getServerMessage({ code: 'PGRST202', message: 'Could not find the function' }), null);
  assertEquals(getServerMessage({ code: '', message: 'TypeError: Network request failed' }), null);
  assertEquals(getServerMessage({ code: 'P0001', message: '' }), null);
  assertEquals(getServerMessage(new Error('Boom')), null);
  assertEquals(getServerMessage(null), null);
  assertEquals(getServerMessage('Boom'), null);
});

Deno.test('the reasons match the ones the database accepts', async () => {
  const sql = await Deno.readTextFile('supabase/migrations/20261225100000_block_and_report.sql');
  const accepted = sql.match(/check \(reason in \(([^)]*)\)\)/)?.[1].match(/\w+/g);
  assertEquals(accepted?.sort(), REPORT_REASONS.map((reason) => reason.key as string).sort());
});

Deno.test('details are trimmed to what the database accepts', () => {
  assertEquals(trimReportDetails('  Rude name \n'), 'Rude name');
  assertEquals(trimReportDetails(' \n '), null);
  assertEquals(trimReportDetails('a'.repeat(600))?.length, 500);
});

Deno.test('a blocked person is read from the server’s row', () => {
  const row = { user_id: 'sam', display_name: 'Sam', handle: '', blocked_at: '2026-12-24T07:00:00Z' };
  assertEquals(mapBlockedPerson({ ...row, shared_circle_ids: ['crew'] }).sharedCircleIds, ['crew']);
  assertEquals(mapBlockedPerson({ ...row, shared_circle_ids: null }), {
    id: 'sam',
    displayName: 'Sam',
    handle: '',
    blockedAt: '2026-12-24T07:00:00Z',
    sharedCircleIds: [],
  });
});
