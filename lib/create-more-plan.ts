import type { CheckpointAttention, StillUpMinutes, UseCaseType } from '../types/alarm';
import { getDefaultAttention, getMinGraceSeconds } from './attention-plan';
import { formatGracePeriodLabel, getCheckpointTemplate } from './checkpoint-templates';

/** What waits under More, and what of it was changed. No React Native imports so Deno can test it. */

/** In the order they are shown. */
export const MORE_FIELDS = [
  'attention',
  'still-up',
  'window',
  'checklist',
  'category',
  'sound',
  'place',
  'notes',
] as const;

export type MoreField = (typeof MORE_FIELDS)[number];

export function isMoreField(field: string): field is MoreField {
  return MORE_FIELDS.some((name) => name === field);
}

/** The settings that aren't the usual ones for this routine, so a closed More never hides them. */
export function getMoreChanges({
  attention,
  canChooseAttention,
  checklistCount,
  hasNotes,
  label,
  place,
  soundLabel,
  stillUpMinutes,
  suggestedWindowSeconds,
  useCaseType,
  windowSeconds,
}: {
  /** What was picked, also when this time only leaves room for a reminder. */
  attention: CheckpointAttention;
  canChooseAttention: boolean;
  checklistCount: number;
  hasNotes: boolean;
  label: string;
  /** Empty unless someone entered one. */
  place: string;
  /** Null while it sounds like the rest, or when only its alarm is heard. */
  soundLabel: string | null;
  /** 0 when it is off or can't be asked. */
  stillUpMinutes: StillUpMinutes;
  suggestedWindowSeconds: number;
  useCaseType: UseCaseType;
  windowSeconds: number;
}): string[] {
  const { defaultLabel, title } = getCheckpointTemplate(useCaseType);
  const usualWindow = Math.max(suggestedWindowSeconds, getMinGraceSeconds(attention));
  const isNamedAfterRoutine = [defaultLabel, title].some(
    (name) => name.toLocaleLowerCase() === label.trim().toLocaleLowerCase()
  );

  return [
    canChooseAttention && attention !== getDefaultAttention(useCaseType)
      ? attention === 'alarm' ? 'Alarm' : 'Reminder'
      : '',
    stillUpMinutes ? `Still up after ${stillUpMinutes} min` : '',
    windowSeconds > 0 && windowSeconds !== usualWindow ? `${formatGracePeriodLabel(windowSeconds)} to check in` : '',
    checklistCount ? `${checklistCount} to tick off` : '',
    useCaseType !== 'custom' && !isNamedAfterRoutine ? title : '',
    soundLabel ?? '',
    place.trim(),
    hasNotes ? 'Notes' : '',
  ].filter(Boolean);
}

export function getMoreSubtitle(changes: readonly string[], canChooseAttention: boolean) {
  if (changes.length > 0) {
    return changes.join(' · ');
  }

  return canChooseAttention
    ? 'Alarm or reminder, time to check in, checklist, notes'
    : 'Time to check in, checklist, sound, notes';
}
