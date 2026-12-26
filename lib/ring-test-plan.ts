/**
 * Turns the native ring log (modules/checkpoint-alarm/ios/RingLog.swift) into
 * ring test results. Kept free of React Native imports so it can be unit
 * tested with Deno.
 */

export const RING_TEST_REPEAT_SECONDS = 60;

export const RING_TEST_DELAYS = [
  { id: 'soon', label: '2 minutes', ms: 2 * 60 * 1000 },
  { id: 'overnight', label: '8 hours', ms: 8 * 60 * 60 * 1000 },
] as const;

export const RING_TEST_SITUATIONS = [
  'Locked',
  'On silent',
  'In Focus',
  'After a restart',
  'App closed',
  'Headphones',
  'Game sideways',
] as const;

type RingEventKind =
  | 'scheduled'
  /** The Stop button. */
  | 'stopped'
  /** The button that opens the app, for example “Check in”. */
  | 'opened'
  /** Stopped by the app while it was ringing. */
  | 'silenced'
  | 'cancelled'
  | 'failed';

export type RingEvent = {
  kind: RingEventKind;
  alarmId: string;
  atMs: number;
  /** On a repeat: the alarm whose Stop set it. */
  originId?: string;
  firesAtMs?: number;
  detail?: string;
  /** The checkpoint the alarm belongs to. Missing on ring tests. */
  ownerId?: string;
  slot?: string;
};

export type RingStatus =
  | { kind: 'waiting' }
  | { kind: 'ringing' }
  /** Stop proves it rang. The ring itself can't be timed while the app is closed. */
  | { kind: 'stopped'; secondsAfterDue: number }
  /** Ended in the app while it was ringing, or with the button that opens the app. */
  | { kind: 'ended-in-app'; secondsAfterDue: number }
  | { kind: 'cancelled' }
  /** Due, but iOS no longer holds it and nobody tapped Stop. */
  | { kind: 'unconfirmed' }
  /** iOS refused the alarm: the first, or the second after Stop. */
  | { kind: 'not-set'; reason?: string };

export type Ring = {
  alarmId?: string;
  dueAtMs?: number;
  status: RingStatus;
};

export type RingTest = {
  id: string;
  situation: string;
  first: Ring;
  /** Missing until the first ring is stopped. */
  second?: Ring;
};

const EVENT_KINDS: readonly RingEventKind[] = ['scheduled', 'stopped', 'opened', 'silenced', 'cancelled', 'failed'];

/** The second alarm is set moments after Stop. Don't call it missing before this. */
const REPEAT_SETUP_MS = 5 * 1000;

function readText(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function normalizeRingEvents(value: unknown): RingEvent[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item): RingEvent[] => {
    if (typeof item !== 'object' || item === null) {
      return [];
    }

    const raw = item as Record<string, unknown>;
    const kind = EVENT_KINDS.find((candidate) => candidate === raw.kind);
    const alarmId = readText(raw.alarmId);
    const atMs = readNumber(raw.atMs);

    if (!kind || !alarmId || atMs === undefined) {
      return [];
    }

    return [
      {
        kind,
        alarmId,
        atMs,
        originId: readText(raw.originId),
        firesAtMs: readNumber(raw.firesAtMs),
        detail: readText(raw.detail),
        ownerId: readText(raw.ownerId),
        slot: readText(raw.slot),
      },
    ];
  });
}

/** Newest test first, without the rings of checkpoints. `alarms` is what iOS still holds right now. */
export function buildRingTests(
  allEvents: RingEvent[],
  alarms: readonly { id: string; isRinging: boolean }[],
  now: number
): RingTest[] {
  const events = allEvents.filter((event) => !event.ownerId);
  const find = (kind: RingEventKind, alarmId: string) =>
    events.find((event) => event.kind === kind && event.alarmId === alarmId);

  const buildRing = (scheduled: RingEvent): Ring => {
    const { alarmId, firesAtMs: dueAtMs = scheduled.atMs } = scheduled;
    const held = alarms.find((alarm) => alarm.id === alarmId);
    const stopped = find('stopped', alarmId);
    const endedInApp = find('silenced', alarmId) ?? find('opened', alarmId);
    const secondsAfterDue = (event: RingEvent) => Math.round((event.atMs - dueAtMs) / 1000);
    let status: RingStatus;

    if (stopped) {
      status = { kind: 'stopped', secondsAfterDue: secondsAfterDue(stopped) };
    } else if (endedInApp) {
      status = { kind: 'ended-in-app', secondsAfterDue: secondsAfterDue(endedInApp) };
    } else if (find('cancelled', alarmId)) {
      status = { kind: 'cancelled' };
    } else if (held?.isRinging) {
      status = { kind: 'ringing' };
    } else if (held || now < dueAtMs) {
      status = { kind: 'waiting' };
    } else {
      status = { kind: 'unconfirmed' };
    }

    return { alarmId, dueAtMs, status };
  };

  const buildSecondRing = (firstId: string): Ring | undefined => {
    const scheduled = events.find((event) => event.kind === 'scheduled' && event.originId === firstId);

    if (scheduled) {
      return buildRing(scheduled);
    }

    const failed = find('failed', firstId);
    const stopped = find('stopped', firstId);

    if (failed || (stopped && now - stopped.atMs > REPEAT_SETUP_MS)) {
      return { status: { kind: 'not-set', reason: failed?.detail } };
    }

    return undefined;
  };

  const scheduledIds = new Set(events.filter((event) => event.kind === 'scheduled').map((event) => event.alarmId));

  return events
    .flatMap((event): RingTest[] => {
      if (event.kind === 'scheduled' && !event.originId) {
        return [
          {
            id: event.alarmId,
            situation: event.detail ?? 'No situation',
            first: buildRing(event),
            second: buildSecondRing(event.alarmId),
          },
        ];
      }

      // A failure for an alarm that was never set: the first ring itself, as when a push can't set one.
      if (event.kind === 'failed' && !scheduledIds.has(event.alarmId)) {
        return [
          {
            id: event.alarmId,
            situation: 'No alarm set',
            first: { alarmId: event.alarmId, status: { kind: 'not-set', reason: event.detail } },
          },
        ];
      }

      return [];
    })
    .reverse();
}

/** The alarm to cancel to end this test, if one is still set or ringing. */
export function getPendingRingId(test: RingTest) {
  return [test.first, test.second].find(
    (ring) => ring?.status.kind === 'waiting' || ring?.status.kind === 'ringing'
  )?.alarmId;
}

export function describeRingStatus(status: RingStatus) {
  switch (status.kind) {
    case 'waiting':
      return 'Set';
    case 'ringing':
      return 'Ringing now';
    case 'stopped':
      return status.secondsAfterDue < 0
        ? `Stopped ${-status.secondsAfterDue} s early`
        : `Stopped ${status.secondsAfterDue} s after it was due`;
    case 'ended-in-app':
      return `Ended in the app ${Math.max(status.secondsAfterDue, 0)} s after it was due`;
    case 'cancelled':
      return 'Cancelled';
    case 'unconfirmed':
      return 'No Stop recorded';
    case 'not-set':
      return status.reason ? `Not set: ${status.reason}` : 'Not set after Stop';
  }
}

/** Plain text for sharing, one test per paragraph. */
export function formatRingTests(tests: RingTest[], formatTime: (ms: number) => string) {
  const describe = (name: string, ring: Ring | undefined) =>
    ring
      ? `${name}: ${ring.dueAtMs === undefined ? '' : `due ${formatTime(ring.dueAtMs)}, `}${describeRingStatus(ring.status)}`
      : `${name}: waits for Stop`;

  return tests
    .map((test) => [test.situation, describe('First ring', test.first), describe('Second ring', test.second)].join('\n'))
    .join('\n\n');
}
