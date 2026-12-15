import type { RepeatWeekday } from '../types/alarm';
import { createNextOccurrenceDate, getRepeatRuleDays, type RepeatRule } from './alarm-schedule';

/**
 * Repeating reminders fire on every repeat day, whether or not that run still
 * needs one. A run can be dealt with before its reminder: checked in early,
 * skipped, or paused until a later date. Its weekday is then held: the repeating
 * reminder is swapped for dated ones that start from the next run that counts.
 */

/** Dated reminders set for held days, so they keep coming for a while if the app is not opened. */
export const HELD_RUN_COUNT = 7;

/** No window is longer than this, so a run older than it has no reminder left to send. */
const MAX_WINDOW_MS = 60 * 60 * 1000;

export type HeldRemindersInput = {
  /** The next run that counts. */
  scheduledFor: Date;
  hour: number;
  minute: number;
  repeat: RepeatRule;
  timezone: string;
  now: Date;
};

/**
 * Repeat days whose next reminder belongs to a run before `scheduledFor`.
 * `getFireTime` says when this kind of reminder fires for a run; by default, at the run itself.
 */
export function getHeldDays(
  input: HeldRemindersInput,
  getFireTime: (run: Date) => Date = (run) => run
): RepeatWeekday[] {
  return (getRepeatRuleDays(input.repeat) ?? []).filter((day) => {
    const nextRunOnDay = (after: Date) =>
      createNextOccurrenceDate(input.hour, input.minute, { days: [day] }, after, input.timezone);
    let run = nextRunOnDay(new Date(input.now.getTime() - MAX_WINDOW_MS));

    // A reminder sent the evening before may already be gone for the nearest run.
    for (let skipped = 0; skipped < 3 && getFireTime(run).getTime() <= input.now.getTime(); skipped += 1) {
      run = nextRunOnDay(run);
    }

    return run.getTime() < input.scheduledFor.getTime();
  });
}

/** The first runs from `scheduledFor` on that fall on held days, earliest first. */
export function getHeldRuns(input: HeldRemindersInput, heldDays: readonly RepeatWeekday[]): Date[] {
  if (heldDays.length === 0) {
    return [];
  }

  const runs: Date[] = [];
  let after = new Date(input.scheduledFor.getTime() - 1);

  while (runs.length < HELD_RUN_COUNT) {
    after = createNextOccurrenceDate(input.hour, input.minute, { days: heldDays }, after, input.timezone);
    runs.push(after);
  }

  return runs;
}
