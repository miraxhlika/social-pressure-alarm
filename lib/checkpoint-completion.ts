import {
  Alarm,
  AlarmEventSharePayload,
  AlarmProofCodeType,
  ChecklistItem,
  CompletionMethod,
  MAX_CHECKLIST_ITEMS,
  MAX_CHECKLIST_ITEM_LENGTH,
  ProofMethod,
  ShownProofMethod,
} from '../types/alarm';
import { STEPS_TO_WALK } from './checkpoint-steps-plan';
import { normalizeTagId } from './checkpoint-tag-plan';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Alarms saved before completion methods existed always required a scan, so a
 * missing value falls back to `scan` unless there is no code to scan.
 */
export function normalizeCompletionMethod(value: unknown, expectedQrPayload: string): CompletionMethod {
  if (value === 'confirm' || value === 'scan') {
    return value === 'scan' && !expectedQrPayload.trim() ? 'confirm' : value;
  }

  return expectedQrPayload.trim() ? 'scan' : 'confirm';
}

/** What a checkpoint asks for. */
export type CheckpointProof = 'confirm' | 'walk' | 'scan' | 'tag';

type ProofSource = Partial<Pick<Alarm, 'completionMethod' | 'proofMethod' | 'proofTagId'>>;

/**
 * The one place that decides how a checkpoint is finished. A code always wins, because an older app
 * version can switch a walk to a code without knowing about the walk.
 */
export function getProof(alarm: ProofSource): CheckpointProof {
  if (alarm.completionMethod === 'scan') {
    return 'scan';
  }

  if (alarm.proofMethod === 'walk') {
    return 'walk';
  }

  // Without a tag to compare with, nobody could ever check in.
  return alarm.proofMethod === 'tag' && alarm.proofTagId ? 'tag' : 'confirm';
}

function normalizeProofMethod(value: unknown): ProofMethod | undefined {
  return value === 'confirm' || value === 'walk' || value === 'tag' ? value : undefined;
}

export function normalizeProof(
  method: unknown,
  tagId: unknown
): Pick<Alarm, 'proofMethod' | 'proofTagId'> {
  const proofMethod = normalizeProofMethod(method);
  const proofTagId = proofMethod === 'tag' ? normalizeTagId(tagId) : undefined;

  return { proofMethod: proofMethod === 'tag' && !proofTagId ? undefined : proofMethod, proofTagId };
}

/** The fields to save for a choice made in the form. */
export function getProofFields(
  proof: CheckpointProof,
  tagId?: string
): Pick<Alarm, 'completionMethod' | 'proofMethod' | 'proofTagId'> {
  return {
    completionMethod: proof === 'scan' ? 'scan' : 'confirm',
    // Always one of the three, so a choice made here is never mistaken for a copy that lacks one.
    ...normalizeProof(proof === 'scan' ? 'confirm' : proof, tagId),
  };
}

export function normalizeShownProof(value: unknown): ShownProofMethod | undefined {
  return value === 'walk' || value === 'tag' ? value : undefined;
}

/** Checkpoints saved before code types existed are recognised by what the code holds. */
export function getProofCodeType(
  alarm: Partial<Pick<Alarm, 'expectedQrPayload' | 'proofCodeType'>>
): AlarmProofCodeType {
  if (alarm.proofCodeType) {
    return alarm.proofCodeType;
  }

  const payload = alarm.expectedQrPayload?.trim() ?? '';

  return /^[0-9]{8,14}$/.test(payload) || /^[A-Z0-9 -]{8,32}$/.test(payload) ? 'barcode' : 'qr';
}

export function createChecklistItemId() {
  return `item-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeChecklistItems(value: unknown): ChecklistItem[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const seenIds = new Set<string>();
  const items = value.flatMap((rawItem): ChecklistItem[] => {
    if (!isRecord(rawItem) || typeof rawItem.label !== 'string') {
      return [];
    }

    const label = rawItem.label.trim().slice(0, MAX_CHECKLIST_ITEM_LENGTH);

    if (!label) {
      return [];
    }

    const rawId = typeof rawItem.id === 'string' ? rawItem.id.trim() : '';
    const id = rawId && !seenIds.has(rawId) ? rawId : createChecklistItemId();
    seenIds.add(id);

    return [{ id, label }];
  });

  return items.length > 0 ? items.slice(0, MAX_CHECKLIST_ITEMS) : undefined;
}

export function normalizeSharedCompletionDetails(
  payload: Record<string, unknown>
): Pick<AlarmEventSharePayload, 'completionMethod' | 'proofMethod' | 'checklistItemCount'> {
  return {
    completionMethod:
      payload.completionMethod === 'confirm' || payload.completionMethod === 'scan'
        ? (payload.completionMethod as CompletionMethod)
        : undefined,
    proofMethod: normalizeShownProof(payload.proofMethod),
    checklistItemCount:
      typeof payload.checklistItemCount === 'number' && Number.isFinite(payload.checklistItemCount)
        ? Math.max(0, Math.min(MAX_CHECKLIST_ITEMS, Math.trunc(payload.checklistItemCount)))
        : undefined,
  };
}

/** History recorded before completion methods existed was always a scan. */
export function getCompletionMethodLabel(method: CompletionMethod | undefined, shownProof?: ShownProofMethod) {
  if (method === 'confirm' && shownProof) {
    return shownProof === 'walk' ? `Walked ${STEPS_TO_WALK} steps` : 'Tag tapped';
  }

  return method === 'confirm' ? 'Confirmed by you' : 'Code scanned';
}
