/**
 * Sends to Apple directly, because Expo's push service can't start a Live Activity. Rules:
 * https://developer.apple.com/documentation/activitykit/starting-and-updating-live-activities-with-activitykit-push-notifications
 */
export type ApnsKey = {
  keyId: string;
  /** The contents of the .p8 file. */
  privateKey: string;
  teamId: string;
};

export type ApnsEnvironment = 'development' | 'production';

export type ApnsAnswer =
  | 'accepted'
  /** This phone's token will never work again. */
  | 'token-gone'
  /** Apple didn't take it, so it may be tried again. */
  | 'refused'
  /** No answer, so it may have arrived. */
  | 'unknown';

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const BUNDLE_ID = 'com.miraxhlika.socialpressurealarm';
const HOSTS: Record<ApnsEnvironment, string> = {
  development: 'https://api.sandbox.push.apple.com',
  production: 'https://api.push.apple.com',
};
/** Apple wants the same sign-in for at least 20 minutes, and refuses one older than an hour. */
const SIGN_IN_SECONDS = 30 * 60;
const GONE_REASONS = ['BadDeviceToken', 'ExpiredToken', 'Unregistered'];

/** Null while the secrets aren't set, and then nothing is sent. */
export function readApnsKey(getSecret: (name: string) => string | undefined): ApnsKey | null {
  const read = (name: string) => getSecret(name)?.trim() ?? '';
  const key = { keyId: read('APNS_KEY_ID'), privateKey: read('APNS_PRIVATE_KEY'), teamId: read('APNS_TEAM_ID') };
  return key.keyId && key.privateKey && key.teamId ? key : null;
}

function toBase64Url(value: string | Uint8Array) {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function readPrivateKey(privateKey: string) {
  // Pasted into a secret, the line breaks may have become "\n".
  const body = privateKey.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s/g, '');
  return Uint8Array.from(atob(body), (character) => character.charCodeAt(0));
}

let latest: { id: string; signIn: Promise<string> } | null = null;

async function signIn(key: ApnsKey, issuedAt: number) {
  const signingKey = await crypto.subtle.importKey(
    'pkcs8',
    readPrivateKey(key.privateKey),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const unsigned = [{ alg: 'ES256', kid: key.keyId }, { iss: key.teamId, iat: issuedAt }]
    .map((part) => toBase64Url(JSON.stringify(part)))
    .join('.');
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    new TextEncoder().encode(unsigned)
  );

  return `${unsigned}.${toBase64Url(new Uint8Array(signature))}`;
}

/** Kept while this worker lives. The time is rounded, so a new worker asks for the same one. */
export function getApnsSignIn(key: ApnsKey, now = Date.now()) {
  const issuedAt = Math.floor(now / 1000 / SIGN_IN_SECONDS) * SIGN_IN_SECONDS;
  const id = `${key.teamId}|${key.keyId}|${issuedAt}`;

  if (latest?.id !== id) {
    latest = { id, signIn: signIn(key, issuedAt) };
  }

  return latest.signIn;
}

export async function sendLiveActivityStart(
  {
    environment,
    expiresAtMs,
    key,
    payload,
    signal,
    token,
  }: {
    environment: ApnsEnvironment;
    /** Apple keeps trying until then if the phone is offline. */
    expiresAtMs: number;
    key: ApnsKey;
    payload: unknown;
    signal?: AbortSignal;
    token: string;
  },
  fetchApple: Fetch = fetch
): Promise<{ answer: ApnsAnswer; reason?: string }> {
  // A bad key fails here, before anything is sent.
  const authorization = await getApnsSignIn(key).then((value) => `bearer ${value}`, () => null);
  if (!authorization) return { answer: 'refused', reason: 'BadPrivateKey' };

  let response: Response;
  try {
    // Apple only speaks HTTP/2, which `fetch` agrees on by itself.
    response = await fetchApple(`${HOSTS[environment]}/3/device/${token}`, {
      method: 'POST',
      headers: {
        authorization,
        'apns-expiration': String(Math.floor(expiresAtMs / 1000)),
        'apns-priority': '10',
        'apns-push-type': 'liveactivity',
        'apns-topic': `${BUNDLE_ID}.push-type.liveactivity`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch {
    // The message could hold the address, and that holds the token.
    return { answer: 'unknown', reason: 'NoAnswer' };
  }

  if (response.ok) {
    await response.body?.cancel().catch(() => null);
    return { answer: 'accepted' };
  }

  // Apple's reason is a fixed word such as BadDeviceToken, so it is safe to log.
  const body = await response.json().catch(() => null);
  const reason = typeof body?.reason === 'string' ? body.reason : `Status${response.status}`;
  return { answer: response.status === 410 || GONE_REASONS.includes(reason) ? 'token-gone' : 'refused', reason };
}
