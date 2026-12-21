/**
 * Sends the ring-by-push test (step 0.4 of BUILD_PLAN.md) to one phone.
 *
 *   npm run ring-push -- 'ExponentPushToken[…]' [--wait 20] [--in 60]
 *
 * Copy the token from Settings, Ring test, Ring by push. `--wait` gives you time
 * to lock the phone before the push is sent. `--in` is how long after the push
 * arrives the alarm rings. Set EXPO_ACCESS_TOKEN if the Expo project requires
 * one for push.
 */

import {
  EXPO_PUSH_URL,
  EXPO_RECEIPTS_URL,
  RING_PUSH_DELAY_SECONDS,
  buildRingPush,
  describeExpoPushReceipt,
  describeExpoPushResponse,
  isExpoPushToken,
} from '../lib/ring-push-plan';

function readSeconds(args: string[], flag: string, fallback: number) {
  const index = args.indexOf(flag);
  if (index === -1) {
    return fallback;
  }
  const value = Number(args[index + 1]);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${flag} needs a number of seconds.`);
  }
  return value;
}

const RECEIPT_ATTEMPTS = 6;
const RECEIPT_INTERVAL_MS = 3000;

async function main() {
  const args = Deno.args;
  const token = args.find((arg) => isExpoPushToken(arg));
  if (!token) {
    throw new Error("Pass the phone's push code, for example 'ExponentPushToken[abc]'.");
  }

  const waitSeconds = readSeconds(args, '--wait', 20);
  const ringInSeconds = readSeconds(args, '--in', RING_PUSH_DELAY_SECONDS);

  for (let left = waitSeconds; left > 0; left -= 1) {
    await Deno.stdout.write(new TextEncoder().encode(`\rLock the phone now. Sending in ${left} s `));
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  console.log('');

  const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
  const response = await fetch(EXPO_PUSH_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(buildRingPush({ token, sentAtMs: Date.now(), ringInSeconds })),
  });
  const sent = describeExpoPushResponse(response.status, await response.json().catch(() => null));

  console.log(sent.message);
  if (!sent.ok || !sent.ticketId) {
    Deno.exit(1);
  }

  // Apple's answer comes back as a receipt a few seconds later.
  for (let attempt = 0; attempt < RECEIPT_ATTEMPTS; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, RECEIPT_INTERVAL_MS));
    const receiptResponse = await fetch(EXPO_RECEIPTS_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ids: [sent.ticketId] }),
    });
    const delivered = describeExpoPushReceipt(await receiptResponse.json().catch(() => null), sent.ticketId);

    if (delivered) {
      console.log(delivered.message);
      if (!delivered.ok) {
        Deno.exit(1);
      }
      console.log(`It should ring about ${ringInSeconds} s after it arrives, then again a minute after Stop.`);
      return;
    }
  }

  console.log(`Apple hasn't answered yet. If it rings about ${ringInSeconds} s after it arrives, it worked.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  Deno.exit(1);
});
