/**
 * The push that asks targets/checkpoint-ring-push to set a real alarm (step 0.4
 * of BUILD_PLAN.md). Kept free of React Native imports so the send script and
 * the unit tests can run it with Deno.
 */

import { RING_TEST_REPEAT_SECONDS } from './ring-test-plan';

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
/** Long enough to lock the phone and put it down after the push arrives. */
export const RING_PUSH_DELAY_SECONDS = 60;

/** Matches `RingPushRequest` in targets/checkpoint-ring-push/NotificationService.swift. */
export type RingPushData = {
  title: string;
  ringInSeconds: number;
  repeatAfterStopSeconds: number;
  sentAtMs: number;
};

export type ExpoPushMessage = {
  to: string;
  title: string;
  body: string;
  sound: 'default';
  priority: 'high';
  /** Without it iOS shows the push without running the extension. */
  mutableContent: true;
  data: { ringPush: RingPushData };
};

export function isExpoPushToken(value: string) {
  return /^(Exponent|Expo)PushToken\[[^\]\s]+\]$/.test(value.trim());
}

export function buildRingPush({
  token,
  sentAtMs,
  ringInSeconds = RING_PUSH_DELAY_SECONDS,
  repeatAfterStopSeconds = RING_TEST_REPEAT_SECONDS,
}: {
  token: string;
  sentAtMs: number;
  ringInSeconds?: number;
  repeatAfterStopSeconds?: number;
}): ExpoPushMessage {
  return {
    to: token.trim(),
    title: 'Ring test',
    // Replaced by the extension. Seen only if it didn't run.
    body: 'The alarm wasn’t set. The extension didn’t run.',
    sound: 'default',
    priority: 'high',
    mutableContent: true,
    data: {
      ringPush: { title: 'Ring test', ringInSeconds, repeatAfterStopSeconds, sentAtMs },
    },
  };
}

export const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';

type ExpoResult = {
  status?: string;
  id?: string;
  message?: string;
  details?: { error?: string; apns?: { reason?: string } };
};

export type PushCheck = { ok: boolean; message: string; ticketId?: string };

function describeFailure(prefix: string, result: ExpoResult | undefined) {
  const message = result?.message?.replace(/\.+$/, '');
  const reason = [result?.details?.apns?.reason ?? result?.details?.error, message].filter(Boolean).join(': ');
  return `${prefix}${reason ? `: ${reason}` : ''}.`;
}

/** Expo answers 200 even when the push is refused, so read the ticket. */
export function describeExpoPushResponse(status: number, body: unknown): PushCheck {
  if (status < 200 || status >= 300) {
    return { ok: false, message: `Expo refused the request (${status}): ${JSON.stringify(body)}` };
  }

  const data = (body as { data?: unknown } | null)?.data;
  const ticket = (Array.isArray(data) ? data[0] : data) as ExpoResult | undefined;

  if (ticket?.status === 'ok') {
    return { ok: true, message: 'Expo accepted the push.', ticketId: ticket.id };
  }

  return { ok: false, message: describeFailure('Expo didn’t send it', ticket) };
}

/**
 * Apple's answer arrives later, as a receipt. Undefined while it isn't ready.
 * `body` is the reply to EXPO_RECEIPTS_URL for `ticketId`.
 */
export function describeExpoPushReceipt(body: unknown, ticketId: string): PushCheck | undefined {
  const receipts = (body as { data?: Record<string, ExpoResult> } | null)?.data;
  const receipt = receipts?.[ticketId];

  if (!receipt) {
    return undefined;
  }
  if (receipt.status === 'ok') {
    return { ok: true, message: 'Apple accepted it. It should reach the phone in a few seconds.' };
  }
  return { ok: false, message: describeFailure('Apple refused it', receipt) };
}
