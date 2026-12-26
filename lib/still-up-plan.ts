import type { Alarm, RepeatWeekday, StillUpMinutes } from '../types/alarm';
import type { HeldRing } from './alarm-engine-plan';
import { createNextOccurrenceDate } from './alarm-schedule';
import { RING_DISTANCE_MINUTES } from './attention-plan';

/**
 * "Are you still up?", asked once a few minutes after a check-in: first a notification, then one
 * real alarm if nobody answers. The alarm iOS holds is the only record of an open question, so a
 * question can never outlive its alarm. No React Native imports so Deno can test it.
 */

export const STILL_UP_CHOICES = [0, 5, 10, 15] as const satisfies readonly StillUpMinutes[];
/** How long the notification waits for an answer before the alarm rings. */
export const STILL_UP_ANSWER_MINUTES = 2;
/** Marks the alarm in the ring log. */
export const STILL_UP_DETAIL = 'still-up';
/** Below this there is no time left to set anything, as when a check-in is only read later. */
const MIN_LEAD_MS = 10 * 1000;

const MINUTE_MS = 60 * 1000;
const RING_DISTANCE_MS = RING_DISTANCE_MINUTES * MINUTE_MS;

/** Undefined is no choice at all, as in a copy from an older app version. 0 is off, chosen here. */
export function normalizeStillUpMinutes(value: unknown): StillUpMinutes | undefined {
  return STILL_UP_CHOICES.find((minutes) => minutes === value);
}

type StillUpRing = {
  id: string;
  alarmId: string;
  scheduleRevision: number;
  /** The same as `ringAtMs` when only the alarm asks, because notifications are off. */
  askAtMs: number;
  ringAtMs: number;
  isRinging: boolean;
};

/**
 * Such an alarm has no owner, unlike those that open a run. Everything that sets, moves, repeats or
 * records the alarms of a checkpoint goes by the owner, so all of it leaves this one alone.
 */
export function getStillUpTag(alarm: Pick<Alarm, 'id' | 'scheduleRevision'>, { askAtMs, ringAtMs }: StillUpTimes) {
  return { slot: `${STILL_UP_DETAIL}|${alarm.scheduleRevision}|${alarm.id}`, signature: `${askAtMs}|${ringAtMs}` };
}

export function findStillUpRings(held: readonly HeldRing[]): StillUpRing[] {
  return held.flatMap((ring) => {
    const slot = /^still-up\|(\d+)\|(.+)$/.exec(ring.slot ?? '');
    const times = /^(\d+)\|(\d+)$/.exec(ring.signature ?? '');

    return ring.ownerId === undefined && slot && times
      ? [
          {
            id: ring.id,
            alarmId: slot[2],
            scheduleRevision: Number(slot[1]),
            askAtMs: Number(times[1]),
            ringAtMs: Number(times[2]),
            isRinging: ring.isRinging,
          },
        ]
      : [];
  });
}

/**
 * iOS sounds one alarm at a time. This one must stay clear of a checkpoint from 16 minutes before it
 * starts until its window closes, because a stopped alarm can ring again anywhere in there.
 */
function isInTheWay(ringAtMs: number, startMs: number, windowMs: number) {
  return ringAtMs > startMs - RING_DISTANCE_MS && ringAtMs < startMs + Math.max(windowMs, RING_DISTANCE_MS);
}

export type StillUpTimes = { askAtMs: number; ringAtMs: number };
export type StillUpPlan = StillUpTimes | { skipped: 'too-late' | 'other-alarm' | 'no-room' };

/** A checkpoint alarm always wins: with one anywhere near, nothing is asked. */
export function planStillUp({
  alarm,
  checkedInAtMs,
  canNotify,
  ringingAlarms,
  held,
  limit,
  now,
  timezone,
}: {
  /** As saved after the check-in, so `scheduledFor` is its next run. */
  alarm: Pick<Alarm, 'id'> & { stillUpMinutes: number };
  checkedInAtMs: number;
  canNotify: boolean;
  /** Every checkpoint that is an alarm on this phone, also this one. */
  ringingAlarms: readonly Pick<Alarm, 'id' | 'isActive' | 'scheduledFor' | 'gracePeriodSeconds'>[];
  held: readonly HeldRing[];
  limit: number;
  now: number;
  /** The phone's. */
  timezone: string;
}): StillUpPlan {
  const askAtMs = checkedInAtMs + alarm.stillUpMinutes * MINUTE_MS;
  const ringAtMs = canNotify ? askAtMs + STILL_UP_ANSWER_MINUTES * MINUTE_MS : askAtMs;

  if (askAtMs < now + MIN_LEAD_MS) {
    return { skipped: 'too-late' };
  }

  const isNearRun = ringingAlarms.some(({ isActive, scheduledFor, gracePeriodSeconds }) => {
    const startMs = isActive && scheduledFor ? new Date(scheduledFor).getTime() : NaN;
    const windowMs = gracePeriodSeconds * 1000;
    return startMs + windowMs > now && isInTheWay(ringAtMs, startMs, windowMs);
  });
  // An earlier question gives way to this one. The rings of this checkpoint belong to the run that
  // has just ended, or to its next run, which is in the list above.
  const stillUpIds = findStillUpRings(held).map((ring) => ring.id);
  const others = held.filter((ring) => ring.ownerId !== alarm.id && !stillUpIds.includes(ring.id));
  const isNearRing = others.some(({ isRinging, firesAtMs, weekly }) => {
    if (isRinging) {
      return true;
    }

    const dueAtMs =
      firesAtMs ??
      (weekly?.days.length
        ? createNextOccurrenceDate(
            weekly.hour,
            weekly.minute,
            { days: weekly.days as RepeatWeekday[] },
            new Date(now),
            timezone
          ).getTime()
        : NaN);
    return Math.abs(dueAtMs - ringAtMs) < RING_DISTANCE_MS;
  });

  if (isNearRun || isNearRing) {
    return { skipped: 'other-alarm' };
  }

  return held.length - stillUpIds.length >= limit ? { skipped: 'no-room' } : { askAtMs, ringAtMs };
}

/** The questions that go because a checkpoint is about to be set this close. */
export function getStillUpRingsInTheWay(
  held: readonly HeldRing[],
  startsMs: readonly number[],
  gracePeriodSeconds: number
) {
  return findStillUpRings(held).filter(({ ringAtMs }) =>
    startsMs.some((startMs) => isInTheWay(ringAtMs, startMs, gracePeriodSeconds * 1000))
  );
}

/**
 * Whether an open question still belongs to this checkpoint. Not after an edit, which raises the
 * revision, a pause or a delete. A one-time checkpoint switches itself off when it is done.
 */
export function isStillUpWanted(
  ring: Pick<StillUpRing, 'scheduleRevision'>,
  alarm:
    | Pick<Alarm, 'isActive' | 'lastOutcome' | 'repeatSchedule' | 'scheduleRevision' | 'stillUpMinutes'>
    | undefined
) {
  return (
    alarm !== undefined &&
    Boolean(alarm.stillUpMinutes) &&
    alarm.scheduleRevision === ring.scheduleRevision &&
    (alarm.isActive || (alarm.repeatSchedule === 'once' && alarm.lastOutcome === 'confirmed'))
  );
}

/**
 * The questions to take back. One that should have rung long ago goes too: iOS can still hold it
 * after the phone was off.
 */
export function pickUnwantedStillUpRings(
  held: readonly HeldRing[],
  alarms: readonly (Pick<Alarm, 'id'> & NonNullable<Parameters<typeof isStillUpWanted>[1]>)[],
  now: number
) {
  return findStillUpRings(held).filter(
    (ring) =>
      !isStillUpWanted(ring, alarms.find((alarm) => alarm.id === ring.alarmId)) ||
      (!ring.isRinging && now > ring.ringAtMs + RING_DISTANCE_MS)
  );
}

export type StillUpQuestion = {
  ringId: string;
  alarmId: string;
  /** `waiting` hasn't asked yet. `asking` waits for an answer before the alarm rings. */
  phase: 'waiting' | 'asking' | 'ringing';
  askAtMs: number;
  ringAtMs: number;
};

/** The open question, if there is one. */
export function getStillUpQuestion(held: readonly HeldRing[], now: number): StillUpQuestion | null {
  const [ring] = findStillUpRings(held).sort((left, right) => left.ringAtMs - right.ringAtMs);

  if (!ring) {
    return null;
  }

  const { id, alarmId, askAtMs, ringAtMs, isRinging } = ring;
  const phase = isRinging || now >= ringAtMs ? 'ringing' : now >= askAtMs ? 'asking' : 'waiting';
  return { ringId: id, alarmId, phase, askAtMs, ringAtMs };
}

const CHECK_INTERVAL_MS = 15 * 1000;
/** Nothing tells the open app that the alarm was stopped. */
const RINGING_CHECK_MS = 1500;

/** How long an open screen can wait before it looks again. */
export function getStillUpCheckDelay(question: StillUpQuestion, now: number) {
  if (question.phase === 'ringing') {
    return RINGING_CHECK_MS;
  }

  const changesAtMs = question.phase === 'waiting' ? question.askAtMs : question.ringAtMs;
  return Math.min(CHECK_INTERVAL_MS, Math.max(0, changesAtMs - now) + 250);
}

export const STILL_UP_TITLE = 'Are you still up?';
export const STILL_UP_ANSWER = 'I’m up';

export function formatStillUpTime(ms: number) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Tapping the notification answers it too. */
export function getStillUpNotificationCopy(ringTime: string) {
  return { title: STILL_UP_TITLE, body: `Tap to answer by ${ringTime}, or an alarm rings.` };
}

export function getStillUpCardCopy(question: StillUpQuestion, formatTime: (ms: number) => string) {
  switch (question.phase) {
    case 'ringing':
      return { title: STILL_UP_TITLE, body: 'The alarm stops when you answer.' };
    case 'asking':
      return { title: STILL_UP_TITLE, body: `An alarm rings at ${formatTime(question.ringAtMs)} if you don’t answer.` };
    case 'waiting':
      return {
        title: `Still up at ${formatTime(question.askAtMs)}?`,
        body:
          question.askAtMs === question.ringAtMs
            ? 'An alarm will ring once to check. You can also answer now.'
            : 'We’ll ask then. You can also answer now.',
      };
  }
}

/** For the screen after a check-in. */
export function getStillUpSuccessLine(
  result: StillUpPlan | null | undefined,
  formatTime: (ms: number) => string
): string {
  if (!result) {
    return '';
  }

  if ('skipped' in result) {
    return result.skipped === 'other-alarm'
      ? 'We won’t ask if you’re still up. Another alarm is too close.'
      : 'We won’t ask if you’re still up this time.';
  }

  return result.askAtMs === result.ringAtMs
    ? `An alarm rings at ${formatTime(result.askAtMs)} to check you’re still up.`
    : `We’ll ask if you’re still up at ${formatTime(result.askAtMs)}.`;
}

export function getStillUpChoiceLabel(minutes: StillUpMinutes) {
  return minutes === 0 ? 'Off' : `${minutes} min`;
}

/** On the checkpoint's own screen. */
export function getStillUpSetting(minutes: StillUpMinutes) {
  return `Asks if you’re still up, ${minutes} min later`;
}

/** Under the choice. */
export function describeStillUpChoice(minutes: StillUpMinutes, areNotificationsOff = false) {
  if (minutes === 0) {
    return 'Nothing happens after you check in.';
  }

  return areNotificationsOff
    ? `An alarm rings once, ${minutes} min after you check in.`
    : `Asks ${minutes} min after you check in. If you don’t answer in ${STILL_UP_ANSWER_MINUTES} min, an alarm rings once.`;
}
