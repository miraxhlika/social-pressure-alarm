import type { RepeatSchedule, RepeatWeekday, UseCaseType } from '../types/alarm';
import {
  canonicalizeRepeatDays,
  formatRepeatDays,
  getRepeatRule,
  getRepeatRuleDays,
} from './alarm-schedule';
import { getRoutineStartTime } from './first-setup-plan';

/**
 * When a checkpoint in the form runs: its time, its days and the date of a one-time run. No React
 * Native imports so Deno can test it.
 */

export const MAX_ONE_TIME_DAYS_AHEAD = 365;

// Starting point the first time someone switches to custom days.
export const DEFAULT_CUSTOM_REPEAT_DAYS: RepeatWeekday[] = [1, 3, 5];

export type QuickTimePreset =
  | { id: string; kind: 'fixed'; label: string; hour: number; minute: number }
  | { id: string; kind: 'relative'; label: string; offsetMinutes: number };

export const QUICK_TIME_PRESETS: readonly QuickTimePreset[] = [
  { id: '06:30', kind: 'fixed', label: '6:30', hour: 6, minute: 30 },
  { id: '07:00', kind: 'fixed', label: '7:00', hour: 7, minute: 0 },
  { id: '08:00', kind: 'fixed', label: '8:00', hour: 8, minute: 0 },
  { id: '09:00', kind: 'fixed', label: '9:00', hour: 9, minute: 0 },
  { id: '18:00', kind: 'fixed', label: '18:00', hour: 18, minute: 0 },
  { id: 'plus-15m', kind: 'relative', label: '+15m', offsetMinutes: 15 },
];

/** The next full hour. */
export function createInitialTime(now = new Date()) {
  const nextTime = new Date(now);
  nextTime.setHours(nextTime.getHours() + 1, 0, 0, 0);
  return nextTime;
}

export function createFirstRunTime(useCaseType: UseCaseType, now = new Date()) {
  const nextTime = new Date(now);
  const { hour, minute } = getRoutineStartTime(useCaseType, nextTime);
  nextTime.setHours(hour, minute, 0, 0);
  return nextTime;
}

export function startOfLocalDay(date: Date) {
  const nextDate = new Date(date);
  nextDate.setHours(0, 0, 0, 0);
  return nextDate;
}

export function addLocalDays(date: Date, days: number) {
  const nextDate = startOfLocalDay(date);
  nextDate.setDate(nextDate.getDate() + days);
  return nextDate;
}

export function isSameLocalDay(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

export function combineDateAndTime(date: Date, time: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes(), 0, 0);
}

// Without an explicit date, a one-time checkpoint runs at the next occurrence of
// its time: today if that is still ahead, otherwise tomorrow.
export function getDefaultScheduleDate(time: Date, now = new Date()) {
  const today = startOfLocalDay(now);
  return combineDateAndTime(today, time).getTime() > now.getTime() ? today : addLocalDays(today, 1);
}

export function formatScheduleDateLabel(date: Date, now = new Date()) {
  if (isSameLocalDay(date, now)) {
    return 'Today';
  }

  if (isSameLocalDay(date, addLocalDays(now, 1))) {
    return 'Tomorrow';
  }

  return date.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
}

export function normalizeRepeatScheduleParam(value: string | undefined, fallback: RepeatSchedule) {
  return value === 'daily' || value === 'weekdays' || value === 'once' ? value : fallback;
}

export function getRepeatLabel(repeatSchedule: RepeatSchedule, repeatDays: readonly RepeatWeekday[]) {
  switch (repeatSchedule) {
    case 'daily':
      return 'Daily';
    case 'weekdays':
      return 'Weekdays';
    case 'custom':
      return formatRepeatDays(repeatDays);
    default:
      return 'Once';
  }
}

export type RepeatChoice = { repeatSchedule: RepeatSchedule; repeatDays?: RepeatWeekday[] };

/** Snaps to the matching preset: all seven is Daily, Mon–Fri is Weekdays. Null when no day would be left. */
export function toggleRepeatDay(
  { repeatSchedule, repeatDays }: RepeatChoice,
  day: RepeatWeekday
): RepeatChoice | null {
  const currentDays = getRepeatRuleDays(getRepeatRule({ repeatSchedule, repeatDays })) ?? [];
  const nextDays = currentDays.includes(day)
    ? currentDays.filter((candidate) => candidate !== day)
    : [...currentDays, day];

  return nextDays.length === 0 ? null : canonicalizeRepeatDays(nextDays);
}

export function getOneTimeError(
  { repeatSchedule, scheduleDate, time }: { repeatSchedule: RepeatSchedule; scheduleDate: Date; time: Date },
  now = Date.now()
) {
  if (repeatSchedule !== 'once') {
    return undefined;
  }

  return combineDateAndTime(scheduleDate, time).getTime() <= now
    ? 'That time has already passed. Pick a later time or date.'
    : undefined;
}
