import type { RepeatWeekday } from '../types/alarm';
import type { HeldRing as HeldAlarm } from './alarm-engine-plan';
import { createNextOccurrenceDate } from './alarm-schedule';
import { RING_DISTANCE_MINUTES, type AlarmAccess } from './attention-plan';
import type { RingEvent } from './ring-test-plan';

/**
 * The steps of "Test my alarm". The app can know that the test alarm was
 * stopped, but only the person knows whether they heard it. No React Native
 * imports so Deno can test it.
 */

export const ALARM_TEST_DELAY_SECONDS = 10;
/** Marks the test among the alarms iOS holds, and in the ring log. */
export const ALARM_TEST_DETAIL = 'alarm-test';
/** iOS can need a moment to start the sound. */
const START_ALLOWANCE_MS = 10 * 1000;

const RING_DISTANCE_MS = RING_DISTANCE_MINUTES * 60 * 1000;

type TestConflict = 'other-ringing' | 'other-soon';

export type AlarmTest = { alarmId: string; dueAtMs: number };

export type AlarmTestState =
  | { kind: 'waiting'; secondsLeft: number }
  | { kind: 'ringing' }
  /** Over. `endedAtMs` is the tap that ended it, or null when none was logged. */
  | { kind: 'ended'; endedAtMs: number | null }
  /** Removed before it rang. */
  | { kind: 'cancelled' }
  | { kind: TestConflict };

export type AlarmTestResult = { atMs: number; wasHeard: boolean };

function isTest(alarm: HeldAlarm): alarm is HeldAlarm & { firesAtMs: number } {
  return alarm.slot === ALARM_TEST_DETAIL && alarm.ownerId === undefined &&
    !alarm.weekly && Number.isFinite(alarm.firesAtMs);
}

/** A test that iOS still holds, for example after the app was closed halfway. */
export function findPendingTest(alarms: readonly HeldAlarm[]): AlarmTest | null {
  const held = alarms.find(isTest);
  return held ? { alarmId: held.id, dueAtMs: held.firesAtMs } : null;
}

export function isOtherAlarmRinging(alarms: readonly HeldAlarm[]) {
  return alarms.some((alarm) => alarm.isRinging && !isTest(alarm));
}

function wouldOverlap(dueAtMs: number, testDueAtMs: number, now: number) {
  // The gap starts at the scheduled test, not at each refresh. An alert can outlive
  // that gap, though, so give way if another alarm is about to fire.
  const clearAt = Math.max(testDueAtMs + RING_DISTANCE_MS, now + START_ALLOWANCE_MS);
  return dueAtMs >= now && dueAtMs < clearAt;
}

/** Protect alarms due during the countdown too. A weekly alarm follows the phone's clock. */
export function getAlarmTestConflict(
  alarms: readonly HeldAlarm[],
  testDueAtMs: number,
  now: number,
  timezone?: string
): TestConflict | null {
  if (isOtherAlarmRinging(alarms)) return 'other-ringing';

  for (const alarm of alarms) {
    if (isTest(alarm)) continue;
    const { firesAtMs, weekly } = alarm;
    if (firesAtMs !== undefined && wouldOverlap(firesAtMs, testDueAtMs, now)) return 'other-soon';
    if (!weekly?.days.length) continue;
    const due = createNextOccurrenceDate(
      weekly.hour, weekly.minute, { days: weekly.days as RepeatWeekday[] }, new Date(now - 1), timezone
    );
    if (wouldOverlap(due.getTime(), testDueAtMs, now)) return 'other-soon';
  }
  return null;
}

/** A sync can bring a new checkpoint while the test screen isn't running. Only the test may give way. */
export function getConflictingTestId(
  alarms: readonly HeldAlarm[],
  planned: readonly { dueAtMs: number }[],
  now: number
): string | null {
  const test = findPendingTest(alarms);
  return test && planned.some(({ dueAtMs }) => wouldOverlap(dueAtMs, test.dueAtMs, now)) ? test.alarmId : null;
}

export function readAlarmTest(
  test: AlarmTest,
  events: readonly RingEvent[],
  alarms: readonly HeldAlarm[],
  now: number
): AlarmTestState {
  const own = events.filter((event) => event.alarmId === test.alarmId);
  const tap = own.find((event) => event.kind === 'stopped' || event.kind === 'opened' || event.kind === 'silenced');
  const held = alarms.find((alarm) => alarm.id === test.alarmId);

  if (held && !isTest(held)) return { kind: 'cancelled' };

  if (tap) {
    return { kind: 'ended', endedAtMs: tap.atMs };
  }

  if (held || now < test.dueAtMs || own.some((event) => event.kind === 'cancelled')) {
    const conflict = getAlarmTestConflict(alarms, test.dueAtMs, now);
    if (conflict) return { kind: conflict };
  }

  if (held?.isRinging) {
    return { kind: 'ringing' };
  }

  if (held && now < test.dueAtMs + START_ALLOWANCE_MS) {
    return { kind: 'waiting', secondsLeft: Math.max(0, Math.ceil((test.dueAtMs - now) / 1000)) };
  }

  if (own.some((event) => event.kind === 'cancelled') || now < test.dueAtMs) {
    return { kind: 'cancelled' };
  }

  return { kind: 'ended', endedAtMs: null };
}

export type SilenceCause = { id: 'access' | 'volume' | 'headphones'; title: string; detail: string };

/** Most likely first. Alarms being off is only listed when iOS says they are. */
export function getSilenceCauses(access: AlarmAccess): SilenceCause[] {
  const causes: SilenceCause[] = [
    {
      id: 'volume',
      title: 'Check alert volume',
      detail: 'In Settings, open Sounds & Haptics and check Ringtone and Alerts.',
    },
    {
      id: 'headphones',
      title: 'Check audio devices',
      detail: 'Disconnect headphones and Bluetooth speakers, then test again.',
    },
  ];

  return access === 'granted'
    ? causes
    : [
        {
          id: 'access',
          title: 'Alarms are off for this app',
          detail: 'Allow alarms for Checkpoint Alarm in iOS Settings.',
        },
        ...causes,
      ];
}

/** For Settings. Nothing when there was no test yet. */
export function getAlarmTestSummary(result: AlarmTestResult | null, formatDate: (ms: number) => string) {
  return result ? `${result.wasHeard ? 'Heard' : 'Not heard'} on ${formatDate(result.atMs)}` : undefined;
}

export function normalizeAlarmTestResult(value: unknown): AlarmTestResult | null {
  const saved = (typeof value === 'object' && value !== null ? value : {}) as Partial<AlarmTestResult>;
  return typeof saved.atMs === 'number' && Number.isFinite(saved.atMs) && typeof saved.wasHeard === 'boolean'
    ? { atMs: saved.atMs, wasHeard: saved.wasHeard }
    : null;
}
