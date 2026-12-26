import type { Alarm } from '../types/alarm';
import { getProof } from './checkpoint-completion';
import { STEPS_TO_WALK } from './checkpoint-steps-plan';
import { getEnteredPlace } from './checkpoint-templates';

/**
 * Pure planning for the checkpoint Live Activity: which checkpoint to show and
 * what to send to ActivityKit. No React Native imports so Deno can test it.
 */

/** Start the Live Activity this long before a checkpoint rings (app foregrounded). */
export const LIVE_ACTIVITY_LEAD_MS = 15 * 60 * 1000;
export const DEFAULT_APP_SCHEME = 'socialpressurealarm';

export type CheckpointActivityBadgeKind = 'scan' | 'checklist' | 'confirm';
export type CheckpointActivityPhase = 'upcoming' | 'live';

/** Mirrors `CheckpointActivityPayload` in CheckpointLiveActivityModule.swift. */
export type CheckpointActivityPayload = {
  alarmId: string;
  title: string;
  badgeKind: CheckpointActivityBadgeKind;
  badgeLabel: string;
  placeHint: string;
  firesAtMs: number;
  deadlineMs: number;
  ringingUrl: string;
};

type PlannableAlarm = Pick<
  Alarm,
  | 'id'
  | 'label'
  | 'isActive'
  | 'scheduledFor'
  | 'gracePeriodSeconds'
  | 'completionMethod'
  | 'proofCodeType'
  | 'proofMethod'
  | 'proofTagId'
  | 'checklistItems'
  | 'placeObject'
  | 'useCaseType'
>;

export function getCheckpointActivityWindow(alarm: PlannableAlarm) {
  if (!alarm.scheduledFor) {
    return null;
  }

  const firesAtMs = new Date(alarm.scheduledFor).getTime();

  if (!Number.isFinite(firesAtMs)) {
    return null;
  }

  return {
    firesAtMs,
    deadlineMs: firesAtMs + Math.max(0, alarm.gracePeriodSeconds) * 1000,
  };
}

export function getCheckpointActivityPhase(
  alarm: PlannableAlarm,
  now: number
): CheckpointActivityPhase | null {
  if (!alarm.isActive) {
    return null;
  }

  const window = getCheckpointActivityWindow(alarm);

  if (!window) {
    return null;
  }

  if (now < window.firesAtMs) {
    return window.firesAtMs - now <= LIVE_ACTIVITY_LEAD_MS ? 'upcoming' : null;
  }

  return now <= window.deadlineMs ? 'live' : null;
}

/**
 * The checkpoint the Live Activity should show: the earliest one that is
 * ringing, otherwise the earliest one ringing within the next 15 minutes.
 */
export function selectLiveActivityAlarm<T extends PlannableAlarm>(alarms: T[], now: number) {
  let best: { alarm: T; phase: CheckpointActivityPhase; firesAtMs: number } | null = null;

  for (const alarm of alarms) {
    const phase = getCheckpointActivityPhase(alarm, now);
    const window = getCheckpointActivityWindow(alarm);

    if (!phase || !window) {
      continue;
    }

    const isBetter =
      !best ||
      (phase === 'live' && best.phase === 'upcoming') ||
      (phase === best.phase && window.firesAtMs < best.firesAtMs);

    if (isBetter) {
      best = { alarm, phase, firesAtMs: window.firesAtMs };
    }
  }

  return best ? { alarm: best.alarm, phase: best.phase } : null;
}

export function getCheckpointActivityBadge(
  alarm: Pick<
    PlannableAlarm,
    'completionMethod' | 'proofCodeType' | 'proofMethod' | 'proofTagId' | 'checklistItems'
  >
): { kind: CheckpointActivityBadgeKind; label: string } {
  const proof = getProof(alarm);
  const hasChecklist = (alarm.checklistItems?.length ?? 0) > 0;

  // Walking or reaching a tag takes getting up, so the list never hides it.
  if (hasChecklist && proof !== 'walk' && proof !== 'tag') {
    return { kind: 'checklist', label: 'Checklist' };
  }

  const suffix = hasChecklist ? ' and checklist' : '';

  // The kinds are fixed in the widget, so walking and tags share the one for opening the app.
  switch (proof) {
    case 'scan':
      return { kind: 'scan', label: alarm.proofCodeType === 'barcode' ? 'Barcode Scan' : 'QR Scan' };
    case 'walk':
      return { kind: 'confirm', label: `Walk ${STEPS_TO_WALK} steps${suffix}` };
    case 'tag':
      return { kind: 'confirm', label: `Tap your tag${suffix}` };
    default:
      return { kind: 'confirm', label: 'Open to check in' };
  }
}

/** `/ringing` itself sends a checkpoint that isn't due yet to its details. */
export function buildCheckpointDeepLink(alarmId: string, scheme = DEFAULT_APP_SCHEME) {
  return `${scheme}://ringing?alarmId=${encodeURIComponent(alarmId)}`;
}

export function buildCheckpointActivityPayload(
  alarm: PlannableAlarm,
  scheme = DEFAULT_APP_SCHEME
): CheckpointActivityPayload | null {
  const window = getCheckpointActivityWindow(alarm);

  if (!window) {
    return null;
  }

  const badge = getCheckpointActivityBadge(alarm);

  return {
    alarmId: alarm.id,
    title: alarm.label.trim() || 'Checkpoint',
    badgeKind: badge.kind,
    badgeLabel: badge.label,
    placeHint: getEnteredPlace(alarm),
    firesAtMs: window.firesAtMs,
    deadlineMs: window.deadlineMs,
    ringingUrl: buildCheckpointDeepLink(alarm.id, scheme),
  };
}

/**
 * Stable key so identical payloads skip a redundant ActivityKit update. The
 * phase is part of the key so the native side moves the stale date from
 * `firesAt` to `deadline` once the checkpoint goes live.
 */
export function getCheckpointActivityPayloadKey(
  payload: CheckpointActivityPayload,
  phase: CheckpointActivityPhase
) {
  return [
    phase,
    payload.alarmId,
    payload.title,
    payload.badgeKind,
    payload.badgeLabel,
    payload.placeHint,
    payload.firesAtMs,
    payload.deadlineMs,
  ].join('|');
}
