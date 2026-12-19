import type { Alarm, CompletionMethod, RepeatSchedule, UseCaseType } from '../types/alarm';
import { getProofCodeType } from './checkpoint-completion';

export type CheckpointTemplate = {
  id: UseCaseType;
  title: string;
  shortTitle: string;
  description: string;
  defaultLabel: string;
  defaultPlace: string;
  repeatSchedule: RepeatSchedule;
  gracePeriodSeconds: number;
  defaultCompletionMethod: CompletionMethod;
  confirmPrompt: string;
  /** Shown under the Confirm option when tapping Done is easy to do without acting. */
  confirmCaution?: string;
  checklistSuggestions: string[];
  coaching: string;
};

export type CheckpointLiveCopy = {
  /** What to do, said once. */
  description: string;
  criticalDescription: string;
  permissionDescription: string;
  wrongCodeDescription: string;
};

export const DEFAULT_USE_CASE_TYPE: UseCaseType = 'custom';

/** Reach window after the reminder fires — long enough to walk to a real checkpoint. */
export const FIRST_RUN_GRACE_SECONDS = 600;

const CHECKPOINT_TEMPLATE_MAP: Record<UseCaseType, CheckpointTemplate> = {
  wake_up: {
    id: 'wake_up',
    title: 'Wake up',
    shortTitle: 'Wake-up',
    description: 'Get out of bed on time by scanning a code in another room.',
    defaultLabel: 'Wake up',
    defaultPlace: 'Bathroom sink',
    repeatSchedule: 'weekdays',
    gracePeriodSeconds: 600,
    defaultCompletionMethod: 'scan',
    confirmPrompt: 'Get out of bed and onto your feet, then hold to confirm.',
    confirmCaution: 'Done is easy to tap from bed. A code in another room works better for waking up.',
    checklistSuggestions: [],
    coaching: 'Best when the code is far enough away that you must stand up and move.',
  },
  medication: {
    id: 'medication',
    title: 'Medication',
    shortTitle: 'Medication',
    description: 'A steady reminder to take your medication on time.',
    defaultLabel: 'Take medication',
    defaultPlace: 'Medicine cabinet',
    repeatSchedule: 'daily',
    gracePeriodSeconds: 600,
    defaultCompletionMethod: 'confirm',
    confirmPrompt: 'Take your medication, then check in.',
    checklistSuggestions: [],
    coaching: 'A scan only confirms a check-in near the medication; it does not confirm that a dose was taken.',
  },
  study_start: {
    id: 'study_start',
    title: 'Study start',
    shortTitle: 'Study',
    description: 'Turn “I should start” into a clear beginning.',
    defaultLabel: 'Start studying',
    defaultPlace: 'Desk',
    repeatSchedule: 'weekdays',
    gracePeriodSeconds: 300,
    defaultCompletionMethod: 'confirm',
    confirmPrompt: 'Sit down and start the session, then check in.',
    checklistSuggestions: ['Phone away', 'Materials out'],
    coaching: 'Place the code where starting work means you are really in position.',
  },
  deep_work: {
    id: 'deep_work',
    title: 'Deep work',
    shortTitle: 'Deep work',
    description: 'Start a focused block on time.',
    defaultLabel: 'Deep work',
    defaultPlace: 'Workstation',
    repeatSchedule: 'weekdays',
    gracePeriodSeconds: 300,
    defaultCompletionMethod: 'confirm',
    confirmPrompt: 'Start the focus block, then check in.',
    checklistSuggestions: ['Notifications off', 'Task chosen'],
    coaching: 'Choose a checkpoint that marks the start of a no-distraction session.',
  },
  leave_home: {
    id: 'leave_home',
    title: 'Leave on time',
    shortTitle: 'Leave on time',
    description: 'Head out on time with everything you need.',
    defaultLabel: 'Leave home',
    defaultPlace: 'Front door',
    repeatSchedule: 'weekdays',
    gracePeriodSeconds: 300,
    defaultCompletionMethod: 'confirm',
    confirmPrompt: 'Get ready to head out, then check in.',
    checklistSuggestions: ['Keys', 'Wallet', 'Phone', 'Badge'],
    coaching: 'Keep the code at the exit so leaving and scanning stay in one motion.',
  },
  workout: {
    id: 'workout',
    title: 'Workout',
    shortTitle: 'Workout',
    description: 'Make the first step of training happen.',
    defaultLabel: 'Workout',
    defaultPlace: 'Gym bag',
    repeatSchedule: 'daily',
    gracePeriodSeconds: 600,
    defaultCompletionMethod: 'confirm',
    confirmPrompt: 'Start moving, then check in.',
    checklistSuggestions: ['Shoes', 'Water bottle', 'Headphones'],
    coaching: 'Use the bag, mat, or door so the checkpoint proves you started moving.',
  },
  custom: {
    id: 'custom',
    title: 'Custom',
    shortTitle: 'Custom',
    description: 'Start neutral, then tune the checkpoint for your own routine.',
    defaultLabel: '',
    defaultPlace: '',
    repeatSchedule: 'daily',
    gracePeriodSeconds: 300,
    defaultCompletionMethod: 'confirm',
    confirmPrompt: 'Do it, then check in.',
    checklistSuggestions: [],
    coaching: 'Useful when your commitment does not fit the standard templates yet.',
  },
};

const VALID_USE_CASE_TYPES = new Set<UseCaseType>(Object.keys(CHECKPOINT_TEMPLATE_MAP) as UseCaseType[]);

export const CHECKPOINT_TEMPLATES = [
  CHECKPOINT_TEMPLATE_MAP.wake_up,
  CHECKPOINT_TEMPLATE_MAP.leave_home,
  CHECKPOINT_TEMPLATE_MAP.study_start,
  CHECKPOINT_TEMPLATE_MAP.workout,
  CHECKPOINT_TEMPLATE_MAP.medication,
  CHECKPOINT_TEMPLATE_MAP.deep_work,
  CHECKPOINT_TEMPLATE_MAP.custom,
] as const;

/** Curated first-run choices — keep the decision set small. */
export const FIRST_CHECKPOINT_TEMPLATES = [
  CHECKPOINT_TEMPLATE_MAP.wake_up,
  CHECKPOINT_TEMPLATE_MAP.leave_home,
  CHECKPOINT_TEMPLATE_MAP.study_start,
  CHECKPOINT_TEMPLATE_MAP.workout,
] as const;

export function normalizeUseCaseType(value: unknown): UseCaseType {
  return typeof value === 'string' && VALID_USE_CASE_TYPES.has(value as UseCaseType)
    ? (value as UseCaseType)
    : DEFAULT_USE_CASE_TYPE;
}

export function getCheckpointTemplate(value: unknown) {
  return CHECKPOINT_TEMPLATE_MAP[normalizeUseCaseType(value)];
}

export function getUseCaseLabel(value: unknown) {
  return getCheckpointTemplate(value).title;
}

export function getUseCaseShortLabel(value: unknown) {
  return getCheckpointTemplate(value).shortTitle;
}

export function getCheckpointTemplateDefaults(value: unknown) {
  const template = getCheckpointTemplate(value);

  return {
    useCaseType: template.id,
    label: template.defaultLabel,
    place: template.defaultPlace,
    repeatSchedule: template.repeatSchedule,
    gracePeriodSeconds: template.gracePeriodSeconds,
    completionMethod: template.defaultCompletionMethod,
  };
}

export function formatGracePeriodLabel(gracePeriodSeconds: number) {
  if (gracePeriodSeconds < 60) {
    return `${gracePeriodSeconds}s`;
  }

  if (gracePeriodSeconds % 60 === 0) {
    const minutes = gracePeriodSeconds / 60;
    return `${minutes} min`;
  }

  return `${Math.floor(gracePeriodSeconds / 60)}m ${gracePeriodSeconds % 60}s`;
}

/** The parts of a checkpoint that its live screen copy names. */
export type CheckpointCopySource = Partial<
  Pick<Alarm, 'useCaseType' | 'label' | 'placeObject' | 'proofCodeType' | 'expectedQrPayload'>
>;

export type CheckpointNotificationCopySource = CheckpointCopySource &
  Pick<Alarm, 'label' | 'completionMethod' | 'gracePeriodSeconds'>;

/**
 * The place someone chose, or an empty string. Setup used to save the category's
 * example place, such as "Bathroom sink", on checkpoints that have no code to
 * walk to, and it saves the checkpoint's own name when the field is left empty.
 */
export function getEnteredPlace(
  source: Partial<Pick<Alarm, 'useCaseType' | 'label' | 'placeObject' | 'completionMethod'>>
) {
  const place = source.placeObject?.trim() ?? '';
  const isOwnName = place.toLocaleLowerCase() === (source.label?.trim() ?? '').toLocaleLowerCase();
  const isUnusedExample =
    source.completionMethod === 'confirm' && place === getCheckpointTemplate(source.useCaseType).defaultPlace;

  return isOwnName || isUnusedExample ? '' : place;
}

/**
 * What to scan, and where. Setup saves the checkpoint's own name as the place when none was entered,
 * and "the code at Wake up" is not a place, so that case names the code instead.
 */
function getScanTarget(source: CheckpointCopySource) {
  const codeName = getProofCodeType(source) === 'barcode' ? 'barcode' : 'QR code';
  const label = source.label?.trim() ?? '';
  const place = getEnteredPlace(source);

  if (place) {
    return `the ${codeName} at ${place}`;
  }

  return label ? `your “${label}” ${codeName}` : `your saved ${codeName}`;
}

/** The thing itself comes first. Scanning is only how it is proven. */
const SCAN_LEAD: Record<UseCaseType, string> = {
  wake_up: 'Get out of bed and scan',
  medication: 'Take your medication and scan',
  study_start: 'Sit down to study and scan',
  deep_work: 'Start the focus block and scan',
  leave_home: 'Head out and scan',
  workout: 'Start moving and scan',
  custom: 'Go and scan',
};

export function getCheckpointLiveCopy(source: CheckpointCopySource): CheckpointLiveCopy {
  const target = getScanTarget(source);

  return {
    description: `${SCAN_LEAD[normalizeUseCaseType(source.useCaseType)]} ${target}.`,
    criticalDescription: `Scan ${target} now, or this counts as missed.`,
    permissionDescription: `You need the camera to scan ${target}. Without it, this checkpoint can’t be cleared.`,
    wrongCodeDescription: `This checkpoint needs ${target}.`,
  };
}

function getConfirmNotificationCopy(source: CheckpointNotificationCopySource, secondsRemaining?: number) {
  const template = getCheckpointTemplate(source.useCaseType);
  const checkpointLabel = source.label.trim() || template.shortTitle;

  if (typeof secondsRemaining === 'number') {
    return {
      title: `${formatGracePeriodLabel(secondsRemaining)} left: ${checkpointLabel}`,
      body: `${template.confirmPrompt} Snoozing does not count.`,
    };
  }

  return {
    title: `Time to check in: ${checkpointLabel}`,
    body: `${template.confirmPrompt} You have ${formatGracePeriodLabel(source.gracePeriodSeconds)}.`,
  };
}

export function getCheckpointNotificationCopy(
  source: CheckpointNotificationCopySource,
  secondsRemaining?: number
) {
  if (source.completionMethod === 'confirm') {
    return getConfirmNotificationCopy(source, secondsRemaining);
  }

  const label = source.label.trim() || getCheckpointTemplate(source.useCaseType).shortTitle;

  if (typeof secondsRemaining === 'number') {
    return {
      title: `${formatGracePeriodLabel(secondsRemaining)} left: ${label}`,
      body: `Scan ${getScanTarget(source)} now. Snoozing does not count.`,
    };
  }

  return {
    title: `Time to check in: ${label}`,
    body: `${getCheckpointLiveCopy(source).description} You have ${formatGracePeriodLabel(source.gracePeriodSeconds)}.`,
  };
}

export function getCheckpointReadinessNotificationCopy(source: CheckpointNotificationCopySource) {
  const title = `Tomorrow: ${source.label.trim() || getCheckpointTemplate(source.useCaseType).shortTitle}`;

  return {
    title,
    body:
      source.completionMethod === 'confirm'
        ? 'Set out what you need tonight, and the morning is easier.'
        : `You’ll scan ${getScanTarget(source)}. Make sure it’s in place tonight.`,
  };
}

export function getWeeklyReviewNotificationCopy() {
  return {
    title: 'Weekly review ready',
    body: 'See what you cleared, what you missed, and what could use a change.',
  };
}
