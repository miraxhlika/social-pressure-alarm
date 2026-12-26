/**
 * Whether the server may start the Lock Screen card on this phone. No React Native imports so
 * Deno can test it.
 */

export type ServerCardStep =
  | { type: 'register'; token: string; previousToken: string | null }
  | { type: 'remove'; token: string }
  | { type: 'none' };

export function planServerCard({
  isSignedIn,
  isWanted,
  registeredToken,
  token,
}: {
  /** The server only knows the checkpoints of an account. */
  isSignedIn: boolean;
  /** Live Activities are on, in the app and in iOS. */
  isWanted: boolean;
  /** What this phone last sent. */
  registeredToken: string | null;
  /** What iOS gives now. Null right after a launch says nothing about the last one. */
  token: string | null;
}): ServerCardStep {
  if (!isSignedIn) {
    return { type: 'none' };
  }

  if (!isWanted) {
    return registeredToken ? { type: 'remove', token: registeredToken } : { type: 'none' };
  }

  // Sent each time, because the server drops a token once Apple refuses it.
  return token
    ? { type: 'register', token, previousToken: registeredToken === token ? null : registeredToken }
    : { type: 'none' };
}
