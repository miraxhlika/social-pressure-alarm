import type { Alarm, AlarmStore } from '../types/alarm';
import { addOfferedKey, getComebackMoment, MAX_REMEMBERED_OFFERS } from './comeback-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 10, 1, 18, 0, 0);

function dayIso(dayIndex: number) {
  return new Date(START + dayIndex * DAY_MS).toISOString();
}

/** `clears` days in a row, then one miss. */
function storeWithMiss(checkpoints: { id: string; label: string; clears: number }[], gracePasses = 1): AlarmStore {
  return {
    alarms: checkpoints.map(({ id, label }) => ({ id, label }) as Alarm),
    lifetimeAlarmCreations: checkpoints.length,
    currentStreak: 0,
    longestStreak: 7,
    checkpointPresets: [],
    gracePasses,
    successHistory: checkpoints.flatMap(({ id, label, clears }) =>
      Array.from({ length: clears }, (_, index) => ({
        alarmId: id,
        label,
        scheduledFor: dayIso(6 - index),
        confirmedAt: dayIso(6 - index),
        timeToScanSeconds: 20,
        gracePeriodSeconds: 600,
      }))
    ),
    failureHistory: checkpoints.map(({ id, label }) => ({
      alarmId: id,
      label,
      scheduledFor: dayIso(7),
      failedAt: dayIso(7),
    })),
  };
}

const now = START + 7 * DAY_MS + 60 * 60 * 1000;

Deno.test('a miss while the app was closed names the checkpoint and the streak to keep', () => {
  const moment = getComebackMoment(storeWithMiss([{ id: 'walk', label: 'Evening walk', clears: 7 }]), [], now);
  assertEquals(moment?.label, 'Evening walk');
  assertEquals(moment?.preservedStreak, 7);
});

Deno.test('each miss is offered once', () => {
  const store = storeWithMiss([{ id: 'walk', label: 'Evening walk', clears: 7 }]);
  const moment = getComebackMoment(store, [], now);
  assertEquals(getComebackMoment(store, addOfferedKey([], moment!.offerKey), now), null);
});

Deno.test('nothing is offered without a pass, without a streak, or long after the miss', () => {
  const checkpoints = [{ id: 'walk', label: 'Evening walk', clears: 7 }];
  assertEquals(getComebackMoment(storeWithMiss(checkpoints, 0), [], now), null);
  assertEquals(getComebackMoment(storeWithMiss([{ ...checkpoints[0], clears: 0 }]), [], now), null);
  assertEquals(getComebackMoment(storeWithMiss(checkpoints), [], now + 8 * DAY_MS), null);
});

Deno.test('the longest streak is offered first', () => {
  const store = storeWithMiss([
    { id: 'read', label: 'Read', clears: 2 },
    { id: 'walk', label: 'Evening walk', clears: 7 },
  ]);
  assertEquals(getComebackMoment(store, [], now)?.alarmId, 'walk');
});

Deno.test('the list of past offers stays short', () => {
  const keys = Array.from({ length: MAX_REMEMBERED_OFFERS }, (_, index) => `key-${index}`);
  assertEquals(addOfferedKey(keys, 'new').length, MAX_REMEMBERED_OFFERS);
});
