import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

import { DoneTap, normalizeDoneTaps } from '@/lib/lock-screen-done-plan';

/**
 * iOS saves "Done" taps natively, because it can end the app before this code
 * has started. Elsewhere Done opens the app, so the tap only has to be held in
 * memory until the store is read.
 */

type CheckpointDoneTapsNativeModule = {
  getTaps(): unknown;
  removeTaps(count: number): void;
  finishBackgroundWork(): void;
};

const nativeModule =
  Platform.OS === 'ios'
    ? requireOptionalNativeModule<CheckpointDoneTapsNativeModule>('CheckpointDoneTaps')
    : null;
let heldTaps: DoneTap[] = [];

/** False in a build without the native recorder, where Done has to open the app instead. */
export function canRecordDoneInBackground() {
  return nativeModule !== null;
}

export function holdDoneTap(tap: DoneTap) {
  if (!nativeModule) {
    heldTaps = [...heldTaps, tap];
  }
}

/** The saved taps, and how to drop them once they have been dealt with. */
export function readDoneTaps() {
  if (!nativeModule) {
    const taps = heldTaps;
    return {
      taps,
      remove: () => {
        heldTaps = heldTaps.filter((tap) => !taps.includes(tap));
      },
    };
  }

  const rawTaps = nativeModule.getTaps();
  const count = Array.isArray(rawTaps) ? rawTaps.length : 0;

  return {
    taps: normalizeDoneTaps(rawTaps),
    // Oldest first, so a tap saved in the meantime stays.
    remove: () => {
      if (count > 0) {
        nativeModule.removeTaps(count);
      }
    },
  };
}

/** Tells iOS the app can be suspended again. */
export function finishDoneBackgroundWork() {
  nativeModule?.finishBackgroundWork();
}
