import { randomUUID } from 'expo-crypto';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

import type { AlarmAccess } from '@/lib/attention-plan';

/**
 * Bridge to AlarmKit (iOS 26+): real alarms that ring through silent mode and
 * Focus. Checkpoints use it through `lib/alarm-engine.ts`; only the alarm test
 * and the ring test screen set alarms here directly.
 */

export type SystemAlarmAccess = AlarmAccess;

/** Saved natively with each alarm, because iOS keeps only its id and time. */
export type SystemAlarmTag = {
  /** The checkpoint this alarm belongs to. Missing on ring tests. */
  ownerId?: string;
  /** Unique within the checkpoint, for example `weekly` or `2026-12-26T06:00:00.000Z+120`. */
  slot?: string;
  /** Changes whenever the alarm has to be replaced: time, name, sound. */
  signature?: string;
};

export type SystemAlarm = SystemAlarmTag & {
  id: string;
  isRinging: boolean;
  /** Only on alarms with one date. */
  firesAtMs?: number;
  /** Only on alarms that repeat every week, as iOS holds them. */
  weekly?: SystemAlarmWeekly;
};

/** Follows the phone's clock. Days are 0 (Sunday) to 6 (Saturday). */
export type SystemAlarmWeekly = { hour: number; minute: number; days: number[] };

export type SystemAlarmTime = { firesAtMs: number } | { weekly: SystemAlarmWeekly };

export type SystemAlarmRequest = SystemAlarmTag & {
  title: string;
  time: SystemAlarmTime;
  /** A bundled file or an own sound. Left out or not playable, it is Crisp Beacon. */
  soundFileName?: string;
  /** Adds a second button that stops the ring and opens the app, for example "Check in". */
  openAppLabel?: string;
  /**
   * How long a run stays open. With an `ownerId`, stopping the ring sets another a few minutes
   * later, until the window ends or `endRun` is called.
   */
  windowSeconds?: number;
  /** Ring test only: rings once more this long after Stop. */
  repeatAfterStopSeconds?: number;
  /** Saved in the ring log with the alarm. */
  detail?: string;
};

/** `levels` says how loud each part is, from 0 to 1. */
export type InspectedSound = { seconds: number; levels: number[] };

/** Flat, because it crosses to Swift as a record. */
type NativeAlarmRequest = SystemAlarmTag & {
  id: string;
  title: string;
  firesAtMs?: number;
  weeklyHour?: number;
  weeklyMinute?: number;
  weeklyDays?: number[];
  soundFileName?: string;
  openAppLabel?: string;
  windowSeconds?: number;
  repeatAfterStopSeconds: number;
  detail?: string;
};

type CheckpointAlarmNativeModule = {
  isSupported(): boolean;
  getAccess(): Exclude<SystemAlarmAccess, 'unsupported'>;
  requestAccess(): Promise<Exclude<SystemAlarmAccess, 'unsupported'>>;
  schedule(request: NativeAlarmRequest): Promise<void>;
  list(): SystemAlarm[];
  cancel(id: string): void;
  silence(id: string): void;
  silenceAndRingAgain(id: string): Promise<void>;
  endRun(ownerId: string, runStartMs: number): void;
  endStartedRuns(ownerIds: readonly string[]): void;
  reopenRun(ownerId: string, runStartMs: number): void;
  getRingLog(): unknown;
  clearRingLog(): void;
  canAnswerStillUp?(): boolean;
  // Missing in builds without AlarmSound.swift.
  getSoundUri?(fileName: string): string | null;
  inspectSound?(uri: string, count: number): Promise<InspectedSound>;
  saveOwnSound?(uri: string, startSeconds: number): Promise<{ fileName: string; seconds: number }>;
  pruneOwnSounds?(keptFileName: string | null): Promise<void>;
  discardSoundDraft?(uri: string): Promise<void>;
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
export async function scheduleSystemAlarm({ time, repeatAfterStopSeconds = 0, ...request }: SystemAlarmRequest) {
  if (!nativeModule) {
    throw new Error('Alarms need an iPhone with iOS 26 or later.');
  }

  const id = randomUUID();
  await nativeModule.schedule({
    ...request,
    ...('weekly' in time
      ? { weeklyHour: time.weekly.hour, weeklyMinute: time.weekly.minute, weeklyDays: time.weekly.days }
      : { firesAtMs: time.firesAtMs }),
    repeatAfterStopSeconds,
    id,
  });
  return id;
}

export function listSystemAlarms(): SystemAlarm[] {
  return nativeModule?.list() ?? [];
}

/** Removes the alarm for good, also one that is ringing or repeats weekly. */
export function cancelSystemAlarm(id: string) {
  nativeModule?.cancel(id);
}

/** Stops the sound if it is ringing now. A weekly alarm still rings next time. */
export function silenceSystemAlarm(id: string) {
  nativeModule?.silence(id);
}

/**
 * For opening the check-in: stops the sound if it is ringing now and sets another ring a few
 * minutes later, as the Stop button does. Does nothing if it isn't ringing.
 */
export async function silenceAndRingAgain(id: string): Promise<void> {
  await nativeModule?.silenceAndRingAgain(id);
}

/**
 * No ring of this run is set after a Stop any more, not even one being set right now. Call it
 * before cancelling the rings of the run.
 */
export function endRun(ownerId: string, runStartMs: number) {
  nativeModule?.endRun(ownerId, runStartMs);
}

/** Includes a Stop in flight even if iOS no longer lists the stopped ring. */
export function endStartedSystemRuns(ownerIds: readonly string[]) {
  nativeModule?.endStartedRuns(ownerIds);
}

/** Only when deliberately scheduling a future run again. */
export function reopenSystemRun(ownerId: string, runStartMs: number) {
  nativeModule?.reopenRun(ownerId, runStartMs);
}

/** Whether "I'm up" on the Lock Screen ends the alarm natively. Otherwise it has to open the app. */
export function canAnswerStillUpInBackground() {
  return nativeModule?.canAnswerStillUp?.() ?? false;
}

/** Whether this build can play other sounds than Crisp Beacon. */
export function canChangeAlarmSound() {
  return Boolean(nativeModule?.getSoundUri);
}

/** The very file an alarm would play, or null when it can't be played. */
export function getAlarmSoundUri(fileName: string): string | null {
  return nativeModule?.getSoundUri?.(fileName) ?? null;
}

export async function inspectSound(uri: string, count: number): Promise<InspectedSound> {
  if (!nativeModule?.inspectSound) {
    throw new Error('Alarm sounds are unavailable.');
  }
  return nativeModule.inspectSound(uri, count);
}

/** Turns part of a file into a new alarm sound on this phone. */
export async function saveOwnSoundFile(uri: string, startSeconds: number) {
  if (!nativeModule?.saveOwnSound) {
    throw new Error('Alarm sounds are unavailable.');
  }
  return nativeModule.saveOwnSound(uri, startSeconds);
}

/** Removes own sounds except this one and any that an alarm still set would play. */
export async function pruneOwnSoundFiles(keptFileName: string | null) {
  await nativeModule?.pruneOwnSounds?.(keptFileName);
}

/** Removes the copy that a recording or the file picker left behind. */
export async function discardSoundDraft(uri: string) {
  await nativeModule?.discardSoundDraft?.(uri);
}

/** Raw events; read them with `normalizeRingEvents`. */
export function readRingLog(): unknown {
  return nativeModule?.getRingLog() ?? [];
}

export function clearRingLog() {
  nativeModule?.clearRingLog();
}
