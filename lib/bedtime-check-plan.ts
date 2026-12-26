import type { Alarm } from '../types/alarm';
import {
  advanceRecurringOccurrence,
  createOneTimeOccurrenceDate,
  getRepeatRule,
  getZonedParts,
} from './alarm-schedule';
import { getFallbacks, getRingingCheckpoints, getShownAttention, quoteName } from './attention-choice-plan';
import type { AlarmAccess, AttentionOnThisPhone } from './attention-plan';
import { findCrowdingAlarm } from './ring-spacing-plan';

/**
 * One notice in the evening, only when something would go wrong the next morning. iOS can't look
 * again at that moment, so this is what was known when the app last had a look. A permission that is
 * switched off later is not noticed until the app opens. No React Native imports so Deno can test it.
 */

/** On the phone's clock. Late enough to matter, early enough to still do something about it. */
export const BEDTIME_HOUR = 21;
/** Runs from midnight until here belong to the evening before. */
const MORNING_ENDS_HOUR = 12;
/** The next evening is never further ahead than this many runs. */
const MAX_RUNS_AHEAD = 3;

/** Worst first. Nothing would call, it couldn't be finished, or it would only be a reminder. */
const KINDS_BY_IMPORTANCE = ['no-alert', 'camera-off', 'alarms-off', 'reminder-only'] as const;

export type BedtimeProblemKind = (typeof KINDS_BY_IMPORTANCE)[number];

/** The place where it can be put right. */
export type BedtimeFix = 'alarms' | 'camera' | 'checkpoint';

export type BedtimeProblem = {
  alarmId: string;
  label: string;
  kind: BedtimeProblemKind;
  runAtMs: number;
  noticeAtMs: number;
  /** The alarm it is too close to, if that is the reason. */
  crowding?: { label: string; atMs: number };
};

export type BedtimeInput = {
  alarms: readonly Alarm[];
  access: AlarmAccess;
  getAttention: (alarm: Alarm) => AttentionOnThisPhone;
  /** Refused, not just never asked: iOS still asks at the first scan. */
  isCameraOff: boolean;
  now: number;
};

/** Null for a run later in the day. */
function getNoticeTime(runAtMs: number, timezone: string) {
  const { year, month, day, hour } = getZonedParts(new Date(runAtMs), timezone);

  if (hour >= MORNING_ENDS_HOUR) {
    return null;
  }

  const eve = new Date(Date.UTC(year, month - 1, day - 1));
  return createOneTimeOccurrenceDate(
    { year: eve.getUTCFullYear(), month: eve.getUTCMonth() + 1, day: eve.getUTCDate() },
    BEDTIME_HOUR,
    0,
    timezone
  ).getTime();
}

/** The next run, and more until one has its evening still to come. */
function getNextRuns(alarm: Alarm, now: number) {
  const rule = getRepeatRule(alarm);
  const runs: number[] = [];
  let run = new Date(alarm.scheduledFor ?? '');

  for (let count = 0; count < MAX_RUNS_AHEAD && !Number.isNaN(run.getTime()); count += 1) {
    if (run.getTime() > now) {
      runs.push(run.getTime());
    }

    if (rule === 'once' || (getNoticeTime(run.getTime(), alarm.timezone) ?? Infinity) > now) {
      break;
    }

    run = advanceRecurringOccurrence(run, alarm.hour, alarm.minute, rule, alarm.timezone);
  }

  return runs;
}

/** Everything that is wrong with the mornings ahead, also for an evening that has already started. */
export function findBedtimeProblems({ alarms, access, getAttention, isCameraOff, now }: BedtimeInput): BedtimeProblem[] {
  const ringing = getRingingCheckpoints(alarms, access, new Date(now));

  return alarms.flatMap((alarm) => {
    if (!alarm.isActive || alarm.isPracticeRun) {
      return [];
    }

    const found: { kind: BedtimeProblemKind; runAtMs: number }[] = [];
    const runs = getNextRuns(alarm, now);
    const addForEveryRun = (kind: BedtimeProblemKind) => found.push(...runs.map((runAtMs) => ({ kind, runAtMs })));

    switch (getShownAttention(alarm, getAttention(alarm))) {
      case 'needs-access':
        addForEveryRun('alarms-off');
        break;
      case 'not-set':
        addForEveryRun('no-alert');
        break;
      case 'fell-back':
        addForEveryRun('reminder-only');
        break;
      case 'alarm':
        for (const { date, hasReminder } of getFallbacks(alarm.notificationRegistrations, true, now)) {
          found.push({ kind: hasReminder ? 'reminder-only' : 'no-alert', runAtMs: Date.parse(date) });
        }
        break;
    }

    if (isCameraOff && alarm.completionMethod === 'scan') {
      addForEveryRun('camera-off');
    }

    return found.flatMap(({ kind, runAtMs }): BedtimeProblem[] => {
      const noticeAtMs = getNoticeTime(runAtMs, alarm.timezone);

      if (noticeAtMs === null) {
        return [];
      }

      const other = kind === 'reminder-only' ? findCrowdingAlarm(alarm, ringing, new Date(now)) : null;
      const crowding = other && {
        label: other.label,
        atMs: createOneTimeOccurrenceDate(
          getZonedParts(new Date(runAtMs), other.timezone),
          other.hour,
          other.minute,
          other.timezone
        ).getTime(),
      };
      return [{ alarmId: alarm.id, label: alarm.label, kind, runAtMs, noticeAtMs, ...(crowding ? { crowding } : {}) }];
    });
  });
}

/** Says whether a notice that was already shown is still true. */
export function getBedtimeProblemKey({ alarmId, kind, runAtMs }: BedtimeProblem) {
  return `${alarmId}|${kind}|${runAtMs}`;
}

export type BedtimeNotice = {
  noticeAtMs: number;
  problem: BedtimeProblem;
  /** Other checkpoints with a problem the same morning. */
  otherCount: number;
};

/** The next evening with something to say. One that has started is over: whoever fixes it is in the app now. */
export function planBedtimeNotice(problems: readonly BedtimeProblem[], now: number): BedtimeNotice | null {
  const ahead = problems.filter(({ noticeAtMs }) => noticeAtMs > now);

  if (ahead.length === 0) {
    return null;
  }

  const noticeAtMs = Math.min(...ahead.map((problem) => problem.noticeAtMs));
  const tonight = ahead.filter((problem) => problem.noticeAtMs === noticeAtMs);
  const getRank = ({ kind }: BedtimeProblem) => KINDS_BY_IMPORTANCE.indexOf(kind);
  const [problem] = [...tonight].sort(
    (left, right) => getRank(left) - getRank(right) || left.runAtMs - right.runAtMs || (left.alarmId < right.alarmId ? -1 : 1)
  );

  return { noticeAtMs, problem, otherCount: new Set(tonight.map(({ alarmId }) => alarmId)).size - 1 };
}

function describeProblem({ crowding, kind }: BedtimeProblem, name: string, formatTime: (atMs: number) => string) {
  switch (kind) {
    case 'no-alert':
      return {
        title: 'Tomorrow’s alarm isn’t set',
        body: `${name} has no alarm and no reminder. Tap to review it.`,
        fix: 'checkpoint' as const,
      };
    case 'camera-off':
      return {
        title: 'Tomorrow needs your camera',
        body: `${name} asks you to scan a code, and camera access is off. Tap to allow it.`,
        fix: 'camera' as const,
      };
    case 'alarms-off':
      return {
        title: 'Tomorrow’s alarm won’t ring',
        body: `${name} will only come as a reminder, because alarms are off. Tap to allow them.`,
        fix: 'alarms' as const,
      };
    case 'reminder-only': {
      const reason = crowding
        ? `${quoteName(crowding.label)} rings at ${formatTime(crowding.atMs)}`
        : 'the alarm couldn’t be set';
      return {
        title: 'Tomorrow’s alarm won’t ring',
        body: `${name} will only come as a reminder, because ${reason}. Tap to review it.`,
        fix: 'checkpoint' as const,
      };
    }
  }
}

export function describeBedtimeNotice(
  { otherCount, problem }: BedtimeNotice,
  formatTime: (atMs: number) => string
): { title: string; body: string; fix: BedtimeFix } {
  const copy = describeProblem(problem, `${quoteName(problem.label)} at ${formatTime(problem.runAtMs)}`, formatTime);
  const others =
    otherCount === 0
      ? ''
      : otherCount === 1
        ? ' 1 other checkpoint needs a look too.'
        : ` ${otherCount} other checkpoints need a look too.`;
  return { ...copy, body: `${copy.body}${others}` };
}

/** Today shows what is wrong with alarms, so anything unknown goes there. */
export function normalizeBedtimeFix(value: unknown): BedtimeFix {
  return value === 'camera' || value === 'checkpoint' ? value : 'alarms';
}
