import type { RepeatSchedule, RepeatWeekday } from '../types/alarm';

/**
 * What the occurrence math needs to know about a repeat: a preset, or the
 * explicit set of days for a `custom` schedule. Build it with `getRepeatRule`.
 */
export type RepeatRule = Exclude<RepeatSchedule, 'custom'> | { days: readonly RepeatWeekday[] };

export const ALL_WEEKDAYS: readonly RepeatWeekday[] = [0, 1, 2, 3, 4, 5, 6];
export const WORK_WEEKDAYS: readonly RepeatWeekday[] = [1, 2, 3, 4, 5];

function isRepeatWeekday(value: unknown): value is RepeatWeekday {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6;
}

/** Sorted, de-duplicated, valid weekdays (unknown input is dropped). */
export function normalizeRepeatDays(days: unknown): RepeatWeekday[] {
  if (!Array.isArray(days)) {
    return [];
  }

  return [...new Set(days.filter(isRepeatWeekday))].sort((a, b) => a - b);
}

function sameDays(a: readonly RepeatWeekday[], b: readonly RepeatWeekday[]) {
  return a.length === b.length && a.every((day, index) => day === b[index]);
}

/**
 * Collapses a picked set of days into the canonical schedule: every day is
 * `daily`, Mon–Fri is `weekdays`, anything else is `custom`.
 */
export function canonicalizeRepeatDays(days: unknown): { repeatSchedule: RepeatSchedule; repeatDays?: RepeatWeekday[] } {
  const normalized = normalizeRepeatDays(days);

  if (sameDays(normalized, ALL_WEEKDAYS)) {
    return { repeatSchedule: 'daily' };
  }

  if (sameDays(normalized, WORK_WEEKDAYS)) {
    return { repeatSchedule: 'weekdays' };
  }

  return { repeatSchedule: 'custom', repeatDays: normalized };
}

/**
 * Normalizes a stored schedule (local store or Supabase row). Custom days are
 * canonicalized; a custom schedule with no usable days falls back to every day
 * rather than going silent, and unknown values become one-time.
 */
export function normalizeRepeat(
  repeatSchedule: unknown,
  repeatDays: unknown
): { repeatSchedule: RepeatSchedule; repeatDays?: RepeatWeekday[] } {
  if (repeatSchedule === 'custom') {
    const canonical = canonicalizeRepeatDays(repeatDays);
    return canonical.repeatDays?.length === 0 ? { repeatSchedule: 'daily' } : canonical;
  }

  return { repeatSchedule: repeatSchedule === 'daily' || repeatSchedule === 'weekdays' ? repeatSchedule : 'once' };
}

export function getRepeatRule(input: { repeatSchedule: RepeatSchedule; repeatDays?: readonly unknown[] }): RepeatRule {
  if (input.repeatSchedule !== 'custom') {
    return input.repeatSchedule;
  }

  const days = normalizeRepeatDays(input.repeatDays);
  // A custom schedule that lost its days would never fire; treat it as daily.
  return days.length > 0 ? { days } : 'daily';
}

/** The days a recurring rule fires on, or `null` for a one-time checkpoint. */
export function getRepeatRuleDays(rule: RepeatRule): readonly RepeatWeekday[] | null {
  if (rule === 'once') {
    return null;
  }

  if (rule === 'daily') {
    return ALL_WEEKDAYS;
  }

  if (rule === 'weekdays') {
    return WORK_WEEKDAYS;
  }

  return rule.days;
}

const WEEKDAY_FULL_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const WEEKDAY_SHORT_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
// Weeks read Monday-first in labels and pickers.
export const DISPLAY_WEEKDAY_ORDER: readonly RepeatWeekday[] = [1, 2, 3, 4, 5, 6, 0];

export function getWeekdayShortName(day: RepeatWeekday) {
  return WEEKDAY_SHORT_NAMES[day];
}

export function getWeekdayFullName(day: RepeatWeekday) {
  return WEEKDAY_FULL_NAMES[day];
}

/**
 * Human label for a set of repeat days: "Every day", "Weekdays", "Weekends",
 * a Monday-first run such as "Mon–Thu", or a list such as "Mon, Wed, Fri".
 */
export function formatRepeatDays(days: readonly RepeatWeekday[]) {
  const normalized = normalizeRepeatDays(days);

  if (normalized.length === 0) {
    return 'No days';
  }

  if (sameDays(normalized, ALL_WEEKDAYS)) {
    return 'Every day';
  }

  if (sameDays(normalized, WORK_WEEKDAYS)) {
    return 'Weekdays';
  }

  if (sameDays(normalized, [0, 6])) {
    return 'Weekends';
  }

  const ordered = DISPLAY_WEEKDAY_ORDER.filter((day) => normalized.includes(day));
  const firstIndex = DISPLAY_WEEKDAY_ORDER.indexOf(ordered[0]);
  const isRun = ordered.every((day, index) => DISPLAY_WEEKDAY_ORDER[firstIndex + index] === day);

  if (isRun && ordered.length >= 3) {
    return `${getWeekdayShortName(ordered[0])}–${getWeekdayShortName(ordered[ordered.length - 1])}`;
  }

  return ordered.map(getWeekdayShortName).join(', ');
}

/** Stable string form of a rule for cache and strategy keys. */
export function getRepeatRuleKey(rule: RepeatRule) {
  return typeof rule === 'string' ? rule : `days-${rule.days.join('')}`;
}

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timezone: string) {
  let formatter = formatterCache.get(timezone);

  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timezone, formatter);
  }

  return formatter;
}

function getPart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes) {
  return Number(parts.find((part) => part.type === type)?.value ?? 0);
}

export function getDeviceTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function isValidTimezone(timezone: string) {
  try {
    getFormatter(timezone).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function getZonedParts(date: Date, timezone: string): ZonedParts {
  const parts = getFormatter(isValidTimezone(timezone) ? timezone : 'UTC').formatToParts(date);

  return {
    year: getPart(parts, 'year'),
    month: getPart(parts, 'month'),
    day: getPart(parts, 'day'),
    hour: getPart(parts, 'hour'),
    minute: getPart(parts, 'minute'),
    second: getPart(parts, 'second'),
  };
}

function zonedWallTimeToDate(parts: Omit<ZonedParts, 'second'> & { second?: number }, timezone: string) {
  const targetUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second ?? 0
  );
  let candidate = new Date(targetUtc);

  // Two passes handle offsets on both sides of DST transitions. If a local wall
  // time does not exist, Intl normalizes it to the next representable instant.
  for (let index = 0; index < 2; index += 1) {
    const actual = getZonedParts(candidate, timezone);
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second
    );
    candidate = new Date(candidate.getTime() + targetUtc - actualAsUtc);
  }

  return candidate;
}

function addWallDays(parts: Pick<ZonedParts, 'year' | 'month' | 'day'>, days: number) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function getWallWeekday(parts: Pick<ZonedParts, 'year' | 'month' | 'day'>) {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

export function createNextOccurrenceDate(
  hour: number,
  minute: number,
  repeat: RepeatRule,
  after = new Date(),
  timezone = getDeviceTimezone()
) {
  const resolvedTimezone = isValidTimezone(timezone) ? timezone : 'UTC';
  let wallDate = getZonedParts(after, resolvedTimezone);
  let candidate = zonedWallTimeToDate(
    { year: wallDate.year, month: wallDate.month, day: wallDate.day, hour, minute },
    resolvedTimezone
  );

  if (candidate.getTime() <= after.getTime()) {
    wallDate = { ...wallDate, ...addWallDays(wallDate, 1) };
    candidate = zonedWallTimeToDate(
      { year: wallDate.year, month: wallDate.month, day: wallDate.day, hour, minute },
      resolvedTimezone
    );
  }

  const days = getRepeatRuleDays(repeat);

  if (days && days.length > 0 && days.length < 7) {
    // At most six skips reach any day of the week.
    for (let skipped = 0; skipped < 7 && !days.includes(getWallWeekday(wallDate) as RepeatWeekday); skipped += 1) {
      wallDate = { ...wallDate, ...addWallDays(wallDate, 1) };
      candidate = zonedWallTimeToDate(
        { year: wallDate.year, month: wallDate.month, day: wallDate.day, hour, minute },
        resolvedTimezone
      );
    }
  }

  return candidate;
}

/**
 * Whether a recurring rule's own triggers fire on this run's day. "Try again
 * tomorrow" can move a run to a day the checkpoint does not repeat on.
 */
export function isOnRepeatDay(scheduledFor: Date, repeat: RepeatRule, timezone = getDeviceTimezone()) {
  const days = getRepeatRuleDays(repeat);
  return days === null || days.includes(getWallWeekday(getZonedParts(scheduledFor, timezone)) as RepeatWeekday);
}

export type WallDate = Pick<ZonedParts, 'year' | 'month' | 'day'>;

/**
 * Resolves a one-time checkpoint picked for a specific calendar date to the
 * instant that wall-clock date and time occur in `timezone`.
 */
export function createOneTimeOccurrenceDate(
  wallDate: WallDate,
  hour: number,
  minute: number,
  timezone = getDeviceTimezone()
) {
  const resolvedTimezone = isValidTimezone(timezone) ? timezone : 'UTC';
  return zonedWallTimeToDate({ ...wallDate, hour, minute }, resolvedTimezone);
}

/**
 * Keeps a one-time checkpoint on the same wall-clock date and time after the
 * device timezone changes. Falls back to the next occurrence of hour:minute when
 * the re-zoned instant has already passed (or the stored date is unusable).
 */
export function rezoneOneTimeOccurrence(input: {
  scheduledFor?: string;
  hour: number;
  minute: number;
  fromTimezone: string;
  toTimezone: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const previous = input.scheduledFor ? new Date(input.scheduledFor) : null;

  if (previous && !Number.isNaN(previous.getTime())) {
    const wallDate = getZonedParts(previous, isValidTimezone(input.fromTimezone) ? input.fromTimezone : 'UTC');
    const candidate = createOneTimeOccurrenceDate(wallDate, input.hour, input.minute, input.toTimezone);

    if (candidate.getTime() > now.getTime()) {
      return candidate;
    }
  }

  return createNextOccurrenceDate(input.hour, input.minute, 'once', now, input.toTimezone);
}

export function advanceRecurringOccurrence(
  scheduledFor: string | Date,
  hour: number,
  minute: number,
  repeat: RepeatRule,
  timezone: string
) {
  const occurrence = typeof scheduledFor === 'string' ? new Date(scheduledFor) : scheduledFor;
  return createNextOccurrenceDate(hour, minute, repeat, new Date(occurrence.getTime() + 1), timezone);
}

export function createAlarmOccurrenceKey(alarmId: string, scheduledFor?: string) {
  const timestamp = scheduledFor ? new Date(scheduledFor) : null;
  const normalized = timestamp && !Number.isNaN(timestamp.getTime()) ? timestamp.toISOString() : 'unscheduled';
  return `${alarmId}::${normalized}`;
}

export function shiftWeekdayAndTime(weekday: number, hour: number, minute: number, offsetMinutes: number) {
  const totalMinutes = hour * 60 + minute + offsetMinutes;
  const dayOffset = Math.floor(totalMinutes / 1440);
  const normalizedMinutes = ((totalMinutes % 1440) + 1440) % 1440;

  return {
    weekday: ((weekday - 1 + dayOffset + 7) % 7) + 1,
    hour: Math.floor(normalizedMinutes / 60),
    minute: normalizedMinutes % 60,
  };
}

export function enumerateElapsedOccurrences(input: {
  scheduledFor: string;
  hour: number;
  minute: number;
  repeat: RepeatRule;
  timezone: string;
  gracePeriodSeconds: number;
  now?: number;
  limit?: number;
}) {
  const now = input.now ?? Date.now();
  const limit = input.limit ?? 100;
  const occurrences: string[] = [];
  let occurrence = new Date(input.scheduledFor);

  while (
    occurrences.length < limit &&
    !Number.isNaN(occurrence.getTime()) &&
    occurrence.getTime() + input.gracePeriodSeconds * 1000 < now
  ) {
    occurrences.push(occurrence.toISOString());

    if (input.repeat === 'once') {
      break;
    }

    occurrence = advanceRecurringOccurrence(
      occurrence,
      input.hour,
      input.minute,
      input.repeat,
      input.timezone
    );
  }

  return {
    occurrences,
    nextScheduledFor: occurrence.toISOString(),
    hasMore: occurrence.getTime() + input.gracePeriodSeconds * 1000 < now,
  };
}
