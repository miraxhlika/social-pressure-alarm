import { EARLY_CHECK_IN_MS } from './early-check-in';

/**
 * Rules for checking in by walking. The phone counts the steps; this decides
 * which of them belong to the run. No React Native imports so Deno can test it.
 */

/** Enough to be out of bed and in another room. The same for everyone, so there is nothing to set. */
export const STEPS_TO_WALK = 30;

/** `denied` can only be changed in Settings. `unavailable` means this phone can't count steps. */
export type StepAccess = 'granted' | 'denied' | 'undetermined' | 'unavailable';

/** Steps since a moment, as the phone reports them: always the total, never the new ones. */
export type StepReading = { sinceMs: number; steps: number };

/** The most steps seen for one start. */
export type StepCount = StepReading;

/** With no answer at all by then, the counter is broken. An answer of 0 steps is an answer. */
export const STEP_ANSWER_WAIT_MS = 15_000;
const HAPTIC_EVERY_STEPS = 5;
const ANNOUNCE_EVERY_STEPS = 10;
/** Many steps at once go by fast and slow down for the last few. */
const CATCH_UP_MS = 500;
const MAX_STEP_MS = 90;

/**
 * From when steps count: the start of the run, or the start of the early check-in when the screen is
 * opened before the run. Decided once per screen, so passing the start of the run takes nothing away.
 */
export function getStepsStart(scheduledFor: string | undefined, now: number) {
  const opensAt = new Date(scheduledFor ?? '').getTime();

  if (!Number.isFinite(opensAt)) {
    return now;
  }

  return Math.min(now, now < opensAt ? opensAt - EARLY_CHECK_IN_MS : opensAt);
}

export function startStepCount(sinceMs: number): StepCount {
  return { sinceMs, steps: 0 };
}

/**
 * Takes a new total. It never goes down, because the live count can trail the one just read from the
 * phone's history, and a total that belongs to another run is ignored.
 */
export function addStepReading(count: StepCount, reading: StepReading): StepCount {
  const steps = Math.floor(reading.steps);

  return reading.sinceMs === count.sinceMs && Number.isFinite(steps) && steps > count.steps
    ? { ...count, steps }
    : count;
}

export function hasWalkedEnough(steps: number) {
  return steps >= STEPS_TO_WALK;
}

/**
 * What the screen offers. Nobody may be stuck: a phone that can't count, or isn't allowed to, falls
 * back to the button.
 */
export function getWalkMode({
  access,
  hasAnswered,
  hasFailed,
  waitedMs,
}: {
  access: StepAccess;
  hasAnswered: boolean;
  hasFailed: boolean;
  waitedMs: number;
}): 'walk' | 'ask' | 'button' {
  if (access === 'undetermined') {
    return 'ask';
  }

  if (access !== 'granted') {
    return 'button';
  }

  return !hasAnswered && (hasFailed || waitedMs >= STEP_ANSWER_WAIT_MS) ? 'button' : 'walk';
}

/** The figure catches up one step at a time, so steps that arrive together still read as walking. */
export function getStepDelayMs(shown: number, steps: number) {
  const behind = Math.min(steps, STEPS_TO_WALK) - shown;
  return behind > 0 ? Math.min(MAX_STEP_MS, Math.floor(CATCH_UP_MS / behind)) : null;
}

/** How long the figures still need, so the screen can wait for the last mark to light. */
export function getCatchUpMs(shown: number, steps: number) {
  let total = 0;
  let next = shown;

  for (let delay = getStepDelayMs(next, steps); delay !== null; delay = getStepDelayMs(next, steps)) {
    total += delay;
    next += 1;
  }

  return total;
}

function crosses(previous: number, next: number, every: number) {
  return Math.floor(next / every) > Math.floor(previous / every);
}

export function shouldTapForSteps(previous: number, next: number) {
  return next < STEPS_TO_WALK && crosses(previous, next, HAPTIC_EVERY_STEPS);
}

/** For VoiceOver, now and then rather than at every step. The end has its own announcement. */
export function getStepAnnouncement(previous: number, next: number) {
  return next < STEPS_TO_WALK && crosses(previous, next, ANNOUNCE_EVERY_STEPS)
    ? `${next} steps. ${STEPS_TO_WALK - next} to go.`
    : null;
}

/** For the forms and the checkpoint's page, before the run. Null when steps can be counted. */
export function getWalkFallbackNote(access: StepAccess) {
  switch (access) {
    case 'denied':
      return 'Step counting is off, so you’ll hold a button to check in instead. To walk, allow Motion & Fitness in Settings.';
    case 'unavailable':
      return 'This phone can’t count steps, so here you’ll hold a button to check in instead.';
    default:
      return null;
  }
}
