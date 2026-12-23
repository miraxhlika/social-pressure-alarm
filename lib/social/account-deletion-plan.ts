export type AccountDeletionResult =
  /** `appleLinkKept` means the person still has to remove the app from their Apple Account. */
  | { status: 'deleted'; appleLinkKept: boolean }
  /** They closed Apple's sheet. Nothing was deleted. */
  | { status: 'cancelled' }
  /** Nothing was deleted, and it can go ahead without Apple if they want. */
  | { status: 'apple_failed'; wrongAccount: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Whether this person has ever signed in with Apple, also if they last used Google. */
export function usesAppleSignIn(user: { app_metadata?: Record<string, unknown> } | null | undefined) {
  const { provider, providers } = user?.app_metadata ?? {};
  return provider === 'apple' || (Array.isArray(providers) && providers.includes('apple'));
}

/** Reads the server's answer. Anything but a clear yes throws, with words for the person. */
export function readAccountDeletionAnswer(body: unknown): AccountDeletionResult {
  if (isRecord(body) && body.deleted === true) {
    return { status: 'deleted', appleLinkKept: body.appleLink === 'kept' };
  }

  switch (isRecord(body) ? body.error : null) {
    case 'apple_needed':
    case 'apple_failed':
      return { status: 'apple_failed', wrongAccount: false };
    case 'apple_wrong_account':
      return { status: 'apple_failed', wrongAccount: true };
    case 'signed_out':
      throw new Error('Your session has ended. Sign in again, then delete your account.');
    default:
      throw new Error('Your account couldn’t be deleted. Check your connection and try again.');
  }
}

/** Keys of everything kept for these accounts. The scope is always the last part of the key. */
export function getKeysInScopes(keys: readonly string[], scopes: readonly string[]) {
  return keys.filter(
    (key) => key.startsWith('social-pressure-alarm/') && scopes.some((scope) => key.endsWith(`/${scope}`))
  );
}
