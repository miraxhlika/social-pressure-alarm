import { getApnsSignIn, readApnsKey, sendLiveActivityStart, type ApnsKey } from './apns.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 28, 6, 10, 0);

function fromBase64Url(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (character) => character.charCodeAt(0));
}

async function makeKey(keyId = 'KEY1234567') {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const body = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))));
  const key: ApnsKey = {
    keyId,
    privateKey: `-----BEGIN PRIVATE KEY-----\\n${body}\\n-----END PRIVATE KEY-----`,
    teamId: 'TEAM123456',
  };
  return { key, publicKey: pair.publicKey };
}

const start = (key: ApnsKey) => ({
  environment: 'development' as const,
  expiresAtMs: NOW + 1500,
  key,
  payload: { aps: { event: 'start' } },
  token: 'ab12',
});

Deno.test('without all three secrets there is no key', () => {
  const secrets: Record<string, string> = { APNS_KEY_ID: 'k', APNS_TEAM_ID: 't', APNS_PRIVATE_KEY: 'p' };
  assertEquals(readApnsKey((name) => secrets[name]), { keyId: 'k', privateKey: 'p', teamId: 't' });
  for (const missing of Object.keys(secrets)) {
    assertEquals(readApnsKey((name) => (name === missing ? ' ' : secrets[name])), null);
  }
});

Deno.test('the sign-in is a valid ES256 token that Apple won’t call too new or too old', async () => {
  const { key, publicKey } = await makeKey();
  const signIn = await getApnsSignIn(key, NOW);
  const [header, claims, signature] = signIn.split('.');
  const read = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));

  assertEquals(read(header), { alg: 'ES256', kid: 'KEY1234567' });
  assertEquals(read(claims), { iss: 'TEAM123456', iat: Date.UTC(2026, 11, 28, 6, 0, 0) / 1000 });
  assertEquals(
    await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      fromBase64Url(signature),
      new TextEncoder().encode(`${header}.${claims}`)
    ),
    true
  );
  assertEquals(await getApnsSignIn(key, NOW + 5 * 60_000), signIn);
  assertEquals((await getApnsSignIn(key, NOW + HOUR)) === signIn, false);
});

Deno.test('a start goes to the right Apple server with the headers it requires', async () => {
  const { key } = await makeKey('KEY0000001');
  const calls: { url: string; init: RequestInit }[] = [];
  const accept = (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(new Response(null, { status: 200 }));
  };

  assertEquals(await sendLiveActivityStart(start(key), accept), { answer: 'accepted' });
  await sendLiveActivityStart({ ...start(key), environment: 'production' }, accept);

  assertEquals(calls.map(({ url }) => url), [
    'https://api.sandbox.push.apple.com/3/device/ab12',
    'https://api.push.apple.com/3/device/ab12',
  ]);
  const { authorization, ...headers } = calls[0].init.headers as Record<string, string>;
  assertEquals(authorization.startsWith('bearer ey'), true);
  assertEquals(headers, {
    'apns-expiration': String(Math.floor((NOW + 1500) / 1000)),
    'apns-priority': '10',
    'apns-push-type': 'liveactivity',
    'apns-topic': 'com.miraxhlika.socialpressurealarm.push-type.liveactivity',
    'content-type': 'application/json',
  });
});

Deno.test('Apple’s answers decide whether to forget the phone, try again or leave it', async () => {
  const { key } = await makeKey('KEY0000002');
  const answerTo = async (status: number, reason?: string) =>
    (await sendLiveActivityStart(start(key), () =>
      Promise.resolve(new Response(reason ? JSON.stringify({ reason }) : 'not json', { status }))
    )).answer;

  assertEquals(await answerTo(410, 'Unregistered'), 'token-gone');
  assertEquals(await answerTo(410, 'ExpiredToken'), 'token-gone');
  assertEquals(await answerTo(400, 'BadDeviceToken'), 'token-gone');
  // These are our mistakes, so nobody's phone is dropped for them.
  assertEquals(await answerTo(400, 'DeviceTokenNotForTopic'), 'refused');
  assertEquals(await answerTo(403, 'BadEnvironmentKeyIdInToken'), 'refused');
  assertEquals(await answerTo(503), 'refused');
});

Deno.test('trouble never throws, and never repeats the token', async () => {
  const { key } = await makeKey('KEY0000003');
  assertEquals(
    await sendLiveActivityStart(start(key), (url) => Promise.reject(new Error(`could not reach ${url}`))),
    { answer: 'unknown', reason: 'NoAnswer' }
  );
  assertEquals(
    await sendLiveActivityStart(start({ ...key, keyId: 'BROKEN', privateKey: 'nonsense!' }), () => {
      throw new Error('must not be sent');
    }),
    { answer: 'refused', reason: 'BadPrivateKey' }
  );
});
