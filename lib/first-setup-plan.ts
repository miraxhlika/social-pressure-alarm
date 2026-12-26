import { MAX_CHECKPOINT_NAME_LENGTH } from '../types/alarm';
import type { Alarm, CheckpointAttention, RepeatWeekday, UseCaseType } from '../types/alarm';
import {
  ALL_WEEKDAYS,
  WORK_WEEKDAYS,
  canonicalizeRepeatDays,
  createNextOccurrenceDate,
  getDeviceTimezone,
  getRepeatRule,
  getWeekdayFullName,
  normalizeRepeatDays,
} from './alarm-schedule';
import type { SetupStep } from './analytics-plan';
import { getDefaultAttention } from './attention-plan';
import { getProofFields } from './checkpoint-completion';
import { FIRST_RUN_GRACE_SECONDS, getCheckpointTemplate, getDefaultProof } from './checkpoint-templates';

/**
 * The choices on the first setup screen and what they become. No React Native
 * imports so Deno can test it.
 */

export type OnboardingStatus = 'pending' | 'active' | 'completed' | 'skipped';
export type OnboardingStep = 'welcome' | 'setup';

/** What each page is called in the `setup_funnel` view, which older versions also report to. */
export const FUNNEL_STEP = { welcome: 'welcome', setup: 'schedule' } as const satisfies Record<OnboardingStep, SetupStep>;

/** Versions before the single setup screen saved `how` and `permissions`. */
export function readOnboardingStep(value: unknown): OnboardingStep {
  return value === 'setup' || value === 'how' || value === 'permissions' ? 'setup' : 'welcome';
}

/** Screens that belong to setup, so leaving the first page for them doesn't start it over. */
const SETUP_ROUTES: readonly (string | undefined)[] = ['onboarding', 'sync', 'create'];

/**
 * What the root layout does with unfinished setup: open it, mark it completed
 * because this phone already has checkpoints, or leave things as they are.
 */
export function getOnboardingGate({
  hasExistingUsage,
  rootSegment,
  status,
}: {
  hasExistingUsage: boolean;
  rootSegment: string | undefined;
  status: OnboardingStatus;
}): 'open' | 'complete' | 'stay' {
  if (status === 'completed' || status === 'skipped') {
    return 'stay';
  }

  if (status === 'active' && SETUP_ROUTES.includes(rootSegment)) {
    return 'stay';
  }

  if (hasExistingUsage) {
    return 'complete';
  }

  return rootSegment === 'onboarding' ? 'stay' : 'open';
}

export type ClockTime = { hour: number; minute: number };

/** `null` means nobody has picked one yet, so it follows the routine. */
export type FirstSetupDraft = {
  useCaseType: UseCaseType;
  /** Only used for "Something else". */
  name: string;
  time: ClockTime | null;
  days: RepeatWeekday[] | null;
  attention: CheckpointAttention | null;
};

export type FirstSetup = {
  useCaseType: UseCaseType;
  label: string;
  time: ClockTime;
  days: RepeatWeekday[];
  /** Left out on phones that can’t ring, so nothing starts ringing there after an update. */
  attention?: CheckpointAttention;
  /** Setup never asks for a code or a tag, so it is one of these. */
  proof: 'confirm' | 'walk';
};

export const EMPTY_FIRST_SETUP: FirstSetupDraft = {
  useCaseType: 'wake_up',
  name: '',
  time: null,
  days: null,
  attention: null,
};

const UNNAMED_CHECKPOINT = 'My checkpoint';

export function getRoutineStartTime(useCaseType: UseCaseType, now = new Date()): ClockTime {
  switch (useCaseType) {
    case 'wake_up':
      return { hour: 7, minute: 0 };
    case 'leave_home':
      return { hour: 8, minute: 0 };
    case 'study_start':
    case 'deep_work':
    case 'medication':
      return { hour: 9, minute: 0 };
    case 'workout':
      return { hour: 18, minute: 0 };
    default:
      return { hour: (now.getHours() + 1) % 24, minute: 0 };
  }
}

function cleanName(name: string) {
  return name.trim().slice(0, MAX_CHECKPOINT_NAME_LENGTH).trim();
}

export function resolveFirstSetup(
  draft: FirstSetupDraft,
  now = new Date(),
  { canChooseAttention = false, canWalk = false }: { canChooseAttention?: boolean; canWalk?: boolean } = {}
): FirstSetup {
  const template = getCheckpointTemplate(draft.useCaseType);
  const suggestedDays = template.repeatSchedule === 'weekdays' ? WORK_WEEKDAYS : ALL_WEEKDAYS;

  return {
    useCaseType: draft.useCaseType,
    label: draft.useCaseType === 'custom' ? cleanName(draft.name) || UNNAMED_CHECKPOINT : template.defaultLabel,
    time: draft.time ?? getRoutineStartTime(draft.useCaseType, now),
    days: draft.days ?? [...suggestedDays],
    ...(canChooseAttention ? { attention: draft.attention ?? getDefaultAttention(draft.useCaseType) } : {}),
    proof: canWalk && getDefaultProof(draft.useCaseType, { canWalk }) === 'walk' ? 'walk' : 'confirm',
  };
}

/** A checkpoint without days would never remind anyone, so the last one stays on. */
export function toggleDay(days: readonly RepeatWeekday[], day: RepeatWeekday): RepeatWeekday[] {
  const nextDays = days.includes(day) ? days.filter((candidate) => candidate !== day) : [...days, day];
  return normalizeRepeatDays(nextDays.length > 0 ? nextDays : days);
}

export function getFirstReminder({ days, time }: Pick<FirstSetup, 'days' | 'time'>, now = new Date()) {
  return createNextOccurrenceDate(time.hour, time.minute, getRepeatRule(canonicalizeRepeatDays(days)), now);
}

/** Fits after "First reminder": "today", "tomorrow", "on Monday", or "next Friday" a full week away. */
export function getReminderDayLabel(reminder: Date, now = new Date()) {
  const startOfDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const daysAhead = (startOfDay(reminder) - startOfDay(now)) / (24 * 60 * 60 * 1000);

  if (daysAhead < 2) {
    return daysAhead < 1 ? 'today' : 'tomorrow';
  }

  return `${daysAhead < 7 ? 'on' : 'next'} ${getWeekdayFullName(reminder.getDay() as RepeatWeekday)}`;
}

/** Saved before its reminders exist, so it carries a time but no notification ids. */
export function buildFirstAlarm(setup: FirstSetup, { id, now = new Date() }: { id: string; now?: Date }): Alarm {
  return {
    id,
    hour: setup.time.hour,
    minute: setup.time.minute,
    label: setup.label,
    useCaseType: setup.useCaseType,
    placeObject: setup.label,
    ...getProofFields(setup.proof),
    expectedQrPayload: '',
    ...canonicalizeRepeatDays(setup.days),
    timezone: getDeviceTimezone(),
    scheduleRevision: 1,
    gracePeriodSeconds: FIRST_RUN_GRACE_SECONDS,
    attention: setup.attention,
    isActive: true,
    createdAt: now.toISOString(),
    scheduledFor: getFirstReminder(setup, now).toISOString(),
  };
}

/** The notification prompt can stay open past the first run. */
export function withUpcomingRun(alarm: Alarm, now = new Date()): Alarm {
  if (alarm.scheduledFor && new Date(alarm.scheduledFor).getTime() > now.getTime()) {
    return alarm;
  }

  return {
    ...alarm,
    scheduledFor: createNextOccurrenceDate(
      alarm.hour,
      alarm.minute,
      getRepeatRule(alarm),
      now,
      alarm.timezone
    ).toISOString(),
  };
}

/** Opens the full form on the same choices. An empty name stays empty, so the form asks for one. */
export function getFullFormParams(draft: FirstSetupDraft, now = new Date()) {
  const setup = resolveFirstSetup(draft, now);
  const twoDigits = (value: number) => String(value).padStart(2, '0');

  return {
    onboardingMode: 'first_setup',
    prefillLabel: draft.useCaseType === 'custom' ? cleanName(draft.name) : setup.label,
    prefillRepeatDays: normalizeRepeatDays(setup.days).join(','),
    prefillTime: `${twoDigits(setup.time.hour)}:${twoDigits(setup.time.minute)}`,
    prefillUseCaseType: setup.useCaseType,
    // Left out until someone picks one, so the form keeps following the category too.
    ...(draft.attention ? { prefillAttention: draft.attention } : {}),
  };
}

export function readPrefillTime(value: string | undefined): ClockTime | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value ?? '');
  return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null;
}

export function readPrefillRepeatDays(value: string | undefined): RepeatWeekday[] | null {
  return value && /^[0-6](,[0-6])*$/.test(value) ? normalizeRepeatDays(value.split(',').map(Number)) : null;
}
