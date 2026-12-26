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

/** Picking a category fills in what suits it, but never replaces what someone chose themselves. */
export function useCreateRoutine({
  attention,
  clearWindowError,
  details,
  isEditMode,
  isFirstCheckpoint,
  placeObject,
  proof,
  schedule,
}: {
  attention: CreateAttention;
  clearWindowError: () => void;
  details: CreateDetails;
  isEditMode: boolean;
  isFirstCheckpoint: boolean;
  placeObject: string;
  proof: CreateProof;
  schedule: CreateSchedule;
}) {
  return (useCaseType: UseCaseType) => {
    const defaults = getCheckpointTemplateDefaults(useCaseType);
    const canWalk = proof.stepAccess !== 'unavailable';

    details.setUseCaseType(defaults.useCaseType);
    schedule.suggestRepeat(defaults.repeatSchedule === 'once' ? 'daily' : defaults.repeatSchedule);
    attention.loadWindow(isFirstCheckpoint ? FIRST_RUN_GRACE_SECONDS : defaults.gracePeriodSeconds);
    // Follow the new routine's suggestion unless this checkpoint already has its own way to finish.
    if (
      !isEditMode &&
      !proof.code.isLinked &&
      !proof.tag.isLinked &&
      proof.value === getDefaultProof(details.useCaseType, { canWalk })
    ) {
      proof.setValue(getDefaultProof(useCaseType, { canWalk }));
    }
    if (!details.label.trim() || details.label === getCheckpointTemplate(details.useCaseType).defaultLabel) {
      details.replaceName(defaults.label);
    }
    if (!placeObject.trim()) {
      details.setEnteredPlace(null);
    }
    clearWindowError();
  };
}
