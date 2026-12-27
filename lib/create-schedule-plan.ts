import type { RepeatSchedule, RepeatWeekday, UseCaseType } from '../types/alarm';
import {
  ALL_WEEKDAYS,
  WORK_WEEKDAYS,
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

export type RepeatChoice = { repeatSchedule: RepeatSchedule; repeatDays?: RepeatWeekday[] };

/** One tap for the usual sets. "Once" is the set without any days. */
export const REPEAT_PRESETS: readonly { id: string; label: string; days: readonly RepeatWeekday[] }[] = [
  { id: 'once', label: 'Once', days: [] },
  { id: 'daily', label: 'Every day', days: ALL_WEEKDAYS },
  { id: 'weekdays', label: 'Weekdays', days: WORK_WEEKDAYS },
  { id: 'weekends', label: 'Weekends', days: [0, 6] },
];

/** The days that are on. None is a one-time run. */
export function getChosenDays({ repeatSchedule, repeatDays }: RepeatChoice): readonly RepeatWeekday[] {
  return getRepeatRuleDays(getRepeatRule({ repeatSchedule, repeatDays })) ?? [];
}

/** How a set of days is saved: `once` without any, and the same values as ever for every day and weekdays. */
export function chooseDays(days: readonly RepeatWeekday[]): RepeatChoice {
  return days.length === 0 ? { repeatSchedule: 'once' } : canonicalizeRepeatDays(days);
}

export function toggleRepeatDay(choice: RepeatChoice, day: RepeatWeekday): RepeatChoice {
  const days = getChosenDays(choice);
  return chooseDays(days.includes(day) ? days.filter((candidate) => candidate !== day) : [...days, day]);
}

export function getRepeatPreset(choice: RepeatChoice) {
  const days = getChosenDays(choice);
  return REPEAT_PRESETS.find(
    (preset) => preset.days.length === days.length && preset.days.every((day) => days.includes(day))
  )?.id;
}

/** The answer in one or two words: "Every day", "Mon, Wed, Fri", "Once · today". */
export function describeChosenDays(choice: RepeatChoice & { scheduleDate: Date }, now = new Date()) {
  const days = getChosenDays(choice);

  if (days.length > 0) {
    return formatRepeatDays(days);
  }

  const date = formatScheduleDateLabel(choice.scheduleDate, now);
  return `Once · ${date === 'Today' || date === 'Tomorrow' ? date.toLowerCase() : date}`;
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
