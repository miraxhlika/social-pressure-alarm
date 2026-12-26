import type { Alarm, AlarmNotificationKind, ChecklistItem, CheckpointAttention } from '../types/alarm';
import { getDeviceTimezone } from './alarm-schedule';
import { getMinGraceSeconds } from './attention-plan';
import { normalizeChecklistItems } from './checkpoint-completion';
import { getWalkFallbackNote } from './checkpoint-steps-plan';

/** What the form checks before saving and what it says after. No React Native imports so Deno can test it. */

export type FormErrors = {
  label?: string;
  expectedQrPayload?: string;
  gracePeriodSeconds?: string;
  schedule?: string;
};

export function getWindowError(seconds: number, attention: CheckpointAttention) {
  if (seconds >= getMinGraceSeconds(attention)) {
    return undefined;
  }

  return attention === 'alarm'
    ? 'An alarm needs at least 300 seconds (5 min), so it can ring again.'
    : 'Use at least 15 seconds.';
}

/** Only what is wrong. Empty when it can be saved. */
export function getFormErrors({
  attention,
  isCodeMissing = false,
  label,
  scheduleError,
  windowSeconds,
}: {
  attention: CheckpointAttention;
  isCodeMissing?: boolean;
  label: string;
  scheduleError: string | undefined;
  windowSeconds: number;
}): FormErrors {
  const errors: FormErrors = {};

  if (!label.trim()) {
    errors.label = 'Give it a name first.';
  }

  if (isCodeMissing) {
    errors.expectedQrPayload = 'Scan or choose the exact code this checkpoint should accept.';
  }

  const windowError = getWindowError(windowSeconds, attention);
  if (windowError) {
    errors.gracePeriodSeconds = windowError;
  }

  if (scheduleError) {
    errors.schedule = scheduleError;
  }

  return errors;
}

/** Everything worth knowing about a checkpoint that was saved but isn't quite what was asked for. */
export function getSaveWarnings({
  didRefuseSteps,
  isExactTimingOff,
  isNothingSet,
  isRinging,
  omittedKinds,
  reach,
}: {
  didRefuseSteps: boolean;
  isExactTimingOff: boolean;
  isNothingSet: boolean;
  /** iOS can refuse an alarm that it allowed the app to set. */
  isRinging: boolean;
  omittedKinds: readonly AlarmNotificationKind[];
  reach: 'alarm' | 'reminder' | 'nothing';
}): string[] {
  const missingExtras = [
    omittedKinds.includes('urgency') ? 'last call' : null,
    omittedKinds.includes('readiness') ? 'evening prep' : null,
  ].filter((name) => name !== null);

  return [
    isExactTimingOff
      ? 'Exact timing is off, so reminders may arrive late. Turn it on in the You tab, under Notifications.'
      : null,
    reach === 'alarm' && !isRinging
      ? isNothingSet
        ? 'The alarm couldn’t be set, and notifications are off, so nothing can reach you yet. Allow notifications in Settings, and this comes as a reminder.'
        : 'The alarm couldn’t be set, so this comes as a normal notification for now.'
      : null,
    omittedKinds.includes('ring') ? 'Your phone has no room for more alarms, so this one may ring less often.' : null,
    missingExtras.length > 0
      ? `Your phone’s notification limit is reached, so this checkpoint has no ${missingExtras.join(' or ')}.`
      : null,
    didRefuseSteps ? getWalkFallbackNote('denied') : null,
  ].filter((warning) => warning !== null);
}

/** What someone chose, as it is in the form. */
export type FormFields = Pick<
  Alarm,
  | 'hour'
  | 'minute'
  | 'label'
  | 'useCaseType'
  | 'completionMethod'
  | 'expectedQrPayload'
  | 'proofCodeType'
  | 'proofMethod'
  | 'proofTagId'
  | 'soundId'
  | 'attention'
  | 'stillUpMinutes'
  | 'repeatSchedule'
  | 'repeatDays'
  | 'gracePeriodSeconds'
  | 'socialSettings'
> & { checklistItems: ChecklistItem[]; notes: string; placeObject: string };

/** The checkpoint as it goes to the scheduler. `edited` is the saved one that this replaces. */
export function buildCheckpoint(
  fields: FormFields,
  { edited, id, now = new Date() }: { edited: Alarm | null; id: string; now?: Date }
): Alarm {
  const label = fields.label.trim();
  const isScan = fields.completionMethod === 'scan';

  return {
    ...fields,
    id,
    label,
    placeObject: fields.placeObject.trim() || label,
    notes: fields.notes.trim() || undefined,
    expectedQrPayload: isScan ? fields.expectedQrPayload.trim() : '',
    proofCodeType: isScan ? fields.proofCodeType : undefined,
    checklistItems: normalizeChecklistItems(fields.checklistItems),
    repeatDays: fields.repeatSchedule === 'custom' ? fields.repeatDays : undefined,
    timezone: getDeviceTimezone(),
    scheduleRevision: edited ? edited.scheduleRevision + 1 : 1,
    isActive: true,
    createdAt: edited ? edited.createdAt : now.toISOString(),
    lastOutcome: undefined,
  };
}
