import type { Alarm } from '../types/alarm';

const DAY_IN_MS = 24 * 60 * 60 * 1000;

function getMinutesOfDay(date: Date) {
  return date.getHours() * 60 + date.getMinutes();
}

/**
 * Where a run sits on Today's 24-hour line, or null when it does not belong there. The line only has
 * times on it, so a run further off than the next 24 hours, or from an earlier day, would look like
 * one today. `isLive` keeps a run that opened just before midnight.
 */
export function getDayScaleMinutes(
  alarm: Pick<Alarm, 'scheduledFor' | 'hour' | 'minute'> | null,
  now: Date,
  isLive = false
) {
  if (!alarm) {
    return null;
  }

  const scheduled = alarm.scheduledFor ? new Date(alarm.scheduledFor) : null;

  if (!scheduled || Number.isNaN(scheduled.getTime())) {
    return alarm.hour * 60 + alarm.minute;
  }

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const isOnLine = scheduled.getTime() >= startOfToday && scheduled.getTime() < now.getTime() + DAY_IN_MS;

  return isOnLine || isLive ? getMinutesOfDay(scheduled) : null;
}
