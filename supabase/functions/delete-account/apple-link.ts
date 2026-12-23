/**
 * Ends the "Sign in with Apple" link, which Apple asks for when an account is deleted.
 * Apple only accepts a token for this, and we never store one. So the app asks the
 * person to confirm with Apple, and the one-time code from that is traded for a token here.
 */
export type AppleKey = {
  /** The app's bundle id, because the code comes from the native sign-in sheet. */
  clientId: string;
  keyId: string;
  /** The contents of the .p8 file. */
  privateKey: string;
  teamId: string;
};

export type AppleLinkResult = 'removed' | 'wrong_account' | 'failed';

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const APPLE_ORIGIN = 'https://appleid.apple.com';
const CLIENT_SECRET_SECONDS = 5 * 60;

function toBase64Url(value: string | Uint8Array) {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;

  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function readPrivateKey(privateKey: string) {
  // Pasted into a secret, the line breaks may have become "\n".
  const body = privateKey.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s/g, '');
  return Uint8Array.from(atob(body), (character) => character.charCodeAt(0));
}

export async function createAppleClientSecret(key: AppleKey, now = Date.now()) {
  const issuedAt = Math.floor(now / 1000);
  const signingKey = await crypto.subtle.importKey(
    'pkcs8',
    readPrivateKey(key.privateKey),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const unsigned = [
    { alg: 'ES256', kid: key.keyId },
    {
      iss: key.teamId,
      iat: issuedAt,
      exp: issuedAt + CLIENT_SECRET_SECONDS,
      aud: APPLE_ORIGIN,
      sub: key.clientId,
    },
  ]
    .map((part) => toBase64Url(JSON.stringify(part)))
    .join('.');
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    new TextEncoder().encode(unsigned)
  );

  return `${unsigned}.${toBase64Url(new Uint8Array(signature))}`;
}

/** Not verified, because it comes straight from Apple over HTTPS. */
function readAppleUserId(idToken: unknown) {
  if (typeof idToken !== 'string') {
    return null;
  }

  try {
    const payload = (idToken.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
    const subject = JSON.parse(atob(payload)).sub;
    return typeof subject === 'string' ? subject : null;
  } catch {
    return null;
  }
}

/**
 * Pass the Apple user id saved with the account, so confirming with someone else's
 * Apple Account changes nothing. Null skips that check.
 */
export async function removeAppleLink(
  { authorizationCode, appleUserId, key }: { authorizationCode: string; appleUserId: string | null; key: AppleKey },
  fetchApple: Fetch = fetch
): Promise<AppleLinkResult> {
  try {
    const credentials = { client_id: key.clientId, client_secret: await createAppleClientSecret(key) };
    const post = (path: string, fields: Record<string, string>) =>
      fetchApple(`${APPLE_ORIGIN}${path}`, {
        body: new URLSearchParams({ ...credentials, ...fields }).toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        method: 'POST',
      });

    const tokenResponse = await post('/auth/token', { code: authorizationCode, grant_type: 'authorization_code' });
    const tokens = await tokenResponse.json();

    if (!tokenResponse.ok || typeof tokens.refresh_token !== 'string') {
      // Apple's error is a fixed word such as invalid_client, so it is safe to log.
      console.error('Apple refused the code:', tokenResponse.status, tokens.error);
      return 'failed';
    }

    if (appleUserId && readAppleUserId(tokens.id_token) !== appleUserId) {
      return 'wrong_account';
    }

    const revokeResponse = await post('/auth/revoke', {
      token: tokens.refresh_token,
      token_type_hint: 'refresh_token',
    });

    if (!revokeResponse.ok) {
      console.error('Apple refused to remove the link:', revokeResponse.status);
      return 'failed';
    }

    return 'removed';
  } catch (error) {
    console.error('Apple link could not be removed:', error instanceof Error ? error.message : 'unknown error');
    return 'failed';
  }
}
