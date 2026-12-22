import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';

import {
  ANALYTICS_BATCH_SIZE,
  AnalyticsEventName,
  AnalyticsPayloadMap,
  addToAnalyticsQueue,
  cleanAnalyticsPayload,
  parseAnalyticsQueue,
  removeFromAnalyticsQueue,
} from '@/lib/analytics-plan';
import { getSupabaseClient } from '@/lib/social/client';
import { getFailedEventAction } from '@/lib/social/sync-failure';
import { readDeviceStorageValue, removeDeviceStorageValue, writeDeviceStorageValue } from '@/lib/storage';

/**
 * Sends usage events to our own Supabase. They carry a random id made on this
 * phone, not the account, and turning sharing off deletes that id and anything
 * still waiting. Tracking never throws, so it can't break what it measures.
 */

const PREFERENCE_KEY = 'social-pressure-alarm/usage-sharing';
const INSTALL_ID_KEY = 'social-pressure-alarm/usage-install-id';
const QUEUE_KEY = 'social-pressure-alarm/usage-queue';
/** Short, because someone who gives up on setup may close the app right away. */
const SEND_DELAY_MS = 2000;

/** Shared with crash reports. Development builds only log, unless started with EXPO_PUBLIC_SEND_USAGE=1. */
export const sendsUsage = !__DEV__ || process.env.EXPO_PUBLIC_SEND_USAGE === '1';

let storageTask: Promise<unknown> = Promise.resolve();
let activeFlush: Promise<void> | null = null;
let sendTimer: ReturnType<typeof setTimeout> | null = null;

/** One storage change at a time, so two events tracked together are both kept. */
function inOrder<T>(task: () => Promise<T>): Promise<T> {
  const next = storageTask.then(task, task);
  storageTask = next.catch(() => null);
  return next;
}

async function readQueue() {
  return parseAnalyticsQueue(await readDeviceStorageValue(QUEUE_KEY));
}

export async function readUsageSharingPreference() {
  return (await readDeviceStorageValue(PREFERENCE_KEY)) !== 'off';
}

export async function saveUsageSharingPreference(enabled: boolean) {
  await inOrder(async () => {
    await writeDeviceStorageValue(PREFERENCE_KEY, enabled ? 'on' : 'off');

    if (!enabled) {
      await Promise.all([removeDeviceStorageValue(QUEUE_KEY), removeDeviceStorageValue(INSTALL_ID_KEY)]);
    }
  });
}

export async function trackAnalyticsEvent<TName extends AnalyticsEventName>(
  name: TName,
  payload: AnalyticsPayloadMap[TName]
): Promise<void> {
  const event = {
    id: randomUUID(),
    name,
    occurredAt: new Date().toISOString(),
    payload: cleanAnalyticsPayload(name, payload),
  };

  if (__DEV__) {
    console.info('[analytics]', event.name, event.payload);
  }

  if (!sendsUsage) {
    return;
  }

  try {
    await inOrder(async () => {
      if (await readUsageSharingPreference()) {
        await writeDeviceStorageValue(QUEUE_KEY, JSON.stringify(addToAnalyticsQueue(await readQueue(), event)));
      }
    });
    sendTimer ??= setTimeout(() => void flushAnalyticsEvents(), SEND_DELAY_MS);
  } catch {
    // A lost event is better than a broken screen.
  }
}

async function readNextBatch() {
  if (!(await readUsageSharingPreference())) {
    return null;
  }

  const events = (await readQueue()).slice(0, ANALYTICS_BATCH_SIZE);

  if (events.length === 0) {
    return null;
  }

  let installId = await readDeviceStorageValue(INSTALL_ID_KEY);

  if (!installId) {
    installId = randomUUID();
    await writeDeviceStorageValue(INSTALL_ID_KEY, installId);
  }

  return { events, installId };
}

async function sendQueuedEvents() {
  const client = getSupabaseClient();

  if (!client) {
    return;
  }

  for (let batch = await inOrder(readNextBatch); batch; batch = await inOrder(readNextBatch)) {
    const { events, installId } = batch;
    const { error } = await client.rpc('record_usage_events', {
      install_id_input: installId,
      platform_input: Platform.OS,
      app_version_input: Constants.expoConfig?.version ?? 'unknown',
      events_input: events.map((event) => ({
        id: event.id,
        name: event.name,
        occurred_at: event.occurredAt,
        payload: event.payload,
      })),
    });

    if (error && getFailedEventAction(error) !== 'drop') {
      return;
    }

    await inOrder(async () => {
      const remaining = removeFromAnalyticsQueue(await readQueue(), events);
      await writeDeviceStorageValue(QUEUE_KEY, JSON.stringify(remaining));
    });
  }
}

/** Sends what is waiting. Offline, or before the table exists, events stay for the next try. */
export function flushAnalyticsEvents(): Promise<void> {
  if (sendTimer) {
    clearTimeout(sendTimer);
    sendTimer = null;
  }

  if (!sendsUsage) {
    return Promise.resolve();
  }

  activeFlush ??= sendQueuedEvents()
    .catch(() => undefined)
    .finally(() => {
      activeFlush = null;
    });

  return activeFlush;
}
