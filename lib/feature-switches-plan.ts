/** The rules for features that can be switched off from the server. No React Native imports so Deno can test it. */

/** `still_up` is the question some time after a check-in, `alarm_sounds` the choice of alarm sound. */
export const FEATURE_SWITCHES = ['alarms', 'still_up', 'alarm_sounds'] as const;
export type FeatureSwitch = (typeof FEATURE_SWITCHES)[number];

export type SavedSwitches = {
  checkedAt: number;
  /** Only what is off, so anything unknown is on. */
  off: string[];
};

export const SWITCH_MAX_AGE_MS = 4 * 60 * 60 * 1000;

export function isSwitchedOn(saved: SavedSwitches | null, key: FeatureSwitch) {
  return !saved?.off.includes(key);
}

/** Whether the new answer turns a feature this version knows on or off. */
export function hasSwitchChanged(before: SavedSwitches | null, after: SavedSwitches | null) {
  return FEATURE_SWITCHES.some((key) => isSwitchedOn(before, key) !== isSwitchedOn(after, key));
}

export function needsSwitchCheck(saved: SavedSwitches | null, now: number) {
  return !saved || now < saved.checkedAt || now - saved.checkedAt >= SWITCH_MAX_AGE_MS;
}

export function normalizeSavedSwitches(rawValue: string | null): SavedSwitches | null {
  try {
    const value = JSON.parse(rawValue ?? 'null') as Partial<SavedSwitches> | null;
    return typeof value?.checkedAt === 'number' && Array.isArray(value.off)
      ? { checkedAt: value.checkedAt, off: value.off.filter((key) => typeof key === 'string') }
      : null;
  } catch {
    return null;
  }
}
