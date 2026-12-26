import type { AlarmStore, FailureHistoryEntry } from '../types/alarm';

/**
 * Grace Passes are retired: this version neither earns, offers nor spends them. Older versions on the
 * same account still do, so a pass used on another phone keeps forgiving its miss here, and a pass
 * banked here is kept and still reaches the account for them.
 *
 * The account holds a list of passes earned and used; a phone banks a pass when the newest one earned
 * is later than the newest one used. No React Native imports so Deno can test it.
 */

const MAX_BANKED_GRACE_PASSES = 1;

export type GracePassEvent =
  | { kind: 'earned'; occurredAt: string }
  | { kind: 'used'; occurredAt: string; alarmId: string; missedAt: string };

export function normalizeGracePassCount(value: unknown) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return 0;
  }

  return Math.max(0, Math.min(MAX_BANKED_GRACE_PASSES, Math.trunc(value)));
}

type GracePassBank = Pick<AlarmStore, 'gracePasses' | 'gracePassEarnedAt'>;

function toTime(value: string | undefined) {
  const time = value ? new Date(value).getTime() : Number.NaN;
  return Number.isNaN(time) ? null : time;
}

function getLatest(times: (string | undefined)[]) {
  return times.reduce<string | undefined>(
    (latest, value) => ((toTime(value) ?? -1) > (toTime(latest) ?? -1) ? value : latest),
    undefined
  );
}

function getMissKey(alarmId: string, missedAt: string) {
  return `${alarmId}|${toTime(missedAt)}`;
}

function getMissedAt(entry: FailureHistoryEntry) {
  return entry.scheduledFor ?? entry.failedAt;
}

/** Forgive the misses a pass was used on, on any phone, so they don't break the streak here. */
export function applyUsedGracePasses(
  failureHistory: FailureHistoryEntry[],
  events: readonly GracePassEvent[]
): FailureHistoryEntry[] {
  const usedAtByMiss = new Map(
    events.flatMap((event) =>
      event.kind === 'used' ? [[getMissKey(event.alarmId, event.missedAt), event.occurredAt] as const] : []
    )
  );

  return failureHistory.map((entry) => {
    const usedAt = usedAtByMiss.get(getMissKey(entry.alarmId, getMissedAt(entry)));
    return usedAt && !entry.gracedAt ? { ...entry, gracedAt: usedAt } : entry;
  });
}

/**
 * The bank after combining this phone, guest data and the account. A pass counts only if it was
 * earned after the last one was used, so a phone that was offline can't bring back a used pass.
 */
export function mergeGracePassBanks(
  banks: readonly GracePassBank[],
  failureHistory: readonly FailureHistoryEntry[],
  events: readonly GracePassEvent[]
): GracePassBank {
  const banked = banks.filter((bank) => normalizeGracePassCount(bank.gracePasses) > 0);
  const earnedAt = getLatest([
    ...banked.map((bank) => bank.gracePassEarnedAt),
    ...events.map((event) => (event.kind === 'earned' ? event.occurredAt : undefined)),
  ]);
  const usedAt = getLatest([
    ...failureHistory.map((entry) => entry.gracedAt),
    ...events.map((event) => (event.kind === 'used' ? event.occurredAt : undefined)),
  ]);

  if (earnedAt) {
    return (toTime(earnedAt) ?? 0) > (toTime(usedAt) ?? 0)
      ? { gracePasses: MAX_BANKED_GRACE_PASSES, gracePassEarnedAt: earnedAt }
      : { gracePasses: 0, gracePassEarnedAt: undefined };
  }

  // Passes banked by older versions have no date. Keep one unless the account knows better.
  return {
    gracePasses: banked.length > 0 && events.length === 0 ? MAX_BANKED_GRACE_PASSES : 0,
    gracePassEarnedAt: undefined,
  };
}

/** What the account is missing: the banked pass and any pass used on this phone. */
export function getUnsyncedGracePassEvents(
  store: GracePassBank & Pick<AlarmStore, 'failureHistory'>,
  events: readonly GracePassEvent[]
): GracePassEvent[] {
  const known = new Set(events.map((event) => `${event.kind}|${toTime(event.occurredAt)}`));
  const local: GracePassEvent[] = store.failureHistory.flatMap((entry) =>
    entry.gracedAt
      ? [{ kind: 'used' as const, occurredAt: entry.gracedAt, alarmId: entry.alarmId, missedAt: getMissedAt(entry) }]
      : []
  );

  if (normalizeGracePassCount(store.gracePasses) > 0 && store.gracePassEarnedAt) {
    local.push({ kind: 'earned', occurredAt: store.gracePassEarnedAt });
  }

  return local.filter((event) => !known.has(`${event.kind}|${toTime(event.occurredAt)}`));
}
