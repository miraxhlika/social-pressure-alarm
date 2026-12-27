import type { RepeatWeekday } from '../types/alarm';
import {
  DISPLAY_WEEKDAY_ORDER,
  formatRepeatDays,
  getRepeatRule,
  getRepeatRuleDays,
  getWeekdayFullName,
  getWeekdayShortName,
} from './alarm-schedule';
import type { Reach } from './attention-choice-plan';
import type { CheckpointProof } from './checkpoint-completion';
import { STEPS_TO_WALK } from './checkpoint-steps-plan';
import {
  type RepeatChoice,
  addLocalDays,
  combineDateAndTime,
  formatScheduleDateLabel,
  isSameLocalDay,
} from './create-schedule-plan';
import { formatGracePeriodLabel } from './checkpoint-templates';
import { describeWindow } from './create-window-plan';

/**
 * The form in one plain sentence: whether it rings, when, and what there is to do. It says what
 * this phone will really do, never just what was picked. No React Native imports so Deno can test it.
 */

export type CreateSummary = {
  /** `past` is a one-time run whose time is over. `silent` reaches nobody. */
  kind: 'rings' | 'reminds' | 'silent' | 'past';
  /** What the form doesn't show already: how long until it starts, and how long there is then. */
  short: string;
  /** All of it, for VoiceOver. */
  text: string;
};

function joinWords(words: readonly string[]) {
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0];
}

/** Fits after a time: "every day", "on weekdays", "every Monday", "on Mon, Wed and Fri". */
export function describeDays(days: readonly RepeatWeekday[]) {
  const ordered = DISPLAY_WEEKDAY_ORDER.filter((day) => days.includes(day));
  const label = formatRepeatDays(ordered);

  if (ordered.length === 7) {
    return 'every day';
  }

  if (ordered.length === 6) {
    return `every day except ${getWeekdayFullName(DISPLAY_WEEKDAY_ORDER.find((day) => !days.includes(day))!)}`;
  }

  if (label === 'Weekdays' || label === 'Weekends') {
    return `on ${label.toLowerCase()}`;
  }

  if (ordered.length === 1) {
    return `every ${getWeekdayFullName(ordered[0])}`;
  }

  if (label.includes('–')) {
    return `from ${getWeekdayFullName(ordered[0])} to ${getWeekdayFullName(ordered[ordered.length - 1])}`;
  }

  return `on ${joinWords(ordered.map(ordered.length === 2 ? getWeekdayFullName : getWeekdayShortName))}`;
}

/** The first run of a new repeat, when the days alone don't tell. */
function describeStart(firstRun: Date, dayCount: number, now: Date) {
  if (isSameLocalDay(firstRun, now)) {
    return ', starting today';
  }

  if (isSameLocalDay(firstRun, addLocalDays(now, 1))) {
    return ', starting tomorrow';
  }

  if (isSameLocalDay(firstRun, addLocalDays(now, 7))) {
    return ', starting next week';
  }

  return dayCount === 1 ? '' : `, starting ${getWeekdayFullName(firstRun.getDay() as RepeatWeekday)}`;
}

/** What to do, as far as this phone can. Otherwise there is a button to hold. */
function describeTask(proof: CheckpointProof, { canTapTag, canWalk }: { canTapTag: boolean; canWalk: boolean }) {
  if (proof === 'walk' && canWalk) {
    return `walk ${STEPS_TO_WALK} steps`;
  }

  if (proof === 'tag' && canTapTag) {
    return 'tap your tag';
  }

  return proof === 'scan' ? 'scan your code' : 'check in';
}

/** "in 5 h 15 min" within a day, because that shows a wrong time at once. After that the day says more. */
export function describeNextRun(run: Date, formattedTime: string, now: Date) {
  // `now` can be some seconds into its minute.
  const minutes = Math.ceil((run.getTime() - now.getTime()) / 60_000);

  if (minutes < 24 * 60) {
    const hours = Math.floor(minutes / 60);
    return `in ${[hours ? `${hours} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ')}`;
  }

  const label = formatScheduleDateLabel(run, now);
  const isThisWeek = run.getTime() < addLocalDays(now, 7).getTime();
  const day = label === 'Tomorrow' ? 'tomorrow' : isThisWeek ? getWeekdayFullName(run.getDay() as RepeatWeekday) : label;
  return `${day} at ${formattedTime}`;
}

export function getCreateSummary(
  {
    canTapTag,
    canWalk,
    firstRun,
    formattedTime,
    isAlarmRefused,
    isWindowValid,
    proof,
    reach,
    repeatDays,
    repeatSchedule,
    scheduleDate,
    time,
    windowSeconds,
  }: RepeatChoice & {
    canTapTag: boolean;
    canWalk: boolean;
    /** Null for an edit, which can be on a day off. */
    firstRun: Date | null;
    formattedTime: string;
    /** An alarm was picked, and iOS doesn't allow them. */
    isAlarmRefused: boolean;
    isWindowValid: boolean;
    proof: CheckpointProof;
    reach: Reach;
    /** The date of a one-time run. */
    scheduleDate: Date;
    time: Date;
    windowSeconds: number;
  },
  now = new Date()
): CreateSummary {
  const days = getRepeatRuleDays(getRepeatRule({ repeatSchedule, repeatDays }));
  const dateLabel = formatScheduleDateLabel(scheduleDate, now);
  const date = dateLabel === 'Today' || dateLabel === 'Tomorrow' ? dateLabel.toLowerCase() : `on ${dateLabel}`;

  if (!days && combineDateAndTime(scheduleDate, time).getTime() <= now.getTime()) {
    const short = `${formattedTime} ${date} has already passed`;
    return { kind: 'past', short, text: `${short}. Pick a later time or another day.` };
  }

  const when = days
    ? `at ${formattedTime} ${describeDays(days)}${firstRun ? describeStart(firstRun, days.length, now) : ''}`
    : `once, ${date} at ${formattedTime}`;
  const task = isWindowValid
    ? ` You have ${describeWindow(windowSeconds)} to ${describeTask(proof, { canTapTag, canWalk })}.`
    : '';

  const nextRun = days ? firstRun : combineDateAndTime(scheduleDate, time);
  const next = nextRun ? describeNextRun(nextRun, formattedTime, now) : `at ${formattedTime}`;
  const then = isWindowValid
    ? ` · ${formatGracePeriodLabel(windowSeconds)} to ${describeTask(proof, { canTapTag, canWalk })}`
    : '';

  switch (reach) {
    case 'alarm':
    case 'ask-alarms':
      return { kind: 'rings', short: `Rings ${next}${then}`, text: `Rings ${when}.${task}` };
    case 'nothing':
      return {
        kind: 'silent',
        short: `${isAlarmRefused ? 'Alarms and notifications' : 'Notifications'} are off, so nothing will reach you`,
        text: `${isAlarmRefused ? 'Alarms and notifications' : 'Notifications'} are off, so nothing will reach you ${
          days ? when : `${date} at ${formattedTime}`
        }.${task}`,
      };
    default:
      return {
        kind: 'reminds',
        short: `${isAlarmRefused ? 'Only reminds' : 'Reminds'} you ${next}${then}`,
        text: `${isAlarmRefused ? 'Alarms are off, so this reminds' : 'Reminds'} you ${when}.${task}`,
      };
  }
}
