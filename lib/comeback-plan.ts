import type { AlarmStore } from '../types/alarm';
import { getGracePassRecovery } from './grace-pass';

/**
 * The comeback card on Today: a miss that happened while the app was closed, and a
 * banked Grace Pass that can still undo it. No React Native imports so Deno can test it.
 */

/** Older misses are left alone; bringing them up again would read as nagging. */
const COMEBACK_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_REMEMBERED_OFFERS = 50;

export type ComebackMoment = {
  alarmId: string;
  label: string;
  /** The streak the Grace Pass would keep. */
  preservedStreak: number;
  /** Identifies this one miss, so its offer is never repeated. */
  offerKey: string;
};

export function getComebackOfferKey(failure: { alarmId: string; scheduledFor?: string; failedAt: string }) {
  return `${failure.alarmId}|${new Date(failure.scheduledFor ?? failure.failedAt).getTime()}`;
}

/** The longest streak a Grace Pass can still save, unless that miss was already offered. */
export function getComebackMoment(
  store: AlarmStore,
  offeredKeys: readonly string[],
  now = Date.now()
): ComebackMoment | null {
  let best: ComebackMoment | null = null;

  for (const alarm of store.alarms) {
    const { eligible, failure, preservedStreak } = getGracePassRecovery(store, alarm.id);

    if (!eligible || !failure || now - new Date(failure.failedAt).getTime() > COMEBACK_MAX_AGE_MS) {
      continue;
    }

    const offerKey = getComebackOfferKey(failure);

    if (!offeredKeys.includes(offerKey) && preservedStreak > (best?.preservedStreak ?? 0)) {
      best = { alarmId: alarm.id, label: alarm.label, preservedStreak, offerKey };
    }
  }

  return best;
}

export function normalizeOfferedKeys(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((key): key is string => typeof key === 'string').slice(0, MAX_REMEMBERED_OFFERS)
    : [];
}

export function addOfferedKey(offeredKeys: readonly string[], offerKey: string) {
  return [offerKey, ...offeredKeys.filter((key) => key !== offerKey)].slice(0, MAX_REMEMBERED_OFFERS);
}
