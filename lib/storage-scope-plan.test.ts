import { getAuthStorageKey, readSavedSessionUserId } from './storage-scope-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function createSavedSession(userId: string, expiresAt: number) {
  return JSON.stringify({
    access_token: 'access',
    refresh_token: 'refresh',
    expires_at: expiresAt,
    token_type: 'bearer',
    user: { id: userId },
  });
}

Deno.test('an expired session that could not be renewed offline still names its account', () => {
  assertEquals(readSavedSessionUserId(createSavedSession('user-1', 1)), 'user-1');
});

Deno.test('the account follows a switch to another one', () => {
  assertEquals(readSavedSessionUserId(createSavedSession('user-2', 4_000_000_000)), 'user-2');
});

Deno.test('no saved session, or one that cannot be read, names nobody', () => {
  for (const saved of [null, '', 'null', '{', '[]', '"user-1"', '{}', '{"user":null}', '{"user":{"id":""}}']) {
    assertEquals(readSavedSessionUserId(saved), null);
  }
});

Deno.test('the saved session keeps the name supabase-js gave it', () => {
  assertEquals(getAuthStorageKey('https://abcdef.supabase.co'), 'sb-abcdef-auth-token');
  assertEquals(getAuthStorageKey('http://127.0.0.1:54321/'), 'sb-127-auth-token');
});
