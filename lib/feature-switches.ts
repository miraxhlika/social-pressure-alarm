import {
  FEATURE_SWITCHES,
  hasSwitchChanged,
  isSwitchedOn,
  needsSwitchCheck,
  normalizeSavedSwitches,
  type FeatureSwitch,
  type SavedSwitches,
} from '@/lib/feature-switches-plan';
import { getSupabaseClient } from '@/lib/social/client';
import { waitAtMost } from '@/lib/social/connection-plan';
import { readDeviceStorageValue, writeDeviceStorageValue } from '@/lib/storage';

/**
 * Lets a feature that goes wrong be switched off without an app update. The last answer is kept on
 * the phone. Without one, everything is on.
 */

const SWITCHES_STORAGE_KEY = 'social-pressure-alarm/feature-switches';
const REQUEST_TIME_LIMIT_MS = 8_000;
/** After a failed request, so an app opened again and again offline doesn't keep asking. */
const RETRY_AFTER_MS = 5 * 60 * 1000;

let saved: SavedSwitches | null = null;
let loadRequest: Promise<void> | null = null;
let lastTriedAt = 0;

/** Synchronous, so screens can ask while rendering. Everything is on until `loadFeatureSwitches` is done. */
export function isFeatureOn(key: FeatureSwitch) {
  return isSwitchedOn(saved, key);
}

/** Reads the last answer from this phone. Never waits for the network, and never fails. */
export function loadFeatureSwitches(): Promise<void> {
  loadRequest ??= readDeviceStorageValue(SWITCHES_STORAGE_KEY)
    .then((value) => {
      saved ??= normalizeSavedSwitches(value);
    })
    .catch(() => undefined);
  return loadRequest;
}

/** Asks the server, at most once every few hours. Resolves to whether something was switched. */
export async function refreshFeatureSwitches(): Promise<boolean> {
  await loadFeatureSwitches();
  const client = getSupabaseClient();
  const now = Date.now();

  if (!client || !needsSwitchCheck(saved, now) || Math.abs(now - lastTriedAt) < RETRY_AFTER_MS) {
    return false;
  }

  lastTriedAt = now;

  try {
    const { data, error } = await waitAtMost(
      Promise.resolve(client.from('app_switches').select('key, enabled').in('key', [...FEATURE_SWITCHES]).retry(false)),
      REQUEST_TIME_LIMIT_MS
    );

    if (error) {
      return false;
    }

    const before = saved;
    const rows = (data ?? []) as { key: string; enabled: boolean }[];
    saved = { checkedAt: now, off: rows.filter((row) => row.enabled === false).map((row) => row.key) };
    await writeDeviceStorageValue(SWITCHES_STORAGE_KEY, JSON.stringify(saved)).catch(() => null);
    return hasSwitchChanged(before, saved);
  } catch {
    return false;
  }
}
