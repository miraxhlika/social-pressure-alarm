import type { RepeatWeekday } from '../types/alarm';
import { createNextOccurrenceDate } from './alarm-schedule';
import type { RingEvent } from './ring-test-plan';

/**
 * Compares the alarms that came due with what the native ring log saw. A tap on
 * an alert confirms that iOS presented it, not that it sounded. No tap proves nothing either way, so such
 * a ring is `unconfirmed`, never `missing`. No React Native imports so Deno can
 * test it.
 */

/** The first rings iOS holds for one checkpoint. Repeats within a run are not listed. */
export type RingExpectation = {
  alarmId: string;
  label: string;
  gracePeriodSeconds: number;
  timezone: string;
  weekly?: { hour: number; minute: number; days: RepeatWeekday[] };
  /** First rings with one date. */
  datedMs: number[];
};

/** Rings due after `sinceMs` have not been looked at yet. */
type RingPlan = RingExpectation & { sinceMs: number };

export type RefusedRing = { alarmId: string; label: string; dueAtMs: number; reason: string };
type SavedRefusal = RefusedRing & { savedAtMs: number };

/** `waiting` is due, and its window is still open. */
type RingOutcome = 'waiting' | 'confirmed' | 'unconfirmed' | 'refused';

export type Ring = {
  alarmId: string;
  label: string;
  dueAtMs: number;
  /** The end of the check-in window. */
  endsAtMs: number;
  outcome: RingOutcome;
  /** When confirmed: from the due time to the tap, not to the first sound. */
  secondsAfterDue?: number;
  /** When refused: what iOS said. */
  reason?: string;
};

export type RingRecord = {
  plans: RingPlan[];
  /** Not due yet. */
  refusals: SavedRefusal[];
  /** Oldest first. */
  rings: Ring[];
};

export type RingContext = {
  events: readonly RingEvent[];
  now: number;
  /** The phone's, because weekly alarms follow its clock. */
  timezone: string;
};

export const EMPTY_RING_RECORD: RingRecord = { plans: [], refusals: [], rings: [] };
export const MAX_RINGS = 180;
export const RING_SUMMARY_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
const RING_MAX_AGE_MS = 90 * DAY_MS;
/** With the app closed nothing ends a ring at the end of the window, so a tap can come after it. */
const LATE_TAP_MS = 60 * 60 * 1000;
/** After a refusal the plan is saved, or the other rings are removed, moments later. The refusal stays. */
const SAME_PASS_MS = 30 * 1000;
/** From here a tap no longer says much about when the ring began. */
const LATE_SECONDS = 5 * 60;

const isSameRing = (left: { alarmId: string; dueAtMs: number }, right: { alarmId: string; dueAtMs: number }) =>
  left.alarmId === right.alarmId && left.dueAtMs === right.dueAtMs;

function isProof({ kind }: RingEvent) {
  return kind === 'stopped' || kind === 'opened' || kind === 'silenced';
}

/** The first tap on this ring. A tap belongs to the last ring that was due before it. */
function findProof(
  ring: { alarmId: string; dueAtMs: number; endsAtMs: number },
  otherDues: readonly number[],
  events: readonly RingEvent[]
) {
  const untilMs = Math.min(ring.endsAtMs + LATE_TAP_MS, ...otherDues.filter((dueAtMs) => dueAtMs > ring.dueAtMs));
  const taps = events.filter(
    (event) =>
      isProof(event) && event.ownerId === ring.alarmId && event.atMs >= ring.dueAtMs && event.atMs < untilMs
  );
  return taps.length > 0 ? Math.min(...taps.map((event) => event.atMs)) : null;
}

function listWeeklyDues(weekly: NonNullable<RingExpectation['weekly']>, timezone: string, sinceMs: number, now: number) {
  const dues: number[] = [];

  // No days would count as every day.
  if (weekly.days.length === 0) {
    return dues;
  }

  let after = Math.max(sinceMs, now - RING_MAX_AGE_MS);

  while (after < now) {
    after = createNextOccurrenceDate(weekly.hour, weekly.minute, { days: weekly.days }, new Date(after), timezone).getTime();

    if (after <= now) {
      dues.push(after);
    }
  }

  return dues;
}

/** The rings of one plan that came due since it was last looked at. */
function listDueRings(plan: RingPlan, { events, now, timezone }: RingContext): Ring[] {
  const toRing = (dueAtMs: number): Ring => ({
    alarmId: plan.alarmId,
    label: plan.label,
    dueAtMs,
    endsAtMs: dueAtMs + plan.gracePeriodSeconds * 1000,
    outcome: 'waiting',
  });
  const dated = plan.datedMs.filter((dueAtMs) => dueAtMs > plan.sinceMs && dueAtMs <= now);
  let weekly: number[] = [];

  if (plan.weekly) {
    weekly = listWeeklyDues(plan.weekly, plan.timezone, plan.sinceMs, now);

    // The phone's clock moved, and nobody knows when. A ring that a tap proves
    // is sure at either clock. The others may never have been due.
    if (timezone !== plan.timezone) {
      const either = [...weekly, ...listWeeklyDues(plan.weekly, timezone, plan.sinceMs, now)];
      weekly = either.filter((dueAtMs) => findProof(toRing(dueAtMs), [...either, ...dated], events) !== null);
    }
  }

  return [...new Set([...weekly, ...dated])].map(toRing);
}

/** Looks at everything that came due up to now. Settling again changes nothing. */
export function settleRings(record: RingRecord, context: RingContext): RingRecord {
  const { events, now } = context;
  const refused = record.refusals.filter((refusal) => refusal.dueAtMs <= now);
  const rings = [...record.rings];

  for (const ring of [
    ...refused.map(
      ({ alarmId, label, dueAtMs, reason }): Ring => ({
        alarmId,
        label,
        dueAtMs,
        endsAtMs: dueAtMs,
        outcome: 'refused',
        reason,
      })
    ),
    ...record.plans.flatMap((plan) => listDueRings(plan, context)),
  ]) {
    if (!rings.some((known) => isSameRing(known, ring))) {
      rings.push(ring);
    }
  }

  return {
    plans: record.plans.map((plan) => ({ ...plan, sinceMs: now })),
    refusals: record.refusals.filter((refusal) => refusal.dueAtMs > now),
    rings: rings
      .map((ring): Ring => {
        // What is confirmed or refused stays so, also after the native log is cleared.
        if (ring.outcome === 'confirmed' || ring.outcome === 'refused') {
          return ring;
        }

        const otherDues = rings.filter((other) => other.alarmId === ring.alarmId).map((other) => other.dueAtMs);
        const tappedAtMs = findProof(ring, otherDues, events);

        if (tappedAtMs !== null) {
          return { ...ring, outcome: 'confirmed', secondsAfterDue: Math.round((tappedAtMs - ring.dueAtMs) / 1000) };
        }

        return { ...ring, outcome: ring.outcome === 'waiting' && now < ring.endsAtMs ? 'waiting' : 'unconfirmed' };
      })
      .filter((ring) => ring.dueAtMs >= now - RING_MAX_AGE_MS)
      .sort((left, right) => left.dueAtMs - right.dueAtMs)
      .slice(-MAX_RINGS),
  };
}

function includesDue(plan: RingExpectation, dueAtMs: number) {
  return (
    plan.datedMs.includes(dueAtMs) ||
    (plan.weekly !== undefined && listWeeklyDues(plan.weekly, plan.timezone, dueAtMs - 1, dueAtMs).length > 0)
  );
}

/** Settles the old plan of this checkpoint, then expects the new one from now on. */
export function planRings(record: RingRecord, expectation: RingExpectation, context: RingContext): RingRecord {
  const settled = settleRings(record, context);

  return {
    ...settled,
    plans: [
      ...settled.plans.filter((plan) => plan.alarmId !== expectation.alarmId),
      { ...expectation, sinceMs: context.now },
    ],
    refusals: settled.refusals.filter(
      (refusal) =>
        refusal.alarmId !== expectation.alarmId ||
        (refusal.savedAtMs > context.now - SAME_PASS_MS && !includesDue(expectation, refusal.dueAtMs))
    ),
  };
}

/** Settles these checkpoints, then expects nothing more from them. */
export function stopExpecting(record: RingRecord, alarmIds: readonly string[], context: RingContext): RingRecord {
  const settled = settleRings(record, context);

  return {
    ...settled,
    plans: settled.plans.filter((plan) => !alarmIds.includes(plan.alarmId)),
    refusals: settled.refusals.filter(
      (refusal) => !alarmIds.includes(refusal.alarmId) || refusal.savedAtMs > context.now - SAME_PASS_MS
    ),
  };
}

/** Kept aside until the ring would have been due. */
export function refuseRing(record: RingRecord, refused: RefusedRing, context: RingContext): RingRecord {
  return settleRings(
    {
      ...record,
      refusals: [
        ...record.refusals.filter((refusal) => !isSameRing(refusal, refused)),
        { ...refused, savedAtMs: context.now },
      ],
    },
    context
  );
}

/** Confirmed, but only by a tap long after it was due. */
export function isLateRing(ring: Ring) {
  return ring.outcome === 'confirmed' && (ring.secondsAfterDue ?? 0) >= LATE_SECONDS;
}

export function summarizeRings(allRings: readonly Ring[], now: number) {
  const rings = allRings.filter(
    (ring) => ring.outcome !== 'waiting' && ring.dueAtMs >= now - RING_SUMMARY_DAYS * DAY_MS
  );

  return {
    /** Oldest first. */
    rings,
    rangCount: rings.filter((ring) => ring.outcome === 'confirmed').length,
    /** Late, unconfirmed and refused rings, newest first. */
    toExplain: rings.filter((ring) => ring.outcome !== 'confirmed' || isLateRing(ring)).reverse(),
    /** More rings came due in these days than are kept. */
    isCapped: rings.length > 0 && allRings.length >= MAX_RINGS && allRings[0] === rings[0],
  };
}

/** The words of the native module and of the engine. Anything else iOS says means little to most people. */
export function describeRefusal(reason: string) {
  if (/another alarm rings/i.test(reason)) {
    return 'Another alarm is less than 16 minutes away';
  }

  return /hold more alarms/i.test(reason) ? 'iOS is already holding as many alarms as it allows' : 'iOS didn’t set it';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readList<T>(value: unknown, isValid: (item: Record<string, unknown>) => boolean): T[] {
  return Array.isArray(value) ? value.filter((item): item is T => isObject(item) && isValid(item)) : [];
}

const hasName = (item: Record<string, unknown>) => typeof item.alarmId === 'string' && typeof item.label === 'string';
const OUTCOMES: readonly unknown[] = ['waiting', 'confirmed', 'unconfirmed', 'refused'] satisfies RingOutcome[];

export function normalizeRingRecord(value: unknown): RingRecord {
  const saved = isObject(value) ? value : {};

  return {
    plans: readList<RingPlan>(
      saved.plans,
      (plan) =>
        hasName(plan) &&
        typeof plan.gracePeriodSeconds === 'number' &&
        typeof plan.timezone === 'string' &&
        typeof plan.sinceMs === 'number' &&
        Array.isArray(plan.datedMs) &&
        (plan.weekly === undefined || (isObject(plan.weekly) && Array.isArray(plan.weekly.days)))
    ),
    refusals: readList<SavedRefusal>(
      saved.refusals,
      (refusal) =>
        hasName(refusal) &&
        typeof refusal.dueAtMs === 'number' &&
        typeof refusal.savedAtMs === 'number' &&
        typeof refusal.reason === 'string'
    ),
    rings: readList<Ring>(
      saved.rings,
      (ring) =>
        hasName(ring) &&
        typeof ring.dueAtMs === 'number' &&
        typeof ring.endsAtMs === 'number' &&
        OUTCOMES.includes(ring.outcome)
    ),
  };
}
