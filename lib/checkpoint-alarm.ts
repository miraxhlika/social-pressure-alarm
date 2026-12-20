import { randomUUID } from 'expo-crypto';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

/**
 * Bridge to AlarmKit (iOS 26+): real alarms that ring through silent mode and
 * Focus. Nothing in the app depends on it yet besides the ring test screen;
 * checkpoints still use notifications.
 */

export type SystemAlarmAccess = 'unsupported' | 'undetermined' | 'denied' | 'granted';

export type SystemAlarm = {
  id: string;
  isRinging: boolean;
  firesAtMs?: number;
};

type AlarmRequest = {
  id: string;
  title: string;
  firesAtMs: number;
  repeatAfterStopSeconds: number;
  detail?: string;
};

type CheckpointAlarmNativeModule = {
  isSupported(): boolean;
  getAccess(): Exclude<SystemAlarmAccess, 'unsupported'>;
  requestAccess(): Promise<Exclude<SystemAlarmAccess, 'unsupported'>>;
  schedule(request: AlarmRequest): Promise<void>;
  list(): SystemAlarm[];
  cancel(id: string): void;
  getRingLog(): unknown;
  clearRingLog(): void;
};

const installedModule =
  Platform.OS === 'ios' ? requireOptionalNativeModule<CheckpointAlarmNativeModule>('CheckpointAlarm') : null;
/** Null on Android, on web, in Expo Go and below iOS 26. */
const nativeModule = installedModule?.isSupported() ? installedModule : null;

export function getSystemAlarmAccess(): SystemAlarmAccess {
  return nativeModule?.getAccess() ?? 'unsupported';
}

export async function requestSystemAlarmAccess(): Promise<SystemAlarmAccess> {
  return nativeModule ? nativeModule.requestAccess() : 'unsupported';
}

/** Sets one alarm and returns its id. Throws when iOS refuses it. */
export async function scheduleSystemAlarm(request: Omit<AlarmRequest, 'id'>) {
  if (!nativeModule) {
    throw new Error('Alarms need an iPhone with iOS 26 or later.');
  }

  const id = randomUUID();
  await nativeModule.schedule({ ...request, id });
  return id;
}

export function listSystemAlarms(): SystemAlarm[] {
  return nativeModule?.list() ?? [];
}

export function cancelSystemAlarm(id: string) {
  nativeModule?.cancel(id);
}

/** Raw events; read them with `normalizeRingEvents`. */
export function readRingLog(): unknown {
  return nativeModule?.getRingLog() ?? [];
}

export function clearRingLog() {
  nativeModule?.clearRingLog();
}
