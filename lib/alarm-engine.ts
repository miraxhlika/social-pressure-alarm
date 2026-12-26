import {
  CROWDED_REASON,
  MAX_RINGS,
  chooseRepeats,
  getNextRingAt,
  getRegisteredRings,
  getRingToGiveUp,
  getRingsInProgress,
  getStartedRuns,
  isOutdated,
  isRingOfRun,
  matchRings,
  planSpacedRings,
  type HeldRing,
  type PlannedRing,
} from '@/lib/alarm-engine-plan';
import { getDeviceTimezone } from '@/lib/alarm-schedule';
import { getAlarmSoundFile, tidyAlarmSounds } from '@/lib/alarm-sound';
import { getConflictingTestId } from '@/lib/alarm-test-plan';
import { resolveAttention, type AttentionOnThisPhone } from '@/lib/attention-plan';
import {
  cancelSystemAlarm,
  endRun,
  endStartedSystemRuns,
  getSystemAlarmAccess,
  listSystemAlarms,
  reopenSystemRun,
  scheduleSystemAlarm,
  silenceAndRingAgain,
  silenceSystemAlarm,
} from '@/lib/checkpoint-alarm';
import { isFeatureOn } from '@/lib/feature-switches';
import { createTurnQueue } from '@/lib/local-changes-plan';
import { getRingRegistrationId } from '@/lib/notification-identity';
import { recordRingPlan, recordRingRefused, recordRingsRemoved } from '@/lib/ring-record';
import {
  STILL_UP_ANSWER,
  STILL_UP_DETAIL,
  STILL_UP_TITLE,
  findStillUpRings,
  getStillUpRingsInTheWay,
  getStillUpTag,
  pickUnwantedStillUpRings,
  planStillUp,
  type StillUpPlan,
} from '@/lib/still-up-plan';
import type { Alarm, AlarmNotificationRegistration } from '@/types/alarm';

/**
 * Sets and removes the real alarms of checkpoints. Only `lib/notifications.ts` calls `setRings`, so
 * alarms and reminders are always decided together.
 */

const OPEN_APP_LABEL = 'Check in';

/** One change at a time, or two loads could each set the same ring. */
const runInTurn = createTurnQueue();
/** A refusal with fewer than this is not about the limit alone, so it doesn't lower it. */
const MIN_RING_LIMIT = 16;
/** Lower once iOS has refused an alarm. */
let ringLimit = MAX_RINGS;

/** What this phone will do for a checkpoint right now. Cheap enough to call while rendering. */
export function getAttentionOnThisPhone(alarm: Pick<Alarm, 'attention' | 'isPracticeRun'>): AttentionOnThisPhone {
  return resolveAttention(alarm, getSystemAlarmAccess(), isFeatureOn('alarms'));
}

/** Whether to offer the choice at all: iOS 26 or later, and alarms are not switched off remotely. */
export function isAlarmChoiceAvailable(): boolean {
  return getSystemAlarmAccess() !== 'unsupported' && isFeatureOn('alarms');
}

/** Rings that belong to a checkpoint. Ring tests have no owner and are left alone. */
function listRings(isIncluded: (ownerId: string) => boolean): HeldRing[] {
  return listSystemAlarms().filter((ring) => ring.ownerId !== undefined && isIncluded(ring.ownerId));
}

function attempt(work: () => void) {
  try {
    work();
    return true;
  } catch {
    // Usually a ring that is already gone. The next load looks again at what iOS holds.
    return false;
  }
}

function cancelRing(id: string) {
  attempt(() => cancelSystemAlarm(id));
}

function silenceRing(ring: HeldRing) {
  if (ring.isRinging) {
    attempt(() => silenceSystemAlarm(ring.id));
  }
}

/** Keeps a Stop that is being handled right now from setting another ring in these runs. */
function endStartedRuns(ownerId: string, rings: readonly HeldRing[]) {
  for (const runMs of getStartedRuns(rings, Date.now(), getDeviceTimezone())) {
    attempt(() => endRun(ownerId, runMs));
  }
}

/** The ring record only watches. Whatever happens to it, alarms are set. */
async function keepRecord(write: () => Promise<void>) {
  try {
    await write();
  } catch {
    // The next load records again.
  }
}

/** Right away, and again once a change that was already under way has finished. */
async function changeNowAndInTurn(change: () => void, record?: () => Promise<void>) {
  attempt(change);
  await runInTurn(async () => {
    attempt(change);
    if (record) {
      await keepRecord(record);
    }
  });
}

function isLimitReached(error: unknown) {
  return (error as { code?: unknown } | null)?.code === 'ERR_ALARM_LIMIT_REACHED';
}

export type RingsSet = {
  registrations: AlarmNotificationRegistration[];
  /** Repeats of other checkpoints that made way, as registration ids. */
  evictedIds: string[];
  /** Later runs that iOS refused an alarm for, or that start too close to another alarm. They need a reminder instead. */
  runsWithoutRing: Date[];
  /** There was no room for all repeats of the next run. */
  hasFewerRepeats: boolean;
};

export type SetRingsOptions = {
  /** For trying a missed run again now. */
  isOpenRun?: boolean;
  /** Checkpoints that are set right after this one. Rings they no longer need are not in the way. */
  laterAlarms?: readonly Alarm[];
};

/**
 * Makes iOS hold exactly the rings this checkpoint needs. Null when its next run could not get
 * one, and then the caller sets a reminder and removes what is left with `removeRings`.
 */
export function setRings(alarm: Alarm, scheduledFor: Date, options: SetRingsOptions = {}): Promise<RingsSet | null> {
  // A future time can be chosen again after an early check-in. Do this once, synchronously,
  // so a later check-in wins even if iOS is still processing the schedule requests.
  if (scheduledFor.getTime() > Date.now()) {
    attempt(() => reopenSystemRun(alarm.id, scheduledFor.getTime()));
  }
  return runInTurn(async () => {
    try {
      return await setRingsInTurn(alarm, scheduledFor, options);
    } catch {
      return null;
    }
  });
}

async function setRingsInTurn(
  alarm: Alarm,
  scheduledFor: Date,
  { isOpenRun = false, laterAlarms = [] }: SetRingsOptions
): Promise<RingsSet | null> {
  const soundFileName = await getAlarmSoundFile();
  const now = new Date();
  let held = listRings(() => true);

  // The run opened while this waited its turn, so its rings are in use.
  if (!isOpenRun && scheduledFor.getTime() <= now.getTime()) {
    const own = held.filter((ring) => ring.ownerId === alarm.id);
    return own.length === 0
      ? null
      : {
          registrations: own.map((ring) => getRegistration(ring.id, ring.signature ?? '')),
          evictedIds: [],
          runsWithoutRing: [],
          hasFewerRepeats: false,
        };
  }

  const { plan, crowdedRuns, isNextRunCrowded, inTheWay } = planSpacedRings({
    alarm,
    scheduledFor,
    now,
    held,
    timezone: getDeviceTimezone(),
    soundFileName,
    isOutdated: (ring) => {
      const owner = laterAlarms.find((candidate) => candidate.id === ring.ownerId);
      return owner !== undefined && (getAttentionOnThisPhone(owner) !== 'alarm' || isOutdated(ring, owner));
    },
  });
  const recordRefusal = (dueAtMs: number, reason: string) =>
    keepRecord(() => recordRingRefused({ alarmId: alarm.id, label: alarm.label, dueAtMs, reason }));

  // Known without asking iOS, so each load only looks whether there is room again.
  if (isNextRunCrowded) {
    await recordRefusal(scheduledFor.getTime(), CROWDED_REASON);
    return null;
  }

  for (const run of crowdedRuns) {
    await recordRefusal(run.getTime(), CROWDED_REASON);
  }

  let testRings = listSystemAlarms().filter((ring) => ring.ownerId === undefined);
  // A test started before this sync must never take the place of a checkpoint's alarm.
  const testId = getConflictingTestId(testRings, [...plan.firstRings, ...plan.repeats], now.getTime());
  if (testId && attempt(() => cancelSystemAlarm(testId))) {
    testRings = testRings.filter((ring) => ring.id !== testId);
  }
  // Nor may "Are you still up?".
  const removeStillUp = (rings: readonly { id: string }[]) => {
    rings.forEach((ring) => cancelRing(ring.id));
    testRings = testRings.filter((ring) => !rings.some(({ id }) => id === ring.id));
    return rings.length > 0;
  };
  const startsMs = [scheduledFor.getTime(), ...plan.firstRings.map((ring) => ring.dueAtMs)];
  removeStillUp(getStillUpRingsInTheWay(testRings, startsMs, alarm.gracePeriodSeconds));
  const { repeats, evicted } = chooseRepeats({
    ownerId: alarm.id,
    plan,
    // A question doesn't count: it goes as soon as iOS has no room left.
    held: [...held, ...testRings.filter((ring) => findStillUpRings([ring]).length === 0)],
    limit: ringLimit,
    now: now.getTime(),
  });
  const desired = [...plan.firstRings, ...repeats];
  const { kept } = matchRings(alarm.id, desired, held);
  const idByRing = new Map([...kept].map(([planned, ring]) => [planned, ring.id]));
  const evictedIds: string[] = [];
  const runsWithoutRing = [...crowdedRuns];

  const giveUp = (ring: HeldRing) => {
    cancelRing(ring.id);
    held = held.filter((candidate) => candidate.id !== ring.id);

    if (ring.ownerId !== alarm.id) {
      evictedIds.push(getRingRegistrationId(ring.id));
    }

    for (const [planned, id] of idByRing) {
      if (id === ring.id) {
        idByRing.delete(planned);
      }
    }
  };

  const setRing = async (wanted: PlannedRing) => {
    for (;;) {
      try {
        const id = await scheduleSystemAlarm({
          title: alarm.label,
          time: wanted.time,
          soundFileName,
          openAppLabel: OPEN_APP_LABEL,
          windowSeconds: alarm.gracePeriodSeconds,
          ownerId: alarm.id,
          slot: wanted.slot,
          signature: wanted.signature,
        });
        held.push({ id, isRinging: false, ownerId: alarm.id, slot: wanted.slot, signature: wanted.signature, ...wanted.time });
        idByRing.set(wanted, id);
        return;
      } catch (error) {
        if (!isLimitReached(error)) {
          throw error;
        }

        if (removeStillUp(findStillUpRings(testRings))) {
          continue;
        }

        ringLimit = Math.min(ringLimit, Math.max(MIN_RING_LIMIT, held.length + testRings.length));
        const spare = getRingToGiveUp({ ownerId: alarm.id, desired, wanted, held, now: now.getTime() });

        if (!spare) {
          throw error;
        }

        giveUp(spare);
      }
    }
  };

  evicted.forEach(giveUp);

  // First rings come before repeats, and everything new before anything old is removed.
  for (const wanted of plan.firstRings.filter((ring) => !idByRing.has(ring))) {
    try {
      await setRing(wanted);
    } catch (error) {
      await recordRefusal(wanted.dueAtMs, error instanceof Error ? error.message : String(error));

      if (wanted.isEssential) {
        // Other checkpoints may have made way already. Their next load sets those repeats again.
        return null;
      }

      runsWithoutRing.push(new Date(wanted.dueAtMs));
    }
  }

  inTheWay.filter((ring) => held.includes(ring)).forEach(giveUp);

  for (const wanted of repeats) {
    // Once it opens, only the native Stop handler moves the rings of this run.
    if (!isOpenRun && scheduledFor.getTime() <= Date.now() && isRingOfRun(wanted, scheduledFor.getTime())) {
      continue;
    }

    // A run without its first ring gets a reminder, and never both.
    if (runsWithoutRing.some((run) => isRingOfRun(wanted, run.getTime()))) {
      idByRing.delete(wanted);
      continue;
    }

    if (idByRing.has(wanted)) {
      continue;
    }

    try {
      await setRing(wanted);
    } catch (error) {
      if (isLimitReached(error)) {
        break;
      }
    }
  }

  const plannedIds = desired.flatMap((planned) => idByRing.get(planned) ?? []);
  const own = listRings((ownerId) => ownerId === alarm.id);
  const inProgress = isOpenRun ? [] : getRingsInProgress(own, scheduledFor.getTime(), Date.now());
  const registered = getRegisteredRings(own, plannedIds, inProgress);
  const leftOver = own.filter((ring) => !registered.includes(ring));

  // The checkpoint has moved on from every run that started: after an edit, a skip or a miss.
  endStartedRuns(alarm.id, leftOver.filter((ring) => !isRingOfRun(ring, scheduledFor.getTime())));
  leftOver.forEach((ring) => cancelRing(ring.id));
  // The next run is still to come, so a weekly ring that sounds now is from a run that is over.
  registered.filter((ring) => !inProgress.includes(ring)).forEach(silenceRing);

  const missedMs = runsWithoutRing.map((run) => run.getTime());
  await keepRecord(() =>
    recordRingPlan({
      alarmId: alarm.id,
      label: alarm.label,
      gracePeriodSeconds: alarm.gracePeriodSeconds,
      timezone: alarm.timezone,
      weekly: plan.weekly,
      datedMs: plan.datedMs.filter((runMs) => !missedMs.includes(runMs)),
    })
  );

  return {
    registrations: registered.map((ring) => getRegistration(ring.id, ring.signature ?? '')),
    evictedIds,
    runsWithoutRing,
    hasFewerRepeats: plan.repeats.some(
      (ring) => isRingOfRun(ring, scheduledFor.getTime()) && !idByRing.has(ring)
    ),
  };
}

function getRegistration(id: string, signature: string): AlarmNotificationRegistration {
  return { identifier: getRingRegistrationId(id), kind: 'ring', triggerSignature: signature };
}

/** Removes single rings by the ids iOS knows them by. */
export function cancelRings(systemAlarmIds: readonly string[]) {
  systemAlarmIds.forEach(cancelRing);
}

/** Removes every ring of these checkpoints, also one that sounds now. */
export async function removeRings(alarmIds: readonly string[]): Promise<void> {
  if (alarmIds.length === 0 || getSystemAlarmAccess() === 'unsupported') {
    return;
  }

  await changeNowAndInTurn(
    () => {
      // iOS may have already dropped the last ring while its Stop is setting a follow-up.
      const ended = attempt(() => endStartedSystemRuns(alarmIds));
      const rings = listRings((ownerId) => alarmIds.includes(ownerId));
      if (!ended) {
        alarmIds.forEach((id) => endStartedRuns(id, rings.filter((ring) => ring.ownerId === id)));
      }
      rings.forEach((ring) => cancelRing(ring.id));
    },
    () => recordRingsRemoved(alarmIds)
  );
}

/** Removes the rings of checkpoints that are gone, paused or belong to another account. */
export async function removeOrphanedRings(activeAlarmIds: readonly string[]): Promise<void> {
  if (getSystemAlarmAccess() === 'unsupported') {
    return;
  }

  // In turn, so rings that are being set right now are seen too.
  const orphanedIds = await runInTurn(async () => listRings((ownerId) => !activeAlarmIds.includes(ownerId)))
    .then((rings) => [...new Set(rings.flatMap((ring) => ring.ownerId ?? []))])
    .catch(() => []);
  await removeRings(orphanedIds);
  await tidyAlarmSounds();
}

/**
 * For opening the check-in: stops the sound playing now, and the native side sets the next ring a
 * few minutes later. In turn, so a check-in right after this still removes that ring.
 */
export async function silenceRings(alarmId: string): Promise<void> {
  await runInTurn(async () => {
    for (const ring of listRings((ownerId) => ownerId === alarmId).filter((candidate) => candidate.isRinging)) {
      await silenceAndRingAgain(ring.id);
    }
  });
}

/** Removes every ring left in the current run and stops the sound. Later runs still ring. */
export async function endRingsForRun(
  alarm: Pick<Alarm, 'id' | 'scheduledFor' | 'gracePeriodSeconds'>
): Promise<void> {
  if (getSystemAlarmAccess() === 'unsupported') {
    return;
  }

  const runMs = alarm.scheduledFor ? new Date(alarm.scheduledFor).getTime() : NaN;

  await changeNowAndInTurn(() => {
    if (!Number.isNaN(runMs)) {
      attempt(() => endRun(alarm.id, runMs));
    }

    for (const ring of listRings((ownerId) => ownerId === alarm.id)) {
      if (isRingOfRun(ring, runMs)) {
        cancelRing(ring.id);
      } else {
        silenceRing(ring);
      }
    }
  });
}

/**
 * Sets the one alarm behind "Are you still up?" after a check-in, or says why not. An earlier
 * question ends either way, because checking in answers it.
 */
export function setStillUpRing(
  alarm: Alarm & { stillUpMinutes: number },
  options: { checkedInAtMs: number; canNotify: boolean; ringingAlarms: readonly Alarm[] }
): Promise<StillUpPlan & { ringId?: string }> {
  return runInTurn(async () => {
    findStillUpRings(listSystemAlarms()).forEach((ring) => cancelRing(ring.id));
    const plan = planStillUp({
      ...options,
      alarm,
      held: listSystemAlarms(),
      limit: ringLimit,
      now: Date.now(),
      timezone: getDeviceTimezone(),
    });

    if ('skipped' in plan) {
      return plan;
    }

    // Without an owner and a window, so Stop never sets another one.
    const ringId = await scheduleSystemAlarm({
      title: STILL_UP_TITLE,
      time: { firesAtMs: plan.ringAtMs },
      soundFileName: await getAlarmSoundFile(),
      openAppLabel: STILL_UP_ANSWER,
      detail: STILL_UP_DETAIL,
      ...getStillUpTag(alarm, plan),
    });
    return { ...plan, ringId };
  });
}

/** Right away, also when it rings now. Without an id, every question. */
export async function removeStillUpRings(ringId?: string): Promise<void> {
  if (getSystemAlarmAccess() === 'unsupported') {
    return;
  }

  await changeNowAndInTurn(() =>
    findStillUpRings(listSystemAlarms())
      .filter((ring) => ringId === undefined || ring.id === ringId)
      .forEach((ring) => cancelRing(ring.id))
  );
}

/** The questions that are waiting or open. */
export function listStillUpRingIds(): string[] {
  return findStillUpRings(listSystemAlarms()).map((ring) => ring.id);
}

/** Takes back the questions these checkpoints no longer ask. */
export function removeUnwantedStillUpRings(alarms: readonly Alarm[]): Promise<void> {
  return runInTurn(async () => {
    const asking = isFeatureOn('still_up') ? alarms.filter((alarm) => getAttentionOnThisPhone(alarm) === 'alarm') : [];
    pickUnwantedStillUpRings(listSystemAlarms(), asking, Date.now()).forEach((ring) => cancelRing(ring.id));
  });
}

/** What iOS holds for checkpoints. Empty when it can't be read. */
export function listCheckpointRings(): HeldRing[] {
  try {
    return listRings(() => true);
  } catch {
    return [];
  }
}

/** When the current run rings next, or null when no more rings are set in it. */
export function getNextRingInRun(
  alarm: Pick<Alarm, 'id' | 'scheduledFor' | 'gracePeriodSeconds'>,
  now = Date.now()
): number | null {
  try {
    return getNextRingAt(alarm, listSystemAlarms(), now);
  } catch {
    return null;
  }
}
