import type { AlarmProofCodeType, UseCaseType } from '../types/alarm';
import type { CheckpointProof } from './checkpoint-completion';
import type { StepAccess } from './checkpoint-steps-plan';
import { getDefaultProof } from './checkpoint-templates';

/** How a checkpoint in the form is finished, and the code linked to it. No React Native imports so Deno can test it. */

export type LinkMode = 'scan' | 'saved' | 'make';
export type ScannerPurpose = 'link' | 'test';
export type LastScan = { payload: string; purpose: ScannerPurpose; scannedAt: number };

const SCAN_DEDUPE_WINDOW_MS = 3000;
const PROOF_ORDER: readonly CheckpointProof[] = ['walk', 'scan', 'tag', 'confirm'];

/** The camera reports the same code many times a second. */
export function isRepeatScan(previous: LastScan | null, scan: LastScan) {
  return (
    previous !== null &&
    previous.payload === scan.payload &&
    previous.purpose === scan.purpose &&
    scan.scannedAt - previous.scannedAt < SCAN_DEDUPE_WINDOW_MS
  );
}

/** The routine's suggested way to finish comes first, without the ones this phone can't do. */
export function getProofChoices({
  canTapTag,
  savedProof,
  stepAccess,
  useCaseType,
}: {
  canTapTag: boolean;
  /** How the checkpoint being edited or copied is finished. It stays a choice, also on a phone that can't do it. */
  savedProof: CheckpointProof | null;
  stepAccess: StepAccess;
  useCaseType: UseCaseType;
}): CheckpointProof[] {
  const canWalk = stepAccess !== 'unavailable';
  const suggestedProof = getDefaultProof(useCaseType, { canWalk });

  return [suggestedProof, ...PROOF_ORDER.filter((option) => option !== suggestedProof)].filter(
    (option) =>
      option === savedProof || (option === 'walk' ? canWalk : option === 'tag' ? canTapTag : true)
  );
}

export function getLinkModeLabel(linkMode: LinkMode, codeType: AlarmProofCodeType) {
  switch (linkMode) {
    case 'saved':
      return 'Saved code';
    case 'make':
      return 'Made here';
    default:
      return codeType === 'barcode' ? 'Scanned barcode' : 'Scanned QR';
  }
}

/** A short name for a code, so its contents never show on screen. */
export function buildSavedCodeId(payload: string) {
  let hash = 0;

  for (let index = 0; index < payload.length; index += 1) {
    hash = (hash * 31 + payload.charCodeAt(index)) >>> 0;
  }

  const hashPart = hash.toString(16).toUpperCase().padStart(8, '0');
  const lengthPart = payload.length.toString(16).toUpperCase().padStart(4, '0');

  return `CP-${hashPart.slice(0, 4)}-${hashPart.slice(4)}-${lengthPart}`;
}
