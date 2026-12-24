import type { AlarmEventSharePayload } from '../../types/alarm';
import { normalizeSharedCompletionDetails } from '../checkpoint-completion';
import { readLateLog } from '../late-log-plan';

/**
 * What a circle event says about the run. Only the phone knows streaks and
 * weekly totals, so misses recorded by the server arrive without them.
 * No React Native imports so Deno can test it.
 */
export type SocialFeedSharePayload = Partial<AlarmEventSharePayload> & {
  /** Set on a miss the person did after all, once the window had closed. */
  doneLateAt?: string;
};

function getBoundedNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : undefined;
}

export function parseFeedSharePayload(value: unknown): SocialFeedSharePayload {
  const metadata =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

  return {
    currentStreak: getBoundedNumber(metadata.currentStreak),
    longestStreak: getBoundedNumber(metadata.longestStreak),
    gracePeriodSeconds: getBoundedNumber(metadata.gracePeriodSeconds),
    timeToScanSeconds: getBoundedNumber(metadata.timeToScanSeconds),
    ...normalizeSharedCompletionDetails(metadata),
    weeklyCompletionRate: getBoundedNumber(metadata.weeklyCompletionRate),
    weeklySuccesses: getBoundedNumber(metadata.weeklySuccesses),
    weeklyFailures: getBoundedNumber(metadata.weeklyFailures),
    doneLateAt: readLateLog(metadata).doneLateAt,
  };
}
