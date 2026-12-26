import type { Alarm, AlarmNotificationRegistration, CheckpointAttention } from '../types/alarm';
import { getRepeatRule } from './alarm-schedule';
import {
  RING_DISTANCE_MINUTES,
  getMinGraceSeconds,
  resolveAttention,
  type AlarmAccess,
  type AttentionOnThisPhone,
} from './attention-plan';
import { findCrowdingAlarm } from './ring-spacing-plan';

/**
 * What the screens do around the choice between an alarm and a reminder. No
 * React Native imports so Deno can test it.
 */

/** Seconds as typed, because the form holds text. */
export type WindowChoice = {
  seconds: string;
  /** What it was before choosing an alarm made it longer. */
  raisedFrom: string | null;
};

/** For when the choice changes. Not while someone types, or "6" would jump before it is "600". */
export function fitWindow(window: WindowChoice, attention: CheckpointAttention): WindowChoice {
  if (attention === 'reminder') {
    return window.raisedFrom === null ? window : { seconds: window.raisedFrom, raisedFrom: null };
  }

  const minimum = getMinGraceSeconds(attention);
  return Number.parseInt(window.seconds, 10) < minimum
    ? { seconds: String(minimum), raisedFrom: window.raisedFrom ?? window.seconds }
    : window;
}

/** How a checkpoint would reach someone if it was saved now, or what has to be asked first. */
export type Reach = 'alarm' | 'reminder' | 'nothing' | 'ask-alarms' | 'ask-notifications';

export function getReach({
  access,
  attention,
  notifications,
}: {
  access: AlarmAccess;
  attention: CheckpointAttention;
  notifications: 'granted' | 'provisional' | 'denied' | 'undetermined';
}): Reach {
  if (attention === 'alarm' && access === 'granted') {
    return 'alarm';
  }

  if (attention === 'alarm' && access === 'undetermined') {
    return 'ask-alarms';
  }

  if (notifications === 'undetermined') {
    return 'ask-notifications';
  }

  return notifications === 'denied' ? 'nothing' : 'reminder';
}

/** Keep the exceptions on this phone alongside the first ring, which is never evicted for repeats. */
export function withFallbackDates(registrations: AlarmNotificationRegistration[], runs: readonly Date[]) {
  const [first, ...others] = registrations;
  if (!first || !runs.length) return registrations;
  return [{ ...first, fallbackDates: runs.map((run) => run.toISOString()).sort() }, ...others];
}

type Fallback = { date: string; hasReminder: boolean };

/** The runs still to come that have no alarm of their own, earliest first. */
export function getFallbacks(
  registrations: Alarm['notificationRegistrations'],
  areNotificationsOn: boolean,
  now = Date.now()
): Fallback[] {
  const dates = registrations?.find(({ kind }) => kind === 'ring')?.fallbackDates ?? [];
  return dates
    .filter((date) => Date.parse(date) > now)
    .map((date) => ({
      date,
      // Dated primary reminders use the run's ISO date as their last identifier field.
      hasReminder:
        areNotificationsOn &&
        registrations!.some(({ kind, identifier }) => kind === 'primary' && identifier.endsWith(':' + date)),
    }));
}

/** The first run with no alert, or the first that will come as a reminder instead. */
export function getNextFallback(
  registrations: Alarm['notificationRegistrations'],
  areNotificationsOn: boolean,
  now = Date.now()
): Fallback | null {
  const fallbacks = getFallbacks(registrations, areNotificationsOn, now);
  return fallbacks.find(({ hasReminder }) => !hasReminder) ?? fallbacks[0] ?? null;
}

export type ReachWarning =
  | { kind: 'not-set'; id: string; label: string; notificationsOff: boolean }
  | ({ kind: 'later-run'; id: string; label: string; notificationsOff: boolean } & Fallback)
  | { kind: 'reminders-off' }
  /** These were chosen as alarms and only come as reminders. */
  | { kind: 'alarms-off'; labels: string[] }
  | { kind: 'nothing-on' };

/** The one thing worth fixing, for the checkpoints that are switched on. */
export function getReachWarning(
  checkpoints: readonly { id: string; label: string; attention: ShownAttention; fallback?: Fallback | null }[],
  areNotificationsOn: boolean
): ReachWarning | null {
  const waiting = checkpoints.filter(({ attention }) => attention === 'needs-access');

  if (waiting.length > 0) {
    return areNotificationsOn
      ? { kind: 'alarms-off', labels: waiting.map(({ label }) => label) }
      : { kind: 'nothing-on' };
  }

  const unset = checkpoints.find(({ attention }) => attention === 'not-set');
  if (unset) return { kind: 'not-set', id: unset.id, label: unset.label, notificationsOff: !areNotificationsOn };

  const [next] = checkpoints
    .flatMap(({ id, label, attention, fallback }) => attention === 'alarm' && fallback ? [{ id, label, ...fallback }] : [])
    .sort((a, b) => Number(a.hasReminder) - Number(b.hasReminder) || a.date.localeCompare(b.date));
  if (next) return { kind: 'later-run', ...next, notificationsOff: !areNotificationsOn };

  return !areNotificationsOn && checkpoints.some(({ attention }) => attention !== 'alarm')
    ? { kind: 'reminders-off' }
    : null;
}

/**
 * The next wake-up from before there was a choice. Nobody who picked a reminder is asked again, and
 * one that is too close to an alarm in `ringing` could not become one.
 */
export function getAlarmSuggestion(
  alarms: readonly Alarm[],
  access: AlarmAccess,
  ringing: readonly Alarm[],
  now = Date.now()
): Alarm | null {
  if (access !== 'granted' && access !== 'undetermined') {
    return null;
  }

  const startsAt = (alarm: Alarm) => (alarm.scheduledFor ? new Date(alarm.scheduledFor).getTime() : 0);

  return (
    alarms
      .filter(
        (alarm) =>
          alarm.isActive &&
          !alarm.isPracticeRun &&
          alarm.useCaseType === 'wake_up' &&
          alarm.attention === undefined &&
          startsAt(alarm) > now &&
          !findCrowdingAlarm(alarm, ringing, new Date(now))
      )
      .sort((left, right) => startsAt(left) - startsAt(right))[0] ?? null
  );
}

export function makeAlarm(alarm: Alarm): Alarm {
  return {
    ...alarm,
    attention: 'alarm',
    gracePeriodSeconds: Math.max(alarm.gracePeriodSeconds, getMinGraceSeconds('alarm')),
    scheduleRevision: alarm.scheduleRevision + 1,
  };
}

/** iOS can refuse an alarm even when the app may set them. Then a reminder was set instead. */
export function hasRing(scheduled: Pick<Alarm, 'notificationRegistrations'> | null | undefined) {
  return scheduled?.notificationRegistrations?.some(({ kind }) => kind === 'ring') ?? false;
}

export type ShownAttention =
  | AttentionOnThisPhone
  /** Chosen as an alarm and allowed, but iOS only holds a notification for it. */
  | 'fell-back'
  /** The same, and there is no notification either. */
  | 'not-set';

/** What a screen may say about a checkpoint: only one that iOS holds a ring for is an alarm. */
export function getShownAttention(
  alarm: Pick<Alarm, 'isActive' | 'notificationRegistrations'>,
  attention: AttentionOnThisPhone
): ShownAttention {
  if (attention !== 'alarm' || !alarm.isActive || hasRing(alarm)) {
    return attention;
  }

  return alarm.notificationRegistrations?.some(({ kind }) => kind === 'primary') ? 'fell-back' : 'not-set';
}

/** The checkpoints a new alarm has to stay clear of. */
export function getRingingCheckpoints(alarms: readonly Alarm[], access: AlarmAccess, now = new Date()): Alarm[] {
  // Before iOS has asked they count too, because allowing one alarm allows them all.
  if (access !== 'granted' && access !== 'undetermined') {
    return [];
  }

  const isOver = (alarm: Alarm) =>
    getRepeatRule(alarm) === 'once' &&
    alarm.scheduledFor !== undefined &&
    new Date(alarm.scheduledFor).getTime() + alarm.gracePeriodSeconds * 1000 < now.getTime();
  const chosen = alarms.filter(
    (alarm) => alarm.isActive && !isOver(alarm) && resolveAttention(alarm, access, true) !== 'reminder'
  );
  const held = chosen.filter(hasRing);

  // One without a ring gets it at the next load, unless it made way for another alarm.
  return chosen.filter((alarm) => hasRing(alarm) || !findCrowdingAlarm(alarm, held, now));
}

const MAX_NAME_IN_REASON = 32;

/** Names go up to 80 characters, which would bury what the sentence is about. */
export function quoteName(label: string) {
  const letters = [...label];
  if (letters.length <= MAX_NAME_IN_REASON) return `“${label}”`;
  const prefix = letters.slice(0, MAX_NAME_IN_REASON - 1).join('');
  const boundary = prefix.lastIndexOf(' ');
  const cut = boundary >= prefix.length / 2 && letters[MAX_NAME_IN_REASON - 1] !== ' ';
  return `“${(cut ? prefix.slice(0, boundary) : prefix).trimEnd()}…”`;
}

/** Next to the choice, when only a reminder is possible at this time. */
export function describeCrowding(label: string, time: string) {
  return `${quoteName(label)} is an alarm at ${time}. Leave at least ${RING_DISTANCE_MINUTES} minutes between alarms or use a reminder.`;
}

/** For a saved alarm that iOS doesn't hold. `crowding` is the alarm in its way, if that is the reason. */
export function describeFallback(
  shown: 'fell-back' | 'not-set',
  crowding: { label: string; time: string } | null
) {
  if (crowding) {
    const gap = `Leave at least ${RING_DISTANCE_MINUTES} minutes between alarms.`;
    return `${quoteName(crowding.label)} is an alarm at ${crowding.time}. ${gap}${shown === 'not-set' ? ' No reminder is set.' : ''}`;
  }
  return shown === 'not-set'
    ? 'Neither an alarm nor a reminder could be set.'
    : 'You chose an alarm, but it couldn’t be set.';
}
