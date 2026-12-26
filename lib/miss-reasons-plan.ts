import type { Alarm } from '../types/alarm';
import {
  createNextOccurrenceDate,
  createOneTimeOccurrenceDate,
  getRepeatRule,
  getZonedParts,
} from './alarm-schedule';
import { getProof, getProofFields } from './checkpoint-completion';

/**
 * What got in the way of a missed checkpoint, and the one change worth
 * suggesting once the same reason comes up twice. Reasons stay on this phone.
 */

export const MISS_REASONS = ['too_early', 'forgot', 'not_home', 'did_it'] as const;
export type MissReason = (typeof MISS_REASONS)[number];

export type MissReasonRecord = {
  /** Identifies the one miss this reason belongs to. */
  missKey: string;
  alarmId: string;
  reason: MissReason;
  at: string;
  /** Already led to a suggestion that was used or turned down, so it no longer counts. */
  isSettled?: boolean;
};

export const REASONS_BEFORE_SUGGESTION = 2;
const MAX_RECORDS = 100;
/** Older reasons describe a routine that has probably changed since. */
const REASON_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MOVE_LATER_MINUTES = 20;
const MINUTES_IN_DAY = 24 * 60;
const WINDOW_STEPS_SECONDS = [120, 300, 600, 900];
/** Windows shorter than this are too short for a last-call reminder. */
const LAST_CALL_MIN_WINDOW_SECONDS = 90;

export type MissSuggestion =
  | { kind: 'move_later'; hour: number; minute: number }
  | { kind: 'longer_window'; gracePeriodSeconds: number }
  | { kind: 'use_confirm' }
  /** One setting for every checkpoint, so the card has to say so. */
  | { kind: 'turn_on_last_call' };

type SuggestionInput = Pick<
  Alarm,
  | 'id'
  | 'hour'
  | 'minute'
  | 'isActive'
  | 'repeatSchedule'
  | 'completionMethod'
  | 'proofMethod'
  | 'proofTagId'
  | 'gracePeriodSeconds'
  | 'scheduledFor'
>;

export function setMissReason(
  records: readonly MissReasonRecord[],
  record: Omit<MissReasonRecord, 'isSettled'>
): MissReasonRecord[] {
  return [record, ...records.filter((candidate) => candidate.missKey !== record.missKey)].slice(0, MAX_RECORDS);
}

export function removeMissReason(records: readonly MissReasonRecord[], missKey: string): MissReasonRecord[] {
  return records.filter((record) => record.missKey !== missKey);
}

/** After a suggestion is used or turned down, two new matching reasons are needed for the next one. */
export function settleMissReasons(records: readonly MissReasonRecord[], alarmId: string): MissReasonRecord[] {
  return records.map((record) => (record.alarmId === alarmId ? { ...record, isSettled: true } : record));
}

function getLongerWindow(gracePeriodSeconds: number): MissSuggestion | null {
  const next = WINDOW_STEPS_SECONDS.find((seconds) => seconds > gracePeriodSeconds);
  return next ? { kind: 'longer_window', gracePeriodSeconds: next } : null;
}

function getSuggestionForReason(
  alarm: SuggestionInput,
  reason: MissReason,
  isLastCallOn: boolean
): MissSuggestion | null {
  switch (reason) {
    case 'too_early': {
      const minutes = alarm.hour * 60 + alarm.minute + MOVE_LATER_MINUTES;
      // Past midnight the checkpoint would land on a different day.
      return minutes < MINUTES_IN_DAY
        ? { kind: 'move_later', hour: Math.floor(minutes / 60), minute: minutes % 60 }
        : getLongerWindow(alarm.gracePeriodSeconds);
    }
    case 'forgot':
      return !isLastCallOn && alarm.gracePeriodSeconds >= LAST_CALL_MIN_WINDOW_SECONDS
        ? { kind: 'turn_on_last_call' }
        : getLongerWindow(alarm.gracePeriodSeconds);
    case 'not_home':
      // A code or a tag stays where it is. Walking works anywhere.
      return ['scan', 'tag'].includes(getProof(alarm))
        ? { kind: 'use_confirm' }
        : getLongerWindow(alarm.gracePeriodSeconds);
    case 'did_it':
      return getLongerWindow(alarm.gracePeriodSeconds);
  }
}

/**
 * The change to offer on the missed screen, or null. Only for the reason just
 * picked for this miss, and only while the next run is still ahead.
 */
export function getMissSuggestion(
  alarm: SuggestionInput,
  records: readonly MissReasonRecord[],
  missKey: string,
  isLastCallOn: boolean,
  now = Date.now()
): MissSuggestion | null {
  const current = records.find((record) => record.missKey === missKey);

  if (
    !current ||
    current.isSettled ||
    !alarm.isActive ||
    alarm.repeatSchedule === 'once' ||
    !alarm.scheduledFor ||
    new Date(alarm.scheduledFor).getTime() <= now
  ) {
    return null;
  }

  const matching = records.filter(
    (record) =>
      record.alarmId === alarm.id &&
      record.reason === current.reason &&
      !record.isSettled &&
      now - new Date(record.at).getTime() <= REASON_MAX_AGE_MS
  );

  return matching.length >= REASONS_BEFORE_SUGGESTION
    ? getSuggestionForReason(alarm, current.reason, isLastCallOn)
    : null;
}

/**
 * The checkpoint with the suggested change, or null when the change is a
 * reminder setting. The next run keeps its day, so a day off stays in place and
 * a run missed at 07:00 is not asked for again at 07:20.
 */
export function applySuggestionToAlarm(alarm: Alarm, suggestion: MissSuggestion, now = new Date()): Alarm | null {
  const revised = { ...alarm, scheduleRevision: alarm.scheduleRevision + 1 };

  switch (suggestion.kind) {
    case 'turn_on_last_call':
      return null;
    case 'longer_window':
      return { ...revised, gracePeriodSeconds: suggestion.gracePeriodSeconds };
    case 'use_confirm':
      return { ...revised, ...getProofFields('confirm'), expectedQrPayload: '', proofCodeType: undefined };
    case 'move_later': {
      const { hour, minute } = suggestion;
      const moved = alarm.scheduledFor
        ? createOneTimeOccurrenceDate(
            getZonedParts(new Date(alarm.scheduledFor), alarm.timezone),
            hour,
            minute,
            alarm.timezone
          )
        : null;
      const scheduledFor =
        moved && moved.getTime() > now.getTime()
          ? moved
          : createNextOccurrenceDate(hour, minute, getRepeatRule(alarm), now, alarm.timezone);

      return { ...revised, hour, minute, scheduledFor: scheduledFor.toISOString() };
    }
  }
}

export function normalizeMissReasons(value: unknown): MissReasonRecord[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((entry): entry is MissReasonRecord => {
      const record = entry as Partial<MissReasonRecord> | null;
      return (
        typeof record === 'object' &&
        record !== null &&
        typeof record.missKey === 'string' &&
        typeof record.alarmId === 'string' &&
        MISS_REASONS.includes(record.reason as MissReason) &&
        typeof record.at === 'string' &&
        !Number.isNaN(new Date(record.at).getTime())
      );
    })
    .slice(0, MAX_RECORDS);
}
