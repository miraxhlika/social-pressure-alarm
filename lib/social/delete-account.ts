import { FunctionsHttpError } from '@supabase/supabase-js';
import * as AppleAuthentication from 'expo-apple-authentication';
import { Platform } from 'react-native';

import { forgetAlarmSound } from '@/lib/alarm-sound';
import { resetAlarmStore, waitForAlarmHydration } from '@/lib/alarms';
import { AccountDeletionResult, readAccountDeletionAnswer, usesAppleSignIn } from '@/lib/social/account-deletion-plan';
import { clearMySocialCirclesCache } from '@/lib/social/circles';
import { getSocialSession, getSupabaseClient } from '@/lib/social/client';
import { clearStorageScopes, GUEST_STORAGE_SCOPE } from '@/lib/storage';

/** Apple gives a code that works once, which the server uses to end the Sign in with Apple link. */
async function confirmWithApple(): Promise<{ code: string } | 'cancelled' | 'failed'> {
  if (Platform.OS !== 'ios' || !(await AppleAuthentication.isAvailableAsync().catch(() => false))) {
    return 'failed';
  }

  try {
    const { authorizationCode } = await AppleAuthentication.signInAsync();
    return authorizationCode ? { code: authorizationCode } : 'failed';
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'ERR_REQUEST_CANCELED' ? 'cancelled' : 'failed';
  }
}

/**
 * Deletes the account on the server, then everything of it on this phone. That includes
 * the checkpoints from before signing in: they were copied to the account, and the old
 * copy would otherwise come back and ring.
 */
export async function deleteMyAccount({ keepAppleLink = false } = {}): Promise<AccountDeletionResult> {
  const client = getSupabaseClient();
  const session = await getSocialSession();

  if (!client || !session?.user) {
    throw new Error('Sign in again, then delete your account.');
  }

  let appleAuthorizationCode: string | undefined;

  if (usesAppleSignIn(session.user) && !keepAppleLink) {
    const confirmation = await confirmWithApple();

    if (confirmation === 'cancelled') {
      return { status: 'cancelled' };
    }

    if (confirmation === 'failed') {
      return { status: 'apple_failed', wrongAccount: false };
    }

    appleAuthorizationCode = confirmation.code;
  }

  const { data, error } = await client.functions.invoke<unknown>('delete-account', {
    body: { appleAuthorizationCode, keepAppleLink },
  });
  const answer =
    error instanceof FunctionsHttpError ? await (error.context as Response).json().catch(() => null) : data;
  const result = readAccountDeletionAnswer(answer);

  if (result.status === 'deleted') {
    await forgetAccountOnThisPhone(session.user.id);
  }

  return result;
}

async function forgetAccountOnThisPhone(userId: string) {
  // One that is still running would write the checkpoints back afterwards.
  await waitForAlarmHydration();
  // The account is already gone, so nothing here may stop the sign-out.
  await resetAlarmStore().catch(() => null);
  await clearStorageScopes([userId, GUEST_STORAGE_SCOPE]).catch(() => null);
  await forgetAlarmSound().catch(() => null);
  clearMySocialCirclesCache();
  await getSupabaseClient()?.auth.signOut({ scope: 'local' }).catch(() => null);
}
