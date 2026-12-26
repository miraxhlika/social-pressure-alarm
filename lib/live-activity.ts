import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';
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
  getStartToken(): string | null;
  getPushEnvironment(): PushEnvironment;
  addListener(event: 'onStartToken', listener: () => void): EventSubscription;
  addListener(event: 'onActivityStarted', listener: (event: { alarmId: string }) => void): EventSubscription;
};

/** Which of Apple's servers knows this build's tokens. */
export type PushEnvironment = 'development' | 'production';

export type ShownCard = { alarmId: string; scheduledFor: string };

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
/** The last card this app put up itself, so it can tell when the server did. */
let lastStarted: { alarmId: string; at: number } | null = null;
let shownListener: ((card: ShownCard) => void) | null = null;
let preferenceListener: (() => void) | null = null;

/** iOS reports a new card within moments of the request. */
const OWN_START_MS = 10_000;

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
  preferenceListener?.();

  if (!enabled) {
    await endCheckpointActivity();
  }
}

/** What the server needs to start a card on this phone. Null below iOS 17.2, and until iOS gives it. */
export function getServerCardToken(): { token: string; environment: PushEnvironment } | null {
  try {
    const nativeModule = getNativeModule();
    const token = nativeModule?.getStartToken();
    return nativeModule && token ? { token, environment: nativeModule.getPushEnvironment() } : null;
  } catch {
    return null;
  }
}

/** For keeping the server up to date. Only one listener of each, which `useSocialRuntime` sets. */
export function watchServerCardChanges(listeners: {
  /** The token, or whether cards are wanted at all, may have changed. */
  onChange: () => void;
  /** This app shows the run, so the server doesn't have to. */
  onShown: (card: ShownCard) => void;
}) {
  preferenceListener = listeners.onChange;
  shownListener = listeners.onShown;
  const subscription = getNativeModule()?.addListener('onStartToken', listeners.onChange);

  return () => {
    preferenceListener = null;
    shownListener = null;
    subscription?.remove();
  };
}

/**
 * Tells when the server put a card up. iOS wakes the app for it, and the run may have been checked in
 * here meanwhile, so the caller compares it with the checkpoints on this phone.
 */
export function addServerCardListener(listener: () => void): EventSubscription | null {
  return (
    getNativeModule()?.addListener('onActivityStarted', ({ alarmId }) => {
      if (lastStarted?.alarmId === alarmId && Date.now() - lastStarted.at < OWN_START_MS) {
        return;
      }

      // It isn't the card that was last synced, even when it says the same.
      lastSyncedKey = null;
      listener();
    }) ?? null
  );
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

    if (!isAlreadyShowing) {
      lastStarted = { alarmId: alarm.id, at: Date.now() };
    }

    await nativeModule.startOrUpdate(payload);
    lastSyncedKey = key;

    // Also for a card that was up already, because it can now be about the next run.
    shownListener?.({ alarmId: alarm.id, scheduledFor: new Date(payload.firesAtMs).toISOString() });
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
