import { type BarcodeScanningResult, useCameraPermissions } from 'expo-camera';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { type LastScan, type ScannerPurpose, isRepeatScan } from '@/lib/create-proof-plan';

const ENABLE_AGAIN_MS = 500;

/** The camera on the code step: its permission, whether it is open, and one result per scan. */
export function useCodeScanner({
  onLink,
  onTest,
}: {
  /** Returns what to say about the code. */
  onLink: (payload: string, type: string) => string;
  onTest: (payload: string) => string;
}) {
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const [isVisible, setIsVisible] = useState(false);
  const [purpose, setPurpose] = useState<ScannerPurpose>('link');
  const [message, setMessage] = useState('');
  const [isEnabled, setIsEnabled] = useState(true);
  const enableTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScan = useRef<LastScan | null>(null);

  const refreshPermission = useCallback(async () => {
    await getPermission().catch(() => null);
  }, [getPermission]);

  useEffect(() => {
    void refreshPermission();

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void refreshPermission();
      }
    });

    return () => subscription.remove();
  }, [refreshPermission]);

  useEffect(() => {
    return () => {
      if (enableTimeout.current) {
        clearTimeout(enableTimeout.current);
      }
    };
  }, []);

  const show = () => {
    setIsEnabled(true);
    setIsVisible(true);
  };

  return {
    canAskAgain: permission?.canAskAgain,
    isEnabled,
    isGranted: Boolean(permission?.granted),
    isVisible,
    message,
    purpose,
    hide: () => setIsVisible(false),
    /** Asks for the camera first when it has to. */
    open: async (
      nextPurpose: ScannerPurpose,
      messages: { blocked: string; opening: string; refused: string }
    ) => {
      setPurpose(nextPurpose);
      lastScan.current = null;
      setMessage(messages.opening);

      if (!permission?.granted) {
        if (permission?.canAskAgain === false) {
          setMessage(messages.blocked);
          return;
        }

        const response = await requestPermission();

        if (!response.granted) {
          setMessage(messages.refused);
          return;
        }
      }

      show();
    },
    /** From the note about the camera: the way back is Settings once iOS won't ask again. */
    fixPermission: async () => {
      if (permission?.canAskAgain === false) {
        await Linking.openSettings().catch(() => null);
        return;
      }

      const response = await requestPermission();

      if (!response.granted) {
        setMessage('Camera is still unavailable. Allow camera access to scan a QR code or barcode.');
        return;
      }

      setMessage(purpose === 'test' ? 'Camera ready. Scan the saved proof code to verify it.' : '');
      show();
    },
    /** Back to linking, with nothing said. The camera stays as it is. */
    clearMessage: () => {
      setPurpose('link');
      setMessage('');
    },
    /** For another way to link a code, so the same one can be scanned again right after. */
    putAway: (nextMessage: string) => {
      setIsVisible(false);
      setPurpose('link');
      lastScan.current = null;
      setMessage(nextMessage);
    },
    handleScan: ({ data, type }: BarcodeScanningResult) => {
      if (!isEnabled) {
        return;
      }

      const scan: LastScan = { payload: data, purpose, scannedAt: Date.now() };
      const isRepeat = isRepeatScan(lastScan.current, scan);
      lastScan.current = scan;

      if (isRepeat) {
        return;
      }

      setIsEnabled(false);
      setMessage(purpose === 'test' ? onTest(data) : onLink(data, type));
      setIsVisible(false);

      if (enableTimeout.current) {
        clearTimeout(enableTimeout.current);
      }

      enableTimeout.current = setTimeout(() => setIsEnabled(true), ENABLE_AGAIN_MS);
    },
  };
}

export type CodeScanner = ReturnType<typeof useCodeScanner>;
