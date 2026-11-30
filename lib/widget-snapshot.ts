import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

import {
  WIDGET_APP_GROUP_ID,
  WIDGET_SNAPSHOT_STORAGE_KEY,
  buildWidgetSnapshot,
  getWidgetSnapshotKey,
  serializeWidgetSnapshot,
} from '@/lib/widget-snapshot-plan';
import type { AlarmStore } from '@/types/alarm';

export {
  WIDGET_APP_GROUP_ID,
  buildWidgetSnapshot,
  serializeWidgetSnapshot,
  type WidgetSnapshot,
} from '@/lib/widget-snapshot-plan';

/**
 * App Group bridge for the Home Screen and Lock Screen widgets. Each store
 * write turns the checkpoint list and history into a compact JSON snapshot,
 * saves it to `UserDefaults(suiteName: WIDGET_APP_GROUP_ID)`, and reloads the
 * WidgetKit timelines. Safe no-op on Android, web, Expo Go, and builds that
 * aren't signed with the App Group.
 */

type CheckpointWidgetBridgeNativeModule = {
  isAppGroupAvailable(appGroup: string): boolean;
  writeSnapshot(appGroup: string, key: string, json: string): boolean;
  clearSnapshot(appGroup: string, key: string): void;
  reloadAllTimelines(): void;
};

let nativeModuleCache: CheckpointWidgetBridgeNativeModule | null | undefined;
let lastWrittenKey: string | null = null;

function getNativeModule() {
  if (Platform.OS !== 'ios') {
    return null;
  }

  if (nativeModuleCache === undefined) {
    const nativeModule = requireOptionalNativeModule<CheckpointWidgetBridgeNativeModule>('CheckpointWidgetBridge');

    try {
      nativeModuleCache = nativeModule?.isAppGroupAvailable(WIDGET_APP_GROUP_ID) ? nativeModule : null;
    } catch {
      nativeModuleCache = null;
    }
  }

  return nativeModuleCache;
}

export function isWidgetBridgeAvailable() {
  return getNativeModule() !== null;
}

/**
 * Writes the widget snapshot for `store` and reloads the widgets. Skips the
 * write (and the reload) when nothing the widget shows has changed. Returns
 * true when a new snapshot was written.
 */
export function syncWidgetSnapshot(
  store: Pick<AlarmStore, 'alarms' | 'currentStreak' | 'successHistory' | 'failureHistory'>,
  options: { now?: number; force?: boolean } = {}
) {
  const nativeModule = getNativeModule();

  if (!nativeModule) {
    return false;
  }

  const snapshot = buildWidgetSnapshot(store, options.now ?? Date.now());
  const key = getWidgetSnapshotKey(snapshot);

  if (!options.force && key === lastWrittenKey) {
    return false;
  }

  try {
    if (!nativeModule.writeSnapshot(WIDGET_APP_GROUP_ID, WIDGET_SNAPSHOT_STORAGE_KEY, serializeWidgetSnapshot(snapshot))) {
      return false;
    }

    lastWrittenKey = key;
    nativeModule.reloadAllTimelines();
    return true;
  } catch {
    return false;
  }
}

/** Drops the snapshot (for example after a reset) so the widget shows its empty state. */
export function clearWidgetSnapshot() {
  const nativeModule = getNativeModule();

  if (!nativeModule) {
    return;
  }

  try {
    nativeModule.clearSnapshot(WIDGET_APP_GROUP_ID, WIDGET_SNAPSHOT_STORAGE_KEY);
    lastWrittenKey = null;
    nativeModule.reloadAllTimelines();
  } catch {
    // Widgets keep their last snapshot; the next store write replaces it.
  }
}
