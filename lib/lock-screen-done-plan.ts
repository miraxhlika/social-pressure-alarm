import type { Alarm } from '../types/alarm';
import { getProof } from './checkpoint-completion';

/**
 * "Done" on a reminder clears a checkpoint without opening the app. The tap is
 * saved on its own first, with its time, and turned into a clear the next time
 * the app's code runs, so a tap inside the window counts however late that is.
 */

/** Keep in sync with `DoneTapStore` in CheckpointDoneTapsModule.swift. */
export type DoneTap = {
  alarmId: string;
  scheduleRevision: number;
  /** When the reminder showed up. A reminder left over from an earlier run must not clear this one. */
  deliveredAtMs: number;
  tappedAtMs: number;
};

/** A reminder can arrive a moment before the phone's clock reaches the run. */
const DELIVERY_TOLERANCE_MS = 60_000;

/**
 * Only for checkpoints that one tap already clears honestly. Waking up needs
 * more than a tap from bed, and codes, steps, tags and checklists need the app.
 */
export function canFinishFromLockScreen(
  alarm: Partial<Pick<Alarm, 'completionMethod' | 'proofMethod' | 'proofTagId' | 'checklistItems' | 'useCaseType'>>
) {
  return (
    alarm.completionMethod === 'confirm' &&
    getProof(alarm) === 'confirm' &&
    (alarm.checklistItems?.length ?? 0) === 0 &&
    alarm.useCaseType !== 'wake_up'
  );
}

export type LockScreenClear = {
  alarmId: string;
  scheduledFor: string;
  capturedAt: string;
};

export function planLockScreenClears(alarms: readonly Alarm[], taps: readonly DoneTap[]): LockScreenClear[] {
  const clears = new Map<string, LockScreenClear>();

  for (const tap of taps) {
    const alarm = alarms.find((candidate) => candidate.id === tap.alarmId);

    if (
      !alarm?.isActive ||
      !alarm.scheduledFor ||
      alarm.scheduleRevision !== tap.scheduleRevision ||
      !canFinishFromLockScreen(alarm) ||
      clears.has(alarm.id)
    ) {
      continue;
    }

    const opensAt = new Date(alarm.scheduledFor).getTime();
    const closesAt = opensAt + alarm.gracePeriodSeconds * 1000;

    if (tap.deliveredAtMs < opensAt - DELIVERY_TOLERANCE_MS || tap.tappedAtMs > closesAt) {
      continue;
    }

    clears.set(alarm.id, {
      alarmId: alarm.id,
      scheduledFor: alarm.scheduledFor,
      capturedAt: new Date(Math.max(tap.tappedAtMs, opensAt)).toISOString(),
    });
  }

  return [...clears.values()];
}

export function normalizeDoneTaps(value: unknown): DoneTap[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((tap): tap is DoneTap => {
    const candidate = tap as Partial<DoneTap> | null;
    return (
      typeof candidate === 'object' &&
      candidate !== null &&
      typeof candidate.alarmId === 'string' &&
      Number.isFinite(candidate.scheduleRevision) &&
      Number.isFinite(candidate.deliveredAtMs) &&
      Number.isFinite(candidate.tappedAtMs)
    );
  });
}
