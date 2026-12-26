import type { Alarm } from '../types/alarm';
import { parseRingSlot } from './alarm-engine-plan';

/**
 * The emergency stop: ending an alarm without checking in. Slow on purpose, so it can't happen by
 * accident, and never stuck, so it always can. No React Native imports so Deno can test it.
 */

export const EMERGENCY_STOP_MS = 10_000;

/** `countdown` is the same wait without holding, for anyone who can't keep a finger down. */
export type StopWay = 'hold' | 'countdown';
export type StopNote = 'let-go' | 'cancelled' | 'left-app' | 'still-on';
export type UnsavedReason = 'not-saved' | 'no-checkpoint';

export type EmergencyStopState =
  | { phase: 'closed' }
  | { phase: 'ready'; way: StopWay; note?: StopNote }
  | { phase: 'running'; way: StopWay; startedAtMs: number }
  /** Ending the rings. Nothing is recorded yet. */
  | { phase: 'stopping'; way: StopWay }
  /** The rings have ended, and stay ended whatever happens next. */
  | { phase: 'saving' }
  | { phase: 'unsaved'; reason: UnsavedReason };

export type EmergencyStopEvent =
  | { type: 'open'; way: StopWay }
  | { type: 'close' }
  | { type: 'choose-countdown' }
  | { type: 'start'; atMs: number }
  /** The finger lifted, or the countdown was cancelled. */
  | { type: 'end' }
  | { type: 'leave-app' }
  /** The gesture itself measured the full hold. */
  | { type: 'hold-done' }
  | { type: 'tick'; atMs: number }
  | { type: 'rings-ended' }
  | { type: 'rings-still-on' }
  /** A check-in or a miss was already being saved, and takes over from here. */
  | { type: 'already-saving' }
  | { type: 'not-saved'; reason: UnsavedReason };

/** Returns the same object when the event doesn't apply, so a late one changes nothing. */
export function stepEmergencyStop(state: EmergencyStopState, event: EmergencyStopEvent): EmergencyStopState {
  switch (state.phase) {
    case 'closed':
      return event.type === 'open' ? { phase: 'ready', way: event.way } : state;
    case 'ready':
      switch (event.type) {
        case 'close':
          return { phase: 'closed' };
        case 'choose-countdown':
          return { phase: 'ready', way: 'countdown' };
        case 'start':
          return { phase: 'running', way: state.way, startedAtMs: event.atMs };
        default:
          return state;
      }
    case 'running':
      switch (event.type) {
        case 'close':
          return { phase: 'closed' };
        case 'end':
          return { phase: 'ready', way: state.way, note: state.way === 'hold' ? 'let-go' : 'cancelled' };
        case 'leave-app':
          return { phase: 'ready', way: state.way, note: 'left-app' };
        case 'hold-done':
          return state.way === 'hold' ? { phase: 'stopping', way: state.way } : state;
        case 'tick':
          return state.way === 'countdown' && event.atMs - state.startedAtMs >= EMERGENCY_STOP_MS
            ? { phase: 'stopping', way: state.way }
            : state;
        default:
          return state;
      }
    case 'stopping':
      if (event.type === 'rings-ended') return { phase: 'saving' };
      return event.type === 'rings-still-on' ? { phase: 'ready', way: state.way, note: 'still-on' } : state;
    case 'saving':
      if (event.type === 'already-saving') return { phase: 'closed' };
      return event.type === 'not-saved' ? { phase: 'unsaved', reason: event.reason } : state;
    case 'unsaved':
      return event.type === 'close' ? { phase: 'closed' } : state;
  }
}

/** Shows 1 until it is really over, because only the stop itself may say it is done. */
export function getStopSecondsLeft(state: EmergencyStopState, now: number) {
  if (state.phase !== 'running') {
    return EMERGENCY_STOP_MS / 1000;
  }

  const secondsLeft = Math.ceil((EMERGENCY_STOP_MS - (now - state.startedAtMs)) / 1000);
  return Math.min(EMERGENCY_STOP_MS / 1000, Math.max(1, secondsLeft));
}

/** One tick a second, a little firmer as the end comes closer. */
export function getStopHaptic(secondsLeft: number): 'selection' | 'tap' | 'medium' {
  if (secondsLeft > 6) return 'selection';
  return secondsLeft > 3 ? 'tap' : 'medium';
}

/** Spoken during the countdown. Every second would talk over the way to cancel. */
export function getStopAnnouncement(secondsLeft: number) {
  if (secondsLeft === 5) return '5 seconds left';
  return secondsLeft <= 3 ? String(secondsLeft) : null;
}

/** A run rings for at most 45 minutes after its start, so this covers one whose times aren't known. */
const UNKNOWN_RUN_MS = 60 * 60 * 1000;

type SetRing = { id: string; ownerId?: string; slot?: string; isRinging: boolean; firesAtMs?: number };

/**
 * The rings left in one run, read from what iOS holds. Used to make sure they are gone, and when the
 * checkpoint can't be loaded. A weekly alarm is only silenced, so the runs after this one still ring.
 */
export function pickRingsToStop(
  rings: readonly SetRing[],
  alarmId: string,
  run: Pick<Alarm, 'scheduledFor' | 'gracePeriodSeconds'> | null,
  now: number
) {
  const startMs = run?.scheduledFor ? new Date(run.scheduledFor).getTime() : Number.NaN;
  const endMs = run && Number.isFinite(startMs) ? startMs + run.gracePeriodSeconds * 1000 : now + UNKNOWN_RUN_MS;
  const owned = rings.filter((ring) => ring.ownerId === alarmId);
  const cancelIds: string[] = [];
  const silenceIds: string[] = [];

  for (const ring of owned) {
    const slot = parseRingSlot(ring.slot);
    const isOfRun = Number.isFinite(startMs) && slot
      ? slot.runMs === startMs
      : ring.firesAtMs !== undefined && ring.firesAtMs <= endMs;

    if (isOfRun) {
      cancelIds.push(ring.id);
    } else if (ring.isRinging) {
      silenceIds.push(ring.id);
    }
  }

  return { cancelIds, silenceIds };
}
