import type { Alarm } from '../types/alarm';
import { createNextOccurrenceDate, getDeviceTimezone, getRepeatRule, getRepeatRuleDays, getZonedParts } from './alarm-schedule';
import { RING_DISTANCE_MINUTES } from './attention-plan';

/**
 * Two checkpoints whose alarms start close together would silence each other, so only one of them
 * can be an alarm. No React Native imports so Deno can test it.
 */

type Start = Pick<Alarm, 'hour' | 'minute' | 'repeatSchedule' | 'repeatDays'> & {
  id?: string;
  scheduledFor?: string | null;
  timezone?: string;
};

const DAY_MINUTES = 24 * 60;
const WEEK_MINUTES = 7 * DAY_MINUTES;
const RING_DISTANCE_MS = RING_DISTANCE_MINUTES * 60 * 1000;

/** The date of a one-time checkpoint. Null for one that repeats. */
function getSingleStart(start: Start, now: Date) {
  if (getRepeatRule(start) !== 'once') {
    return null;
  }

  const saved = start.scheduledFor ? new Date(start.scheduledFor) : null;
  return saved && !Number.isNaN(saved.getTime())
    ? saved
    : createNextOccurrenceDate(start.hour, start.minute, 'once', now, start.timezone);
}

/** Minutes into the week, from Sunday 00:00. */
function getWeekMinutes(start: Start, now: Date) {
  const single = getSingleStart(start, now);

  if (single) {
    const { year, month, day, hour, minute } = getZonedParts(single, start.timezone ?? getDeviceTimezone());
    return [new Date(Date.UTC(year, month - 1, day)).getUTCDay() * DAY_MINUTES + hour * 60 + minute];
  }

  return (getRepeatRuleDays(getRepeatRule(start)) ?? []).map(
    (day) => day * DAY_MINUTES + start.hour * 60 + start.minute
  );
}

export function areStartsTooClose(left: Start, right: Start, now = new Date()) {
  const leftSingle = getSingleStart(left, now);
  const rightSingle = getSingleStart(right, now);

  if (leftSingle && rightSingle) {
    return Math.abs(leftSingle.getTime() - rightSingle.getTime()) < RING_DISTANCE_MS;
  }

  const rightMinutes = getWeekMinutes(right, now);
  return getWeekMinutes(left, now).some((leftMinute) =>
    rightMinutes.some((rightMinute) => {
      const gap = Math.abs(leftMinute - rightMinute);
      return Math.min(gap, WEEK_MINUTES - gap) < RING_DISTANCE_MINUTES;
    })
  );
}

/** The alarm that is in the way. `ringing` are the other checkpoints that ring on this phone. */
export function findCrowdingAlarm<T extends Start>(start: Start, ringing: readonly T[], now = new Date()): T | null {
  return ringing.find((other) => other.id !== start.id && areStartsTooClose(start, other, now)) ?? null;
}
