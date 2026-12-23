import type { AppleLinkResult } from './apple-link.ts';

export type AccountOwner = {
  id: string;
  /** Apple's id for this person, or null if they never signed in with Apple. */
  appleUserId: string | null;
};

export type DeleteAccountRequest = {
  appleAuthorizationCode: string | null;
  /** The person chose to go ahead without removing the Apple link. */
  keepAppleLink: boolean;
};

export type DeleteAccountSteps = {
  /** 'gone' when the account was already deleted, 'signed_out' when the session is not valid. */
  getOwner: () => Promise<AccountOwner | 'gone' | 'signed_out'>;
  removeAppleLink: (authorizationCode: string, appleUserId: string | null) => Promise<AppleLinkResult>;
  /** Also deletes everything that belongs to the account, and hands its circles over. */
  deleteUser: (userId: string) => Promise<void>;
};

export type DeleteAccountResult = {
  status: number;
  body:
    | { deleted: true; appleLink: 'none' | 'removed' | 'kept' }
    | { error: 'signed_out' | 'apple_needed' | 'apple_wrong_account' | 'apple_failed' | 'delete_failed' };
};

/**
 * The Apple link goes first. If the account went first and Apple then failed, nobody
 * could try again. The other way round, the person still has an account to retry with.
 */
export async function deleteAccount(
  request: DeleteAccountRequest,
  steps: DeleteAccountSteps
): Promise<DeleteAccountResult> {
  const owner = await steps.getOwner();
  const code = request.appleAuthorizationCode;

  if (owner === 'signed_out') {
    return { status: 401, body: { error: 'signed_out' } };
  }

  // The answer to an earlier try got lost. Confirming with Apple again has made a new link.
  if (owner === 'gone') {
    const removed = code ? (await steps.removeAppleLink(code, null)) === 'removed' : false;
    return { status: 200, body: { deleted: true, appleLink: removed ? 'removed' : code ? 'kept' : 'none' } };
  }

  let appleLink: 'none' | 'removed' | 'kept' = 'none';

  if (owner.appleUserId && request.keepAppleLink) {
    appleLink = 'kept';
  } else if (owner.appleUserId) {
    if (!code) {
      return { status: 400, body: { error: 'apple_needed' } };
    }

    const result = await steps.removeAppleLink(code, owner.appleUserId);

    if (result !== 'removed') {
      return result === 'wrong_account'
        ? { status: 409, body: { error: 'apple_wrong_account' } }
        : { status: 502, body: { error: 'apple_failed' } };
    }

    appleLink = 'removed';
  }

  try {
    await steps.deleteUser(owner.id);
  } catch (error) {
    console.error('Account could not be deleted:', error instanceof Error ? error.message : 'unknown error');
    return { status: 500, body: { error: 'delete_failed' } };
  }

  return { status: 200, body: { deleted: true, appleLink } };
}
