import type { Alarm, RepeatWeekday } from '../types/alarm';
import {
  advanceRecurringOccurrence,
  createNextOccurrenceDate,
  getRepeatRule,
  getRepeatRuleDays,
  getZonedParts,
} from './alarm-schedule';
import { CHECKPOINT_ALARM_SOUND, LAST_RING_LEAD_SECONDS, RING_DISTANCE_MINUTES, getRepeatRingOffsets } from './attention-plan';
import { getHeldDays, getHeldRuns } from './held-reminders';

/**
 * Which real alarms a checkpoint needs. Its first rings open a run. Its repeats
 * ring again inside a window. Those here are set in advance, and never closer to
 * another ring than two rings may be. After a Stop, the native side adds one that
 * looks like any other repeat of the run. No React Native imports so Deno can test it.
 */

/** Runs that ring again. Set anew each time the app opens. */
const REPEATED_RUN_COUNT = 3;
/** iOS has a limit it doesn't publish. Repeats stop here, first rings don't. */
export const MAX_RINGS = 48;
const WEEKLY_SLOT = 'weekly';
/** Raise it to replace every ring already set. */
const RING_VERSION = 2;

const RING_DISTANCE_MS = RING_DISTANCE_MINUTES * 60 * 1000;
/** A ring set after a Stop may come this close before another checkpoint's. Same as FollowUpTime.swift. */
export const FOLLOW_UP_LEAD_MS = 5 * 60 * 1000;
/** When a missed run is tried again now, its first ring leaves time to do it right away. */
const RETRY_RING_SECONDS = 120;
/** Far enough to meet every weekday once. */
const CROWDED_DAYS_MS = 8 * 24 * 60 * 60 * 1000;
/** Saved with a ring that made way for another checkpoint's. `describeRefusal` puts it into words. */
export const CROWDED_REASON = 'Another alarm rings less than 16 minutes away.';

export type RingTime =
  | { firesAtMs: number }
  | { weekly: { hour: number; minute: number; days: RepeatWeekday[] } };

export type PlannedRing = {
  slot: string;
  signature: string;
  time: RingTime;
  isFirst: boolean;
  /** Without it the next run could be silent, so the whole checkpoint becomes a reminder. */
  isEssential: boolean;
  /** When it rings next. */
  dueAtMs: number;
};

/** An alarm iOS holds. One without an owner is a ring test. */
export type HeldRing = {
  id: string;
  isRinging: boolean;
  firesAtMs?: number;
  weekly?: { hour: number; minute: number; days: readonly number[] };
  ownerId?: string;
  slot?: string;
  signature?: string;
};

export type RingPlan = {
  /** The next run's first. */
  firstRings: PlannedRing[];
  /** Most important first. */
  repeats: PlannedRing[];
  weekly?: { hour: number; minute: number; days: RepeatWeekday[] };
  datedMs: number[];
};

type Schedule = Pick<
  Alarm,
  'hour' | 'minute' | 'label' | 'repeatSchedule' | 'repeatDays' | 'timezone' | 'scheduleRevision' | 'gracePeriodSeconds'
>;

/** `2026-12-26T06:00:00.000Z+120`: the run, then how many seconds into it this rings. */
export function getRingSlot(runMs: number, offsetSeconds: number) {
  return `${new Date(runMs).toISOString()}+${offsetSeconds}`;
}

/** Null for a weekly ring, which belongs to many runs. */
export function parseRingSlot(slot: string | undefined) {
  const match = /^(.+)\+(\d+)$/.exec(slot ?? '');
  const runMs = match ? new Date(match[1]).getTime() : NaN;
  return match && !Number.isNaN(runMs) ? { runMs, offsetSeconds: Number(match[2]) } : null;
}

/** Only one set by a retry or after a Stop has an offset that isn't planned in advance. */
function isFollowUp({ runMs, offsetSeconds }: { runMs: number; offsetSeconds: number }, now: number) {
  return runMs <= now && offsetSeconds % (RING_DISTANCE_MINUTES * 60) !== 0;
}

export function isRingOfRun(ring: Pick<HeldRing, 'slot'>, runMs: number) {
  return parseRingSlot(ring.slot)?.runMs === runMs;
}

/** A Stop can replace the planned rings mid-pass. Its follow-up carries the weekly
 * signature and a new offset, so only the run tells us to leave it alone. */
export function getRingsInProgress(own: readonly HeldRing[], runMs: number, now: number) {
  if (runMs > now) {
    return [];
  }
  return own.filter((ring) => isRingOfRun(ring, runMs) || (ring.slot === WEEKLY_SLOT && ring.isRinging));
}

/** The first registration carries any fallback dates. Keep the plan's order so a
 * repeat that can be evicted never takes that role while an opening ring exists. */
export function getRegisteredRings(
  own: readonly HeldRing[],
  plannedIds: readonly string[],
  inProgress: readonly HeldRing[]
) {
  const byId = new Map(own.map((ring) => [ring.id, ring]));
  const ids = new Set([...plannedIds, ...inProgress.map((ring) => ring.id)]);
  return [...ids].flatMap((id) => byId.get(id) ?? []);
}

function getRetryRingOffsets(gracePeriodSeconds: number) {
  const last = gracePeriodSeconds - LAST_RING_LEAD_SECONDS;
  const first = Math.min(RETRY_RING_SECONDS, last);
  return [0, ...getRepeatRingOffsets(gracePeriodSeconds)]
    .map((offset) => first + offset)
    .filter((offset) => offset > 0 && offset <= last);
}

/**
 * `scheduledFor` is the next run that counts, or the one open now when it is tried again.
 * `crowdedDays` get dated first rings, so that single runs can be left out.
 */
export function planRings(
  alarm: Schedule,
  scheduledFor: Date,
  now: Date,
  crowdedDays: readonly RepeatWeekday[] = [],
  soundFileName: string = CHECKPOINT_ALARM_SOUND
): RingPlan {
  const { hour, minute, timezone } = alarm;
  const rule = getRepeatRule(alarm);
  // The revision changes with every edit, so an edit never shares a ring with the version before it.
  const signature = `v${RING_VERSION}|${soundFileName}|r${alarm.scheduleRevision}|${alarm.gracePeriodSeconds}|${alarm.label}`;
  const heldInput = { scheduledFor, hour, minute, repeat: rule, timezone, now };
  const heldDays = [...new Set([...getHeldDays(heldInput), ...crowdedDays])];
  const weeklyDays = (getRepeatRuleDays(rule) ?? []).filter((day) => !heldDays.includes(day));
  const getNextWeekly = (after: Date) =>
    createNextOccurrenceDate(hour, minute, { days: weeklyDays }, after, timezone).getTime();
  const isWeekly =
    weeklyDays.length > 0 && getNextWeekly(new Date(scheduledFor.getTime() - 1)) === scheduledFor.getTime();
  const datedMs = [
    ...new Set([
      ...(isWeekly ? [] : [scheduledFor.getTime()]),
      ...getHeldRuns(heldInput, heldDays).map((run) => run.getTime()),
    ]),
  ]
    .filter((runMs) => runMs > now.getTime())
    .sort((left, right) => left - right);
  const weekly = weeklyDays.length > 0 ? { hour, minute, days: weeklyDays } : undefined;
  const firstRings: PlannedRing[] = datedMs.map((runMs) => ({
    slot: getRingSlot(runMs, 0),
    signature,
    time: { firesAtMs: runMs },
    isFirst: true,
    isEssential: runMs === scheduledFor.getTime(),
    dueAtMs: runMs,
  }));

  if (weekly) {
    firstRings.unshift({
      slot: WEEKLY_SLOT,
      signature: `${signature}|${hour}:${minute}|${weeklyDays.join(',')}`,
      time: { weekly },
      isFirst: true,
      isEssential: true,
      dueAtMs: getNextWeekly(now),
    });
  }

  const runs = [scheduledFor];
  while (rule !== 'once' && runs.length < REPEATED_RUN_COUNT) {
    runs.push(advanceRecurringOccurrence(runs[runs.length - 1], hour, minute, rule, timezone));
  }

  const repeats = runs.flatMap((run) => {
    const getOffsets = run.getTime() <= now.getTime() ? getRetryRingOffsets : getRepeatRingOffsets;
    return getOffsets(alarm.gracePeriodSeconds).map((offset) => createRepeat(signature, run.getTime(), offset));
  });

  return { firstRings, repeats: repeats.filter((ring) => ring.dueAtMs > now.getTime()), weekly, datedMs };
}

function createRepeat(signature: string, runMs: number, offsetSeconds: number): PlannedRing {
  const firesAtMs = runMs + offsetSeconds * 1000;
  return {
    slot: getRingSlot(runMs, offsetSeconds),
    signature,
    time: { firesAtMs },
    isFirst: false,
    isEssential: false,
    dueAtMs: firesAtMs,
  };
}

type WhenDue = Pick<HeldRing, 'firesAtMs' | 'weekly'>;

function getWeekday(moment: number, timezone: string) {
  const { year, month, day } = getZonedParts(new Date(moment), timezone);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() as RepeatWeekday;
}

/** Finds when a ring comes due closer to a moment than two rings may be. Weekly ones follow the phone's clock. */
function createDueFinder(timezone: string) {
  const clockMinutes = new Map<number, number>();
  const getClockMinutes = (moment: number) => {
    const known = clockMinutes.get(moment);
    if (known !== undefined) {
      return known;
    }

    const { hour, minute } = getZonedParts(new Date(moment), timezone);
    clockMinutes.set(moment, hour * 60 + minute);
    return hour * 60 + minute;
  };

  return ({ firesAtMs, weekly }: WhenDue, moment: number): number | null => {
    if (firesAtMs !== undefined) {
      return Math.abs(firesAtMs - moment) < RING_DISTANCE_MS ? firesAtMs : null;
    }

    if (!weekly || weekly.days.length === 0) {
      return null;
    }

    // Finding the exact date is slow, and most are hours away. A clock change moves them by an hour at most.
    const gap = Math.abs(getClockMinutes(moment) - weekly.hour * 60 - weekly.minute);
    if (Math.min(gap, 24 * 60 - gap) > RING_DISTANCE_MINUTES + 60) {
      return null;
    }

    const due = createNextOccurrenceDate(
      weekly.hour,
      weekly.minute,
      { days: weekly.days as RepeatWeekday[] },
      new Date(moment - RING_DISTANCE_MS),
      timezone
    ).getTime();
    return due < moment + RING_DISTANCE_MS ? due : null;
  };
}

/** Whether a checkpoint that has not been set again yet will no longer ring at this time. */
export function isOutdated(
  ring: HeldRing,
  alarm: Pick<Alarm, 'hour' | 'minute' | 'repeatSchedule' | 'repeatDays' | 'timezone' | 'scheduledFor'>
) {
  const rule = getRepeatRule(alarm);
  const days: readonly number[] = getRepeatRuleDays(rule) ?? [];

  if (ring.weekly) {
    const { hour, minute } = ring.weekly;
    return hour !== alarm.hour || minute !== alarm.minute || !ring.weekly.days.every((day) => days.includes(day));
  }

  const runMs = parseRingSlot(ring.slot)?.runMs;
  const nextRunMs = alarm.scheduledFor ? new Date(alarm.scheduledFor).getTime() : NaN;

  if (runMs === undefined || Number.isNaN(nextRunMs) || runMs === nextRunMs) {
    return false;
  }

  return (
    runMs < nextRunMs ||
    days.length === 0 ||
    createNextOccurrenceDate(alarm.hour, alarm.minute, rule, new Date(runMs - 1), alarm.timezone).getTime() !== runMs
  );
}

export type SpacedPlan = {
  /** Without the rings that would come too close to another one. */
  plan: RingPlan;
  /** Runs that start too close to another checkpoint's. They need a reminder instead. */
  crowdedRuns: Date[];
  isNextRunCrowded: boolean;
  /** Repeats of other checkpoints that would silence a first ring of this one. */
  inTheWay: HeldRing[];
};

/**
 * iOS sounds one alarm at a time, and a second one silences both. So first rings that are already
 * set stay, first rings go before repeats, and a repeat only comes where there is room.
 */
export function planSpacedRings({
  alarm,
  scheduledFor,
  now: nowDate,
  held,
  timezone,
  soundFileName,
  isOutdated: isOutdatedRing = () => false,
}: {
  alarm: Schedule & Pick<Alarm, 'id'>;
  scheduledFor: Date;
  now: Date;
  held: readonly HeldRing[];
  /** The phone's. */
  timezone: string;
  /** Crisp Beacon when left out. */
  soundFileName?: string;
  /** Rings of others that are about to be replaced. */
  isOutdated?: (ring: HeldRing) => boolean;
}): SpacedPlan {
  const now = nowDate.getTime();
  const findDue = createDueFinder(timezone);
  const isFirstRing = (ring: HeldRing) => (parseRingSlot(ring.slot)?.offsetSeconds ?? 0) === 0;
  const others = held.filter((ring) => ring.ownerId !== undefined && ring.ownerId !== alarm.id);
  const firstRingsOfOthers = others.filter(isFirstRing);
  const ownFirstRings = held.filter((ring) => ring.ownerId === alarm.id && isFirstRing(ring));

  // Both can be set after a clock or timezone change. Then the ids decide, so that only one gives way.
  const givesWayTo = (other: HeldRing, runMs: number) => {
    const due = findDue(other, runMs);
    return (
      due !== null &&
      due > now &&
      !(alarm.id < (other.ownerId ?? '') && ownFirstRings.some((ring) => findDue(ring, runMs) === runMs)) &&
      !isOutdatedRing(other)
    );
  };
  const isCrowded = (runMs: number) => firstRingsOfOthers.some((other) => givesWayTo(other, runMs));

  const getCrowdedDays = (weekly: NonNullable<RingPlan['weekly']>) => {
    const runs: number[] = [];
    let next = createNextOccurrenceDate(weekly.hour, weekly.minute, weekly, nowDate, timezone);
    while (next.getTime() < now + CROWDED_DAYS_MS) {
      runs.push(next.getTime());
      next = createNextOccurrenceDate(weekly.hour, weekly.minute, weekly, next, timezone);
    }

    // One with a date can be further away than that.
    for (const { firesAtMs } of firstRingsOfOthers) {
      const run = firesAtMs === undefined ? null : findDue({ weekly }, firesAtMs);
      if (run !== null && run > now) {
        runs.push(run);
      }
    }

    return [...new Set(runs.filter(isCrowded).map((runMs) => getWeekday(runMs, timezone)))];
  };

  const evenPlan = planRings(alarm, scheduledFor, nowDate, [], soundFileName);
  const crowdedDays = evenPlan.weekly && firstRingsOfOthers.length > 0 ? getCrowdedDays(evenPlan.weekly) : [];
  const plan = crowdedDays.length > 0 ? planRings(alarm, scheduledFor, nowDate, crowdedDays, soundFileName) : evenPlan;
  const crowdedMs = plan.datedMs.filter(isCrowded);
  const firstRings = plan.firstRings.filter((ring) => !('firesAtMs' in ring.time && crowdedMs.includes(ring.dueAtMs)));
  const repeats: PlannedRing[] = [];

  /** The ring that a repeat at this moment would come too close to. */
  const findNeighbour = (moment: number): number | null => {
    for (const ring of [...firstRings, ...repeats]) {
      const due = findDue(ring.time, moment);
      if (due !== null && due > now) {
        return due;
      }
    }

    for (const ring of others) {
      const due = ring.isRinging && Math.abs(now - moment) < RING_DISTANCE_MS ? now : findDue(ring, moment);
      if (due !== null && due >= now && !isOutdatedRing(ring)) {
        return due;
      }
    }

    return null;
  };

  for (const repeat of plan.repeats) {
    const { runMs, offsetSeconds } = parseRingSlot(repeat.slot)!;
    const isRetry = runMs <= now;
    let offset = offsetSeconds;
    let neighbour = findNeighbour(runMs + offset * 1000);

    // Nothing opened this run, so its rings move instead of being left out.
    while (isRetry && neighbour !== null) {
      offset = Math.ceil((neighbour + RING_DISTANCE_MS - runMs) / 1000);
      neighbour = findNeighbour(runMs + offset * 1000);
    }

    if (
      neighbour === null &&
      offset <= alarm.gracePeriodSeconds - LAST_RING_LEAD_SECONDS &&
      !crowdedMs.includes(runMs)
    ) {
      repeats.push(offset === offsetSeconds ? repeat : createRepeat(repeat.signature, runMs, offset));
    }
  }

  const inTheWay = others.filter((ring) => {
    const slot = parseRingSlot(ring.slot);
    const { firesAtMs } = ring;

    if (!slot || slot.offsetSeconds === 0 || firesAtMs === undefined || firesAtMs <= now || ring.isRinging) {
      return false;
    }

    const lead = isFollowUp(slot, now) ? FOLLOW_UP_LEAD_MS : RING_DISTANCE_MS;
    return firstRings.some(({ time }) => {
      const due = findDue(time, firesAtMs);
      return due !== null && due > now && due - firesAtMs < lead;
    });
  });

  return {
    plan: { ...plan, firstRings, repeats, datedMs: plan.datedMs.filter((runMs) => !crowdedMs.includes(runMs)) },
    crowdedRuns: crowdedMs.map((runMs) => new Date(runMs)),
    isNextRunCrowded: crowdedMs.includes(scheduledFor.getTime()),
    inTheWay,
  };
}

/** What is already set as planned, and what of this checkpoint is not in the plan. */
export function matchRings(ownerId: string, desired: readonly PlannedRing[], held: readonly HeldRing[]) {
  const kept = new Map<PlannedRing, HeldRing>();
  const obsolete: HeldRing[] = [];

  for (const ring of held.filter((candidate) => candidate.ownerId === ownerId)) {
    const match = desired.find(
      (planned) => planned.slot === ring.slot && planned.signature === ring.signature && !kept.has(planned)
    );

    if (match) {
      kept.set(match, ring);
    } else {
      obsolete.push(ring);
    }
  }

  return { kept, obsolete };
}

type RankedRepeat<T> = { ring: T; rank: [number, number, number, string] };

/**
 * The nearest run of every checkpoint comes before the second run of any. Within that, earlier
 * rings come first. The rest only keeps the order the same each time.
 */
function rankRepeats<T extends { slot?: string }>(ownerId: string, rings: readonly T[]): RankedRepeat<T>[] {
  const parsed = rings.flatMap((ring) => {
    const slot = parseRingSlot(ring.slot);
    return slot ? [{ ring, ...slot }] : [];
  });
  const runs = [...new Set(parsed.filter((ring) => ring.offsetSeconds > 0).map((ring) => ring.runMs))].sort(
    (left, right) => left - right
  );

  return parsed
    .filter(({ offsetSeconds }) => offsetSeconds > 0)
    .map(({ ring, runMs, offsetSeconds }) => ({
      ring,
      rank: [runs.indexOf(runMs), offsetSeconds, runMs, ownerId],
    }));
}

function compareRanks(left: RankedRepeat<unknown>, right: RankedRepeat<unknown>) {
  for (let index = 0; index < left.rank.length; index += 1) {
    if (left.rank[index] !== right.rank[index]) {
      return left.rank[index] < right.rank[index] ? -1 : 1;
    }
  }

  return 0;
}

/** Repeats of other checkpoints that may go. Those of a run that has started stay. */
function rankRepeatsOfOthers(ownerId: string, held: readonly HeldRing[], now: number) {
  const otherIds = [...new Set(held.map((ring) => ring.ownerId))].filter(
    (otherId): otherId is string => otherId !== undefined && otherId !== ownerId
  );

  return otherIds
    .flatMap((otherId) => rankRepeats(otherId, held.filter((ring) => ring.ownerId === otherId)))
    .filter(({ rank }) => rank[2] > now);
}

/** Which repeats fit, and which of other checkpoints make way for more important ones. */
export function chooseRepeats({
  ownerId,
  plan,
  held,
  limit,
  now,
}: {
  ownerId: string;
  plan: RingPlan;
  held: readonly HeldRing[];
  limit: number;
  now: number;
}) {
  const others = rankRepeatsOfOthers(ownerId, held, now);
  const fixedCount =
    held.filter((ring) => ring.ownerId !== ownerId).length - others.length + plan.firstRings.length;
  const ranked = [...rankRepeats(ownerId, plan.repeats), ...others].sort(compareRanks);
  const chosen = new Set<unknown>(ranked.slice(0, Math.max(0, limit - fixedCount)).map(({ ring }) => ring));

  return {
    repeats: plan.repeats.filter((ring) => chosen.has(ring)),
    evicted: others.filter(({ ring }) => !chosen.has(ring)).map(({ ring }) => ring),
  };
}

/**
 * What to remove when iOS has no room for `wanted`: something about to be replaced anyway, else
 * the least important repeat. A first ring is given up only for its own replacement.
 */
export function getRingToGiveUp({
  ownerId,
  desired,
  wanted,
  held,
  now,
}: {
  ownerId: string;
  desired: readonly PlannedRing[];
  wanted: PlannedRing;
  held: readonly HeldRing[];
  now: number;
}): HeldRing | undefined {
  const { kept, obsolete } = matchRings(ownerId, desired, held);
  const isFirst = (ring: HeldRing) => (parseRingSlot(ring.slot)?.offsetSeconds ?? 0) === 0;
  const obsoleteRepeat = obsolete.find((ring) => !isFirst(ring));

  if (obsoleteRepeat) {
    return obsoleteRepeat;
  }

  const own = rankRepeats(ownerId, desired);
  const ownHeld = own.flatMap(({ ring, rank }) => {
    const heldRing = kept.get(ring);
    return heldRing ? [{ ring: heldRing, rank }] : [];
  });
  const least = [...ownHeld, ...rankRepeatsOfOthers(ownerId, held, now)].sort(compareRanks).pop();
  const wantedRepeat = own.find(({ ring }) => ring === wanted);

  if (least && (!wantedRepeat || compareRanks(wantedRepeat, least) < 0)) {
    return least.ring;
  }

  return wanted.isFirst ? obsolete[0] : undefined;
}

/** Half a day is longer than any window and shorter than the time between two runs. */
const STARTED_RUN_MS = 12 * 60 * 60 * 1000;

/** The runs of these rings that have started. A weekly ring opened its latest one. */
export function getStartedRuns(rings: readonly HeldRing[], now: number, timezone: string): number[] {
  const starts = rings.map(({ slot, weekly }) =>
    weekly
      ? createNextOccurrenceDate(
          weekly.hour,
          weekly.minute,
          { days: weekly.days as RepeatWeekday[] },
          new Date(now - STARTED_RUN_MS),
          timezone
        ).getTime()
      : (parseRingSlot(slot)?.runMs ?? NaN)
  );
  return [...new Set(starts.filter((runMs) => runMs <= now))];
}

type Run = Pick<Alarm, 'id' | 'scheduledFor' | 'gracePeriodSeconds'>;

/** When a run rings next, going by what iOS holds. */
export function getNextRingAt(alarm: Run, held: readonly HeldRing[], now: number): number | null {
  const runMs = alarm.scheduledFor ? new Date(alarm.scheduledFor).getTime() : NaN;
  const own = held.filter((ring) => ring.ownerId === alarm.id);

  if (Number.isNaN(runMs)) {
    return null;
  }

  // Before the run, its first ring can be a weekly one, which iOS lists without a date.
  if (now < runMs && own.some((ring) => ring.slot === WEEKLY_SLOT || ring.slot === getRingSlot(runMs, 0))) {
    return runMs;
  }

  const upcoming = own
    .filter((ring) => isRingOfRun(ring, runMs))
    .map((ring) => ring.firesAtMs ?? 0)
    .filter((firesAtMs) => firesAtMs > now);

  return upcoming.length > 0 ? Math.min(...upcoming) : null;
}

type Checkpoint = Pick<Alarm, 'id' | 'isActive' | 'scheduledFor' | 'gracePeriodSeconds'>;

function getRunStart(alarm: Checkpoint) {
  return alarm.isActive && alarm.scheduledFor ? new Date(alarm.scheduledFor).getTime() : NaN;
}

/** The next time one of these alarm checkpoints rings, going by its schedule and by what iOS holds. */
export function getNextRingMoment(
  alarms: readonly Checkpoint[],
  held: readonly HeldRing[],
  after: number
): number | null {
  const heldMoments = held
    .filter((ring) => alarms.some((alarm) => alarm.isActive && alarm.id === ring.ownerId))
    .map((ring) => ring.firesAtMs ?? NaN);
  const moments = [...alarms.map(getRunStart), ...heldMoments].filter((moment) => moment > after);
  return moments.length > 0 ? Math.min(...moments) : null;
}

/**
 * The checkpoint that rings now, or started since the last look, and still waits for its check-in.
 * Later rings move after each Stop, so only iOS knows about those.
 */
export function findOpenedRing<T extends Checkpoint>(
  alarms: readonly T[],
  held: readonly HeldRing[],
  lastLookAt: number,
  now: number
): T | null {
  return (
    alarms.find((alarm) => {
      const runMs = getRunStart(alarm);
      return (
        runMs <= now &&
        now <= runMs + alarm.gracePeriodSeconds * 1000 &&
        (runMs > lastLookAt || held.some((ring) => ring.ownerId === alarm.id && ring.isRinging))
      );
    }) ?? null
  );
}
