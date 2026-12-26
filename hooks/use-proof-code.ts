import { useCallback, useState } from 'react';

import { useCodeScanner } from '@/hooks/use-code-scanner';
import { useProofReadiness } from '@/hooks/use-proof-readiness';
import { createMadeCode } from '@/lib/code-sticker';
import { isMadeCode } from '@/lib/code-sticker-plan';
import { getProofCodeType } from '@/lib/checkpoint-completion';
import type { LinkMode } from '@/lib/create-proof-plan';
import { haptics } from '@/lib/haptics';
import type { AlarmProofCodeType, CheckpointPreset } from '@/types/alarm';

/** The code that clears the checkpoint: scanned, picked from the saved ones or made here. */
export function useProofCode({
  clearError,
  onMissing,
  userId,
}: {
  clearError: () => void;
  /** There is nothing to test yet. */
  onMissing: () => void;
  userId: string | undefined;
}) {
  const [payload, setPayload] = useState('');
  const [linkMode, setLinkMode] = useState<LinkMode>('scan');
  const [codeType, setCodeType] = useState<AlarmProofCodeType>('qr');
  const [capturedAt, setCapturedAt] = useState<string | null>(null);
  const [presets, setPresets] = useState<CheckpointPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const { proofCodeVerifiedAt: verifiedAt, recordTest } = useProofReadiness(payload, userId);

  const link = (code: { payload: string; type: AlarmProofCodeType; capturedAt: string; presetId: string | null }) => {
    setPayload(code.payload);
    setCodeType(code.type);
    setCapturedAt(code.capturedAt);
    setSelectedPresetId(code.presetId);
    clearError();
  };

  const scanner = useCodeScanner({
    onLink: (scanned, scannedType) => {
      const type = scannedType === 'qr' ? 'qr' : 'barcode';
      haptics.success();
      link({ payload: scanned, type, capturedAt: new Date().toISOString(), presetId: null });
      return type === 'barcode' ? 'Barcode linked.' : 'QR code linked.';
    },
    onTest: (scanned) => {
      const didMatch = scanned.trim() === payload.trim();

      if (didMatch) {
        haptics.success();
      } else {
        haptics.error();
      }

      recordTest(didMatch);
      return didMatch
        ? 'Test scan matched. This code is ready for the live checkpoint.'
        : 'Test scan did not match. The live checkpoint will reject this code.';
    },
  });

  const load = useCallback((saved: { payload: string; type: AlarmProofCodeType; capturedAt: string | null }) => {
    setPayload(saved.payload);
    setLinkMode('scan');
    setCodeType(saved.type);
    setCapturedAt(saved.capturedAt);
    setSelectedPresetId(null);
  }, []);

  return {
    capturedAt,
    codeType,
    isLinked: payload.trim().length > 0,
    linkMode,
    payload,
    presets,
    scanner,
    selectedPresetId,
    verifiedAt,
    load,
    setPresets,
    clear: () => {
      setPayload('');
      setCapturedAt(null);
      setSelectedPresetId(null);
      clearError();
      setLinkMode('scan');
      scanner.clearMessage();
    },
    make: () => {
      setLinkMode('make');
      scanner.putAway('');

      // Making another would leave an already printed sticker useless.
      if (isMadeCode(payload)) {
        return;
      }

      haptics.success();
      link({ payload: createMadeCode(), type: 'qr', capturedAt: new Date().toISOString(), presetId: null });
    },
    openPresets: () => {
      setLinkMode('saved');
      scanner.putAway(presets.length > 0 ? 'Choose one saved code below.' : 'No saved codes are available yet.');
    },
    scan: async () => {
      setLinkMode('scan');
      setSelectedPresetId(null);
      await scanner.open('link', {
        blocked: 'Camera access is blocked. Open Settings to scan proof codes for this checkpoint.',
        opening: '',
        refused: 'Camera access is required to scan proof codes for this checkpoint.',
      });
    },
    test: async () => {
      if (!payload.trim()) {
        onMissing();
        return;
      }

      await scanner.open('test', {
        blocked: 'Camera access is blocked. Open Settings to test this proof code.',
        opening: 'Scan the saved QR code or barcode once to verify it matches this checkpoint.',
        refused: 'Camera access is required to scan and test this proof code.',
      });
    },
    pickPreset: (preset: CheckpointPreset) => {
      setLinkMode('saved');
      link({
        payload: preset.expectedQrPayload,
        type: getProofCodeType(preset),
        capturedAt: preset.createdAt,
        presetId: preset.id,
      });
      scanner.putAway(`Using saved code from ${preset.label}.`);
    },
  };
}

export type ProofCode = ReturnType<typeof useProofCode>;
