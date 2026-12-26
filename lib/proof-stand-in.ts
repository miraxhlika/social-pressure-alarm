import { Platform, Settings } from 'react-native';

import { isRingTestAvailable } from '@/lib/ring-test-access';

/**
 * Pretends to be the step counter or the tag reader, because the simulator has neither. Only in
 * builds with the ring test: everywhere else both functions return null, whatever is saved.
 *
 * Pick one on the ring test screen, or before launch with
 * `xcrun simctl spawn booted defaults write <bundle id> checkpointStepStandIn walks`.
 */

export const STEP_STAND_INS = [
  { id: 'off', label: 'Off' },
  { id: 'walks', label: 'Walks' },
  { id: 'walked', label: 'Already walked' },
  { id: 'still', label: 'Stands still' },
  { id: 'asks', label: 'Not asked yet' },
  { id: 'denied', label: 'Refused' },
  { id: 'broken', label: 'No answer' },
] as const;
export const TAG_STAND_INS = [
  { id: 'off', label: 'Off' },
  { id: 'matches', label: 'Same tag' },
  { id: 'different', label: 'Different tags' },
  { id: 'random', label: 'Bank card' },
  { id: 'cancelled', label: 'Closes the sheet' },
  { id: 'timed-out', label: 'Finds nothing' },
  { id: 'failed', label: 'Can’t read' },
] as const;

export type StepStandIn = Exclude<(typeof STEP_STAND_INS)[number]['id'], 'off'>;
export type TagStandIn = Exclude<(typeof TAG_STAND_INS)[number]['id'], 'off'>;

const STEP_KEY = 'checkpointStepStandIn';
const TAG_KEY = 'checkpointTagStandIn';
const canStandIn = isRingTestAvailable && Platform.OS === 'ios';

function read<T extends string>(key: string, options: readonly { id: T | 'off' }[]) {
  const saved: unknown = canStandIn ? Settings.get(key) : null;
  const option = options.find(({ id }) => id === saved);
  return option && option.id !== 'off' ? (option.id as Exclude<T, 'off'>) : null;
}

export function readStepStandIn(): StepStandIn | null {
  return read(STEP_KEY, STEP_STAND_INS);
}

export function readTagStandIn(): TagStandIn | null {
  return read(TAG_KEY, TAG_STAND_INS);
}

export function saveStandIn(kind: 'steps' | 'tag', id: string) {
  if (canStandIn) {
    Settings.set({ [kind === 'steps' ? STEP_KEY : TAG_KEY]: id });
  }
}
