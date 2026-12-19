import type { Alarm, AlarmStore } from '../types/alarm';
import { getCountedMisses, getFailureOccurrenceTimestamp, getSuccessOccurrenceTimestamp } from './alarm-history';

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

/** Past this, the next checkpoint is tomorrow's business and the track stays unlit. */
const LIT_SPAN_MINUTES = 12 * 60;

/** Whether what is left until `target` is close enough to light up. A night's sleep is, a whole day is not. */
export function isWithinLitSpan(now: number, target: number) {
  return (target - now + 1440) % 1440 <= LIT_SPAN_MINUTES;
}

/** Walk forwards to a scheduled time, or from the start of an open check-in to now. */
export function isDayScaleTickActive(tick: number, now: number, target: number, live: boolean, futureDay: boolean) {
  const start = live ? target : now;
  const end = live ? now : target;
  return start > end || (!live && futureDay)
    ? tick >= start || tick <= end
    : tick >= start && tick <= end;
}

/** Degrees clockwise from the top of a 24-hour dial with noon at the top, so the hand follows the sun. */
export function getDialAngle(minutesOfDay: number) {
  return ((minutesOfDay / 1440) * 360 + 180) % 360;
}

/** Night quarter hours are printed as dots instead of lines. */
export function isNightMinute(minutesOfDay: number) {
  return minutesOfDay < 360 || minutesOfDay > 1200;
}

/**
 * Marks for the dial, at most one per checkpoint and time. A daily checkpoint that is already cleared
 * or missed today is due again tomorrow at the same place, so what happened today keeps the mark.
 */
export function getDialMarks<T extends { alarmId: string; minutesOfDay: number; status: string }>(events: T[]) {
  const isResolved = (event: T) => event.status === 'completed' || event.status === 'missed';

  return events.filter(
    (event) =>
      event.status !== 'upcoming' ||
      !events.some(
        (other) => isResolved(other) && other.alarmId === event.alarmId && other.minutesOfDay === event.minutesOfDay
      )
  );
}

export type DayRun = { alarmId: string; minutesOfDay: number; status: 'completed' | 'missed' | 'upcoming' };

/** Every run of one calendar day in the order of the day: what was cleared, what was missed, what is left. */
export function getDayRuns(
  store: Pick<AlarmStore, 'alarms' | 'successHistory' | 'failureHistory'>,
  day = new Date()
): DayRun[] {
  const runs = [
    ...store.successHistory.map((entry) => ({
      alarmId: entry.alarmId,
      at: new Date(getSuccessOccurrenceTimestamp(entry)),
      status: 'completed' as const,
    })),
    ...getCountedMisses(store.failureHistory).map((entry) => ({
      alarmId: entry.alarmId,
      at: new Date(getFailureOccurrenceTimestamp(entry)),
      status: 'missed' as const,
    })),
    ...store.alarms
      .filter((alarm) => alarm.isActive && alarm.scheduledFor)
      .map((alarm) => ({ alarmId: alarm.id, at: new Date(alarm.scheduledFor!), status: 'upcoming' as const })),
  ]
    .filter((run) => run.at.toDateString() === day.toDateString())
    .sort((left, right) => left.at.getTime() - right.at.getTime())
    .map(({ alarmId, at, status }) => ({ alarmId, minutesOfDay: getMinutesOfDay(at), status }));

  return getDialMarks(runs);
}

/** A day that had several checkpoints and lost none of them. One on its own is just a check-in. */
export function isDayCleared(runs: DayRun[]) {
  return runs.length > 1 && runs.every((run) => run.status === 'completed');
}
