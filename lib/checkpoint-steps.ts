import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

import type { StepAccess, StepReading } from '@/lib/checkpoint-steps-plan';
import { readStepStandIn, type StepStandIn } from '@/lib/proof-stand-in';

/**
 * Bridge to the phone's step counter. It counts by itself all day, so a total since a moment
 * includes steps taken with the phone locked. iPhone only.
 */

type CheckpointStepsNativeModule = {
  getAccess(): StepAccess;
  requestAccess(): Promise<StepAccess>;
  countSince(sinceMs: number): Promise<number>;
  startUpdates(sinceMs: number): void;
  stopUpdates(): void;
  addListener(event: 'onSteps', listener: (reading: StepReading) => void): { remove(): void };
  addListener(event: 'onStepsFailed', listener: () => void): { remove(): void };
};

const nativeModule =
  Platform.OS === 'ios' ? requireOptionalNativeModule<CheckpointStepsNativeModule>('CheckpointSteps') : null;

/** Never shows the prompt. */
export function getStepAccess(): StepAccess {
  const standIn = readStepStandIn();
  return standIn ? getStandInAccess(standIn) : (nativeModule?.getAccess() ?? 'unavailable');
}

/** Shows the prompt the first time, and only then. */
export async function requestStepAccess(): Promise<StepAccess> {
  if (readStepStandIn()) {
    didAllowStandIn = true;
    return getStepAccess();
  }

  return nativeModule ? nativeModule.requestAccess() : 'unavailable';
}

/** All steps since a moment. Fails when the phone won't say. */
export async function countStepsSince(sinceMs: number): Promise<number> {
  const standIn = readStepStandIn();

  if (standIn) {
    return countStandInSteps(standIn, sinceMs);
  }

  if (!nativeModule) {
    throw new Error('Steps can’t be counted on this phone.');
  }

  return nativeModule.countSince(sinceMs);
}

/** Reports the total again each time it changes. One watcher at a time. Returns how to stop. */
export function watchSteps(
  sinceMs: number,
  { onFail, onSteps }: { onFail: () => void; onSteps: (reading: StepReading) => void }
): () => void {
  const standIn = readStepStandIn();

  if (standIn) {
    const interval = setInterval(() => {
      void countStandInSteps(standIn, sinceMs).then((steps) => onSteps({ sinceMs, steps }), onFail);
    }, 1300);
    return () => clearInterval(interval);
  }

  if (!nativeModule) {
    return () => undefined;
  }

  const subscriptions = [
    nativeModule.addListener('onSteps', onSteps),
    nativeModule.addListener('onStepsFailed', onFail),
  ];
  nativeModule.startUpdates(sinceMs);

  return () => {
    nativeModule.stopUpdates();
    subscriptions.forEach((subscription) => subscription.remove());
  };
}

let didAllowStandIn = false;
let standInWalk = { sinceMs: 0, startedAt: 0 };
/** As slow to start as the real one. */
const STAND_IN_LAG_MS = 3500;
const STAND_IN_STEP_MS = 480;

function getStandInAccess(standIn: StepStandIn): StepAccess {
  if (standIn === 'denied') {
    return 'denied';
  }

  return standIn === 'asks' && !didAllowStandIn ? 'undetermined' : 'granted';
}

async function countStandInSteps(standIn: StepStandIn, sinceMs: number) {
  if (standIn === 'broken') {
    throw new Error('The stand-in never answers.');
  }

  if (standIn === 'still' || standIn === 'walked') {
    return standIn === 'walked' ? 34 : 0;
  }

  if (standInWalk.sinceMs !== sinceMs) {
    standInWalk = { sinceMs, startedAt: Date.now() + STAND_IN_LAG_MS };
  }

  return Math.max(0, Math.floor((Date.now() - standInWalk.startedAt) / STAND_IN_STEP_MS));
}
