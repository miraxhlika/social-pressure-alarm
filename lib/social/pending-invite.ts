import { CircleInvite } from '@/lib/social/invite-link';
import { readDeviceStorageValue, removeDeviceStorageValue, writeDeviceStorageValue } from '@/lib/storage';

// Kept for the device, not the account: an invite is usually opened before signing in,
// and has to outlast onboarding.
const PENDING_INVITE_KEY = 'social-pressure-alarm/pending-circle-invite';

export async function savePendingCircleInvite(invite: CircleInvite) {
  await writeDeviceStorageValue(PENDING_INVITE_KEY, JSON.stringify(invite));
}

export async function readPendingCircleInvite(): Promise<CircleInvite | null> {
  try {
    const parsed = JSON.parse((await readDeviceStorageValue(PENDING_INVITE_KEY)) ?? 'null');

    return typeof parsed?.code === 'string' && parsed.code
      ? { code: parsed.code, from: typeof parsed.from === 'string' ? parsed.from : undefined }
      : null;
  } catch {
    return null;
  }
}

export async function clearPendingCircleInvite() {
  await removeDeviceStorageValue(PENDING_INVITE_KEY);
}
