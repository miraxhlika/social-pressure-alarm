import {
  getLiveActivityAvailability,
  getServerCardToken,
  readLiveActivityPreference,
  type ShownCard,
} from '@/lib/live-activity';
import { createTurnQueue } from '@/lib/local-changes-plan';
import { getSocialSession, getSupabaseClient } from '@/lib/social/client';
import { waitAtMost } from '@/lib/social/connection-plan';
import { planServerCard } from '@/lib/social/server-card-plan';
import { readDeviceStorageValue, removeDeviceStorageValue, writeDeviceStorageValue } from '@/lib/storage';

/**
 * Lets the server put the Lock Screen card up when the app wasn't opened. Only for signed-in people
 * with iOS 17.2 or later. Everyone else gets the card while the app is open, as before.
 */

/** What the server was last given, so it can be taken back after iOS replaces it. */
const REGISTERED_TOKEN_STORAGE_KEY = 'social-pressure-alarm/live-activity-start-token';

/** Signing out doesn't wait longer than this. */
const REMOVE_TIME_LIMIT_MS = 3_000;

/** One at a time, so signing out can't be overtaken by a registration. */
const runInTurn = createTurnQueue();
let latestShown: ShownCard | null = null;

async function getSignedInClient() {
  const client = getSupabaseClient();
  const session = await getSocialSession().catch(() => null);
  return client && session?.user ? client : null;
}

type Client = NonNullable<Awaited<ReturnType<typeof getSignedInClient>>>;

async function call(client: Client, name: string, input: Record<string, unknown>) {
  const { error } = await client.rpc(name, input);

  if (error) {
    throw error;
  }
}

async function tellShown(client: Client, token: string) {
  if (latestShown) {
    await call(client, 'note_live_activity_shown', {
      start_token_input: token,
      alarm_id_input: latestShown.alarmId,
      scheduled_for_input: latestShown.scheduledFor,
    });
  }
}

/** Brings the server in line with this phone. Cheap enough for each time the app opens. */
export function syncServerCard(): Promise<void> {
  return runInTurn(async () => {
    const client = await getSignedInClient();
    const card = getServerCardToken();
    const step = planServerCard({
      isSignedIn: client !== null,
      isWanted: getLiveActivityAvailability() === 'available' && (await readLiveActivityPreference()),
      registeredToken: await readDeviceStorageValue(REGISTERED_TOKEN_STORAGE_KEY),
      token: card?.token ?? null,
    });

    if (!client || step.type === 'none') {
      return;
    }

    if (step.type === 'remove') {
      await call(client, 'unregister_live_activity_token', { start_token_input: step.token });
      await removeDeviceStorageValue(REGISTERED_TOKEN_STORAGE_KEY);
      return;
    }

    await call(client, 'register_live_activity_token', {
      start_token_input: step.token,
      environment_input: card?.environment,
      previous_token_input: step.previousToken,
    });
    await writeDeviceStorageValue(REGISTERED_TOKEN_STORAGE_KEY, step.token);
    // The card can go up before iOS has given the token.
    await tellShown(client, step.token);
  });
}

/** Keeps the server from starting a second card for the same run. */
export function noteCardShown(card: ShownCard): Promise<void> {
  latestShown = card;
  return runInTurn(async () => {
    const client = await getSignedInClient();
    const token = await readDeviceStorageValue(REGISTERED_TOKEN_STORAGE_KEY);

    if (client && token) {
      await tellShown(client, token);
    }
  });
}

/** For signing out. Call it while still signed in. Never fails, and never takes long. */
export async function removeServerCard(): Promise<void> {
  const removal = runInTurn(async () => {
    const client = await getSignedInClient();
    const token = await readDeviceStorageValue(REGISTERED_TOKEN_STORAGE_KEY);

    if (client && token) {
      await call(client, 'unregister_live_activity_token', { start_token_input: token });
      await removeDeviceStorageValue(REGISTERED_TOKEN_STORAGE_KEY);
    }
  }).catch(() => undefined);

  await waitAtMost(removal, REMOVE_TIME_LIMIT_MS).catch(() => undefined);
}
