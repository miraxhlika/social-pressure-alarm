import type { Alarm, CheckpointAttention, UseCaseType } from '../types/alarm';

/**
 * The rules for how a checkpoint gets someone's attention: a real alarm or a
 * reminder. No React Native imports so Deno can test it.
 */

// The iOS 27.2 simulator sometimes cannot load the default alarm tone, so this bundled one is the
// standard sound, and what any other becomes when it can't be played. AlarmSound.swift repeats it.
export const CHECKPOINT_ALARM_SOUND = 'crisp_beacon.wav';

/** Leaves room to ring again after the first ring is stopped. */
export const MIN_ALARM_GRACE_SECONDS = 300;
export const MIN_REMINDER_GRACE_SECONDS = 15;

const ALARM_USE_CASES: readonly UseCaseType[] = ['wake_up', 'leave_home', 'workout', 'medication'];

/** What a new checkpoint starts as. Existing ones stay as they are. */
export function getDefaultAttention(useCaseType: UseCaseType): CheckpointAttention {
  return ALARM_USE_CASES.includes(useCaseType) ? 'alarm' : 'reminder';
}

export function normalizeAttention(value: unknown): CheckpointAttention | undefined {
  return value === 'alarm' || value === 'reminder' ? value : undefined;
}

export function getMinGraceSeconds(attention: CheckpointAttention) {
  return attention === 'alarm' ? MIN_ALARM_GRACE_SECONDS : MIN_REMINDER_GRACE_SECONDS;
}

export type AlarmAccess = 'unsupported' | 'undetermined' | 'denied' | 'granted';

/**
 * What this phone will really do. `needs-access` was chosen as an alarm but iOS
 * has not allowed alarms, so it falls back to a reminder until it does.
 */
export type AttentionOnThisPhone = 'alarm' | 'reminder' | 'needs-access';

export function resolveAttention(
  alarm: Pick<Alarm, 'attention' | 'isPracticeRun'>,
  access: AlarmAccess,
  isSwitchedOn: boolean
): AttentionOnThisPhone {
  if (alarm.attention !== 'alarm' || alarm.isPracticeRun || access === 'unsupported' || !isSwitchedOn) {
    return 'reminder';
  }

  return access === 'granted' ? 'alarm' : 'needs-access';
}

/**
 * iOS sounds one alarm at a time. A second one that comes due meanwhile stops the first and stays
 * silent itself, until someone taps Stop. In simulator trials playback timed out after 15 minutes.
 * This margin limits overlap. It cannot dismiss a stale alert. See FollowUpTime.swift.
 */
export const RING_DISTANCE_MINUTES = 16;
/** The last ring still leaves this long to check in. */
export const LAST_RING_LEAD_SECONDS = 60;

/**
 * Keep one best-effort backup for a locked phone. An untouched banner can suppress
 * sound even after playback ends, so don't queue a chain behind it. Further rings
 * require an interaction and are scheduled one at a time by FollowUpRing.swift.
 */
export function getRepeatRingOffsets(gracePeriodSeconds: number): number[] {
  const backup = RING_DISTANCE_MINUTES * 60;
  return backup <= gracePeriodSeconds - LAST_RING_LEAD_SECONDS ? [backup] : [];
}
