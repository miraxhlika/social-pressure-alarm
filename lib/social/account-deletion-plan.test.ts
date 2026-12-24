import { getKeysInScopes, readAccountDeletionAnswer, usesAppleSignIn } from './account-deletion-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function getError(body: unknown) {
  try {
    readAccountDeletionAnswer(body);
  } catch (error) {
    return error instanceof Error ? error.message : null;
  }

  return null;
}

Deno.test('Apple is recognised on a linked account, also when Google was used last', () => {
  assertEquals(usesAppleSignIn({ app_metadata: { provider: 'apple' } }), true);
  assertEquals(usesAppleSignIn({ app_metadata: { provider: 'google', providers: ['google', 'apple'] } }), true);
  assertEquals(usesAppleSignIn({ app_metadata: { provider: 'google', providers: ['google'] } }), false);
  assertEquals(usesAppleSignIn(null), false);
});

Deno.test('only a clear yes from the server counts as deleted', () => {
  assertEquals(readAccountDeletionAnswer({ deleted: true, appleLink: 'removed' }), {
    status: 'deleted',
    appleLinkKept: false,
  });
  assertEquals(readAccountDeletionAnswer({ deleted: true, appleLink: 'kept' }), {
    status: 'deleted',
    appleLinkKept: true,
  });

  for (const body of [null, undefined, '', {}, { deleted: 'true' }, { error: 'delete_failed' }, { message: 'x' }]) {
    assertEquals(getError(body)?.startsWith('Your account couldn’t be deleted.'), true);
  }
});

Deno.test('a problem with Apple can be passed over, an ended session cannot', () => {
  assertEquals(readAccountDeletionAnswer({ error: 'apple_failed' }), { status: 'apple_failed', wrongAccount: false });
  assertEquals(readAccountDeletionAnswer({ error: 'apple_needed' }), { status: 'apple_failed', wrongAccount: false });
  assertEquals(readAccountDeletionAnswer({ error: 'apple_wrong_account' }), {
    status: 'apple_failed',
    wrongAccount: true,
  });
  assertEquals(getError({ error: 'signed_out' })?.startsWith('Your session has ended.'), true);
});

Deno.test('only the given accounts are cleared from the phone', () => {
  const keys = [
    'social-pressure-alarm/store/user-1',
    'social-pressure-alarm/social/sync-meta/user-1',
    'social-pressure-alarm/store/guest',
    'social-pressure-alarm/store/user-2',
    'social-pressure-alarm/onboarding',
    'social-pressure-alarm/usage-sharing',
    'social-pressure-alarm/new-user-since',
    'sb-project-auth-token',
    'other/user-1',
  ];

  assertEquals(getKeysInScopes(keys, ['user-1', 'guest']), keys.slice(0, 3));
});
