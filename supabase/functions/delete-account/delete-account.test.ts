import { createAppleClientSecret, removeAppleLink } from './apple-link.ts';
import { deleteAccount, type DeleteAccountSteps } from './delete-account.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const APPLE_OWNER = { id: 'user-1', appleUserId: 'apple-1' };
const NO_CODE = { appleAuthorizationCode: null, keepAppleLink: false };
const WITH_CODE = { appleAuthorizationCode: 'code', keepAppleLink: false };

function createSteps(overrides: Partial<DeleteAccountSteps> = {}) {
  const calls: string[] = [];
  const steps: DeleteAccountSteps = {
    getOwner: () => Promise.resolve(APPLE_OWNER),
    removeAppleLink: () => Promise.resolve('removed'),
    deleteUser: () => Promise.resolve(),
    ...overrides,
  };

  return {
    calls,
    steps: {
      getOwner: steps.getOwner,
      removeAppleLink: (code, appleUserId) => {
        calls.push(`apple:${code}:${appleUserId}`);
        return steps.removeAppleLink(code, appleUserId);
      },
      deleteUser: (userId) => {
        calls.push(`delete:${userId}`);
        return steps.deleteUser(userId);
      },
    } satisfies DeleteAccountSteps,
  };
}

Deno.test('the Apple link is removed before the account', async () => {
  const { calls, steps } = createSteps();
  const result = await deleteAccount(WITH_CODE, steps);

  assertEquals(result, { status: 200, body: { deleted: true, appleLink: 'removed' } });
  assertEquals(calls, ['apple:code:apple-1', 'delete:user-1']);
});

Deno.test('an account without Apple is deleted without asking Apple', async () => {
  const { calls, steps } = createSteps({ getOwner: () => Promise.resolve({ id: 'user-2', appleUserId: null }) });

  assertEquals((await deleteAccount(NO_CODE, steps)).body, { deleted: true, appleLink: 'none' });
  assertEquals(calls, ['delete:user-2']);
});

Deno.test('nothing is deleted when Apple is needed, refuses, or is confirmed by someone else', async () => {
  const missing = createSteps();
  assertEquals((await deleteAccount(NO_CODE, missing.steps)).body, { error: 'apple_needed' });
  assertEquals(missing.calls, []);

  const failed = createSteps({ removeAppleLink: () => Promise.resolve('failed') });
  assertEquals((await deleteAccount(WITH_CODE, failed.steps)).body, { error: 'apple_failed' });
  assertEquals(failed.calls, ['apple:code:apple-1']);

  const wrong = createSteps({ removeAppleLink: () => Promise.resolve('wrong_account') });
  assertEquals((await deleteAccount(WITH_CODE, wrong.steps)).body, { error: 'apple_wrong_account' });
  assertEquals(wrong.calls, ['apple:code:apple-1']);
});

Deno.test('someone can go ahead without Apple, so Apple can never block a deletion', async () => {
  const { calls, steps } = createSteps();
  const result = await deleteAccount({ appleAuthorizationCode: null, keepAppleLink: true }, steps);

  assertEquals(result.body, { deleted: true, appleLink: 'kept' });
  assertEquals(calls, ['delete:user-1']);
});

Deno.test('trying again after the answer got lost counts as deleted', async () => {
  const google = createSteps({ getOwner: () => Promise.resolve('gone') });
  assertEquals((await deleteAccount(NO_CODE, google.steps)).body, { deleted: true, appleLink: 'none' });
  assertEquals(google.calls, []);

  const apple = createSteps({ getOwner: () => Promise.resolve('gone') });
  assertEquals((await deleteAccount(WITH_CODE, apple.steps)).body, { deleted: true, appleLink: 'removed' });
  assertEquals(apple.calls, ['apple:code:null']);
});

Deno.test('an invalid session or a failed delete is reported', async () => {
  const signedOut = createSteps({ getOwner: () => Promise.resolve('signed_out') });
  assertEquals((await deleteAccount(WITH_CODE, signedOut.steps)).status, 401);
  assertEquals(signedOut.calls, []);

  const failed = createSteps({ deleteUser: () => Promise.reject(new Error('database')) });
  assertEquals(await deleteAccount(WITH_CODE, failed.steps), { status: 500, body: { error: 'delete_failed' } });
});

const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8)).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
const KEY = { clientId: 'app.id', keyId: 'KEY1', privateKey: pem, teamId: 'TEAM1' };

function decodePart(part: string) {
  return atob(part.replace(/-/g, '+').replace(/_/g, '/'));
}

Deno.test('the client secret is signed with the key and says what Apple expects', async () => {
  for (const privateKey of [pem, pem.replace(/\n/g, '\\n')]) {
    const secret = await createAppleClientSecret({ ...KEY, privateKey }, 1_800_000_000_000);
    const [header, payload, signature] = secret.split('.');

    assertEquals(JSON.parse(decodePart(header)), { alg: 'ES256', kid: 'KEY1' });
    assertEquals(JSON.parse(decodePart(payload)), {
      iss: 'TEAM1',
      iat: 1_800_000_000,
      exp: 1_800_000_300,
      aud: 'https://appleid.apple.com',
      sub: 'app.id',
    });
    assertEquals(
      await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        keyPair.publicKey,
        Uint8Array.from(decodePart(signature), (character) => character.charCodeAt(0)),
        new TextEncoder().encode(`${header}.${payload}`)
      ),
      true
    );
  }
});

function createApple(options: { subject?: string; tokenStatus?: number; revokeStatus?: number } = {}) {
  const requests: { url: string; fields: Record<string, string> }[] = [];

  return {
    requests,
    fetch: (url: string, init: RequestInit) => {
      const { client_secret: _secret, ...fields } = Object.fromEntries(new URLSearchParams(String(init.body)));
      requests.push({ url, fields });

      if (url.endsWith('/auth/revoke')) {
        return Promise.resolve(new Response(null, { status: options.revokeStatus ?? 200 }));
      }

      const idToken = `x.${btoa(JSON.stringify({ sub: options.subject ?? 'apple-1' })).replace(/=+$/, '')}.x`;
      const status = options.tokenStatus ?? 200;
      const body = status === 200 ? { id_token: idToken, refresh_token: 'refresh' } : { error: 'invalid_grant' };
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    },
  };
}

Deno.test('the code is traded for a token and the token is revoked', async () => {
  const apple = createApple();
  const input = { appleUserId: 'apple-1', authorizationCode: 'code', key: KEY };

  assertEquals(await removeAppleLink(input, apple.fetch), 'removed');
  assertEquals(apple.requests, [
    {
      url: 'https://appleid.apple.com/auth/token',
      fields: { client_id: 'app.id', code: 'code', grant_type: 'authorization_code' },
    },
    {
      url: 'https://appleid.apple.com/auth/revoke',
      fields: { client_id: 'app.id', token: 'refresh', token_type_hint: 'refresh_token' },
    },
  ]);
});

Deno.test("someone else's Apple link is left alone, and Apple's refusals are noticed", async () => {
  const input = { appleUserId: 'apple-1', authorizationCode: 'code', key: KEY };
  const other = createApple({ subject: 'apple-2' });

  assertEquals(await removeAppleLink(input, other.fetch), 'wrong_account');
  assertEquals(other.requests.length, 1);
  assertEquals(await removeAppleLink(input, createApple({ tokenStatus: 400 }).fetch), 'failed');
  assertEquals(await removeAppleLink(input, createApple({ revokeStatus: 400 }).fetch), 'failed');
  assertEquals(await removeAppleLink(input, () => Promise.reject(new TypeError('offline'))), 'failed');
  assertEquals(
    await removeAppleLink({ ...input, key: { ...KEY, privateKey: 'not a key' } }, createApple().fetch),
    'failed'
  );
});
