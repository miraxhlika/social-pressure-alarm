import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { AppState, Platform } from 'react-native';

import {
  DEFAULT_APP_SCHEME,
  buildCheckpointActivityPayload,
  getCheckpointActivityPayloadKey,
  getCheckpointActivityPhase,
  selectLiveActivityAlarm,
  type CheckpointActivityPayload,
} from '@/lib/live-activity-plan';
import type { Alarm } from '@/types/alarm';

/**
 * iOS Live Activity bridge for the checkpoint countdown (Lock Screen and
 * Dynamic Island). Every call no-ops on Android, web, Expo Go, iOS < 16.2, or
 * when the user has Live Activities turned off, in the app or in iOS Settings.
 *
 * The countdown itself ticks natively in SwiftUI (`Text(timerInterval:)`), so
 * JS only starts, updates, and ends the activity at checkpoint boundaries.
 */

type CheckpointLiveActivityNativeModule = {
  isSupported(): boolean;
  areActivitiesEnabled(): boolean;
  getActiveAlarmIds(): string[];
  startOrUpdate(payload: CheckpointActivityPayload): Promise<string | null>;
  end(alarmId: string | null): Promise<void>;
};

export type LiveActivityAvailability =
  /** Not iOS 16.2+, or the native module is missing (Expo Go, web, Android). */
  | 'unsupported'
  /** Supported, but switched off in iOS Settings → Checkpoint Alarm. */
  | 'disabled-by-system'
  | 'available';

const PREFERENCE_STORAGE_KEY = 'checkpoint-live-activities-enabled-v1';

let nativeModuleCache: CheckpointLiveActivityNativeModule | null | undefined;
let preferenceCache: boolean | null = null;
let lastSyncedKey: string | null = null;
let operationQueue: Promise<unknown> = Promise.resolve();

function getNativeModule() {
  if (Platform.OS !== 'ios') {
    return null;
  }

  if (nativeModuleCache === undefined) {
    const nativeModule =
      requireOptionalNativeModule<CheckpointLiveActivityNativeModule>('CheckpointLiveActivity');

    try {
      nativeModuleCache = nativeModule?.isSupported() ? nativeModule : null;
    } catch {
      nativeModuleCache = null;
    }
  }

  return nativeModuleCache;
}

function getAppScheme() {
  const scheme = Constants.expoConfig?.scheme;
  const resolved = Array.isArray(scheme) ? scheme[0] : scheme;
  return typeof resolved === 'string' && resolved.length > 0 ? resolved : DEFAULT_APP_SCHEME;
}

/** Serializes native calls so a quick start → end sequence cannot reorder. */
function enqueue<T>(task: () => Promise<T>): Promise<T | null> {
  const next = operationQueue.then(task, task).catch(() => null);
  operationQueue = next;
  return next;
}

function isActivitiesEnabledBySystem(nativeModule: CheckpointLiveActivityNativeModule) {
  try {
    return nativeModule.areActivitiesEnabled();
  } catch {
    return false;
  }
}

function getActiveAlarmIds(nativeModule: CheckpointLiveActivityNativeModule) {
  try {
    return nativeModule.getActiveAlarmIds();
  } catch {
    return [];
  }
}

export function isLiveActivitySupported() {
  return getNativeModule() !== null;
}

export function getLiveActivityAvailability(): LiveActivityAvailability {
  const nativeModule = getNativeModule();

  if (!nativeModule) {
    return 'unsupported';
  }

  return isActivitiesEnabledBySystem(nativeModule) ? 'available' : 'disabled-by-system';
}

/** In-app preference. Defaults to on; iOS Settings can still veto it. */
export async function readLiveActivityPreference() {
  if (preferenceCache !== null) {
    return preferenceCache;
  }

  try {
    const stored = await AsyncStorage.getItem(PREFERENCE_STORAGE_KEY);
    preferenceCache = stored === null ? true : stored === 'true';
  } catch {
    preferenceCache = true;
  }

  return preferenceCache;
}

export async function saveLiveActivityPreference(enabled: boolean) {
  preferenceCache = enabled;
  await AsyncStorage.setItem(PREFERENCE_STORAGE_KEY, enabled ? 'true' : 'false');

  if (!enabled) {
    await endCheckpointActivity();
  }
}

/**
 * Starts the Live Activity for `alarm`, or updates it in place. Any other
 * checkpoint's activity is replaced. Returns false when nothing was shown.
 */
export async function startOrUpdateCheckpointActivity(
  alarm: Alarm,
  options: { now?: number } = {}
): Promise<boolean> {
  const nativeModule = getNativeModule();

  if (!nativeModule || !(await readLiveActivityPreference())) {
    return false;
  }

  const now = options.now ?? Date.now();
  const phase = getCheckpointActivityPhase(alarm, now);
  const payload = phase ? buildCheckpointActivityPayload(alarm, getAppScheme()) : null;

  if (!phase || !payload) {
    await endCheckpointActivity(alarm.id);
    return false;
  }

  const key = getCheckpointActivityPayloadKey(payload, phase);

  const result = await enqueue(async () => {
    const activeAlarmIds = getActiveAlarmIds(nativeModule);
    const isAlreadyShowing = activeAlarmIds.includes(alarm.id);

    if (isAlreadyShowing && activeAlarmIds.length === 1 && lastSyncedKey === key) {
      return true;
    }

    // ActivityKit only lets a foregrounded app request a new activity;
    // updating an existing one is allowed from the background.
    if (!isAlreadyShowing && (AppState.currentState !== 'active' || !isActivitiesEnabledBySystem(nativeModule))) {
      return false;
    }

    await nativeModule.startOrUpdate(payload);
    lastSyncedKey = key;
    return true;
  });

  return result === true;
}

/** Ends the activity for `alarmId`, or every checkpoint activity when omitted. */
export async function endCheckpointActivity(alarmId?: string) {
  const nativeModule = getNativeModule();

  if (!nativeModule) {
    return;
  }

  await enqueue(async () => {
    const activeAlarmIds = getActiveAlarmIds(nativeModule);

    if (alarmId ? !activeAlarmIds.includes(alarmId) : activeAlarmIds.length === 0) {
      return;
    }

    await nativeModule.end(alarmId ?? null);
    lastSyncedKey = null;
  });
}

/**
 * Reconciles the Live Activity with the checkpoint list: shows the ringing
 * checkpoint (or one ringing within 15 minutes) and ends anything stale,
 * cleared, missed, paused, or deleted.
 */
export async function syncCheckpointLiveActivity(alarms: Alarm[], options: { now?: number } = {}) {
  const nativeModule = getNativeModule();

  if (!nativeModule) {
    return;
  }

  if (!(await readLiveActivityPreference())) {
    await endCheckpointActivity();
    return;
  }

  const now = options.now ?? Date.now();
  const target = selectLiveActivityAlarm(alarms, now);

  if (!target) {
    await endCheckpointActivity();
    return;
  }

  await startOrUpdateCheckpointActivity(target.alarm, { now });
}
