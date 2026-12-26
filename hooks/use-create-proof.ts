import { useState } from 'react';

import { useProofCode } from '@/hooks/use-proof-code';
import { useStepAccess } from '@/hooks/use-step-access';
import { useTagLink } from '@/hooks/use-tag-link';
import type { CheckpointProof } from '@/lib/checkpoint-completion';

/** How the checkpoint is finished, and whether what that needs is linked. */
export function useCreateProof(options: Parameters<typeof useProofCode>[0]) {
  const [value, setValue] = useState<CheckpointProof>('confirm');
  const { access: stepAccess, request: requestSteps } = useStepAccess();
  const code = useProofCode(options);
  const tag = useTagLink();
  const needsLink = value === 'scan' || value === 'tag';
  const isLinked = value === 'tag' ? tag.isLinked : code.isLinked;

  return {
    asksForSteps: value === 'walk' && stepAccess === 'undetermined',
    canSave: !needsLink || isLinked,
    code,
    isLinked,
    needsLink,
    stepAccess,
    tag,
    value,
    requestSteps,
    setValue,
  };
}

export type CreateProof = ReturnType<typeof useCreateProof>;
