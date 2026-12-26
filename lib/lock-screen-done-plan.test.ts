import type { Alarm } from '../types/alarm.ts';
import { canFinishFromLockScreen, normalizeDoneTaps, planLockScreenClears } from './lock-screen-done-plan.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const at = (time: string) => new Date(`2026-12-16T${time}Z`).getTime();

const alarm = {
  id: 'meds',
  label: 'Take medication',
  useCaseType: 'medication',
  completionMethod: 'confirm',
  isActive: true,
  scheduleRevision: 2,
  gracePeriodSeconds: 600,
  scheduledFor: '2026-12-16T07:00:00.000Z',
} as Alarm;

const tap = { alarmId: 'meds', scheduleRevision: 2, deliveredAtMs: at('07:00:00'), tappedAtMs: at('07:03:00') };

Deno.test('only plain confirm checkpoints can be finished from the Lock Screen', () => {
  assertEquals(canFinishFromLockScreen(alarm), true);
  assertEquals(canFinishFromLockScreen({ ...alarm, useCaseType: 'wake_up' }), false);
  assertEquals(canFinishFromLockScreen({ ...alarm, completionMethod: 'scan' }), false);
  assertEquals(canFinishFromLockScreen({ ...alarm, checklistItems: [{ id: '1', label: 'Water' }] }), false);
});

Deno.test('Done never stands in for walking or for a tag', () => {
  const walk = { ...alarm, proofMethod: 'walk' } as Alarm;
  const tag = { ...alarm, proofMethod: 'tag', proofTagId: 'tag1:a1' } as Alarm;
  assertEquals([canFinishFromLockScreen(walk), canFinishFromLockScreen(tag)], [false, false]);
  // Also a tap on a reminder that still had the button.
  assertEquals([planLockScreenClears([walk], [tap]), planLockScreenClears([tag], [tap])], [[], []]);
  assertEquals(canFinishFromLockScreen({ ...alarm, proofMethod: 'confirm' }), true);
});

Deno.test('a tap inside the window clears the run at the time it was tapped', () => {
  assertEquals(planLockScreenClears([alarm], [tap, tap]), [
    { alarmId: 'meds', scheduledFor: '2026-12-16T07:00:00.000Z', capturedAt: '2026-12-16T07:03:00.000Z' },
  ]);
});

Deno.test('a tap after the window closed does not count', () => {
  assertEquals(planLockScreenClears([alarm], [{ ...tap, tappedAtMs: at('07:10:01') }]), []);
});

Deno.test("yesterday's reminder cannot clear today's run", () => {
  assertEquals(planLockScreenClears([alarm], [{ ...tap, deliveredAtMs: at('07:00:00') - 86_400_000 }]), []);
});

Deno.test('a tap on a reminder from before an edit is ignored', () => {
  assertEquals(planLockScreenClears([alarm], [{ ...tap, scheduleRevision: 1 }]), []);
});

Deno.test('a paused or deleted checkpoint is left alone', () => {
  assertEquals(planLockScreenClears([{ ...alarm, isActive: false }], [tap]), []);
  assertEquals(planLockScreenClears([], [tap]), []);
});

Deno.test('damaged taps are dropped', () => {
  assertEquals(normalizeDoneTaps([tap, null, { alarmId: 'meds' }, 'x']), [tap]);
  assertEquals(normalizeDoneTaps(undefined), []);
});
