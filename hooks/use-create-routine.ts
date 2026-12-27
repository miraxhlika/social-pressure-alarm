import type { CreateAttention } from '@/hooks/use-create-attention';
import type { CreateDetails } from '@/hooks/use-create-details';
import type { CreateProof } from '@/hooks/use-create-proof';
import type { CreateSchedule } from '@/hooks/use-create-schedule';
import {
  FIRST_RUN_GRACE_SECONDS,
  getCheckpointTemplate,
  getCheckpointTemplateDefaults,
  getDefaultProof,
} from '@/lib/checkpoint-templates';
import type { UseCaseType } from '@/types/alarm';

/** Picking a routine fills in what suits it, but never replaces what someone chose themselves. */
export function useCreateRoutine({
  attention,
  details,
  isEditMode,
  isFirstCheckpoint,
  placeObject,
  proof,
  schedule,
}: {
  attention: CreateAttention;
  details: CreateDetails;
  isEditMode: boolean;
  isFirstCheckpoint: boolean;
  placeObject: string;
  proof: CreateProof;
  schedule: CreateSchedule;
}) {
  return (useCaseType: UseCaseType, { isShortcut = false }: { isShortcut?: boolean } = {}) => {
    const defaults = getCheckpointTemplateDefaults(useCaseType);
    const canWalk = proof.stepAccess !== 'unavailable';
    // A shortcut leaves nothing to do but save, so it never asks for a code first.
    const suggestProof = (type: UseCaseType) => {
      const suggested = getDefaultProof(type, { canWalk });
      return isShortcut && suggested === 'scan' ? 'confirm' : suggested;
    };

    details.setUseCaseType(defaults.useCaseType);
    schedule.suggestDays(defaults.repeatSchedule === 'weekdays' ? 'weekdays' : 'daily');
    attention.suggestWindow(isFirstCheckpoint ? FIRST_RUN_GRACE_SECONDS : defaults.gracePeriodSeconds);
    // Follow the new routine's suggestion unless this checkpoint already has its own way to finish.
    if (
      !isEditMode &&
      !proof.code.isLinked &&
      !proof.tag.isLinked &&
      proof.value === suggestProof(details.useCaseType)
    ) {
      proof.setValue(suggestProof(useCaseType));
    }
    if (!details.label.trim() || details.label === getCheckpointTemplate(details.useCaseType).defaultLabel) {
      details.replaceName(defaults.label);
    }
    if (!placeObject.trim()) {
      details.setEnteredPlace(null);
    }
  };
}
