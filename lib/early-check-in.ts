import type { Alarm } from '../types/alarm';

/**
 * How long before a run it can already be cleared. Long enough for someone who
 * is up before their alarm, short enough that it still means the same routine.
 */
export const EARLY_CHECK_IN_MS = 15 * 60 * 1000;

/** Milliseconds until the run opens, or null when it cannot be checked in early. */
export function getEarlyCheckInLead(alarm: Pick<Alarm, 'isActive' | 'scheduledFor'>, now = Date.now()) {
  if (!alarm.isActive || !alarm.scheduledFor) {
    return null;
  }

  const lead = new Date(alarm.scheduledFor).getTime() - now;
  return lead > 0 && lead <= EARLY_CHECK_IN_MS ? lead : null;
}

export function canCheckInEarly(alarm: Pick<Alarm, 'isActive' | 'scheduledFor'>, now = Date.now()) {
  return getEarlyCheckInLead(alarm, now) !== null;
}
