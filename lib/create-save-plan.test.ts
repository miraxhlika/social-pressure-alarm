import type { Alarm } from '../types/alarm';
import { type FormFields, buildCheckpoint, getFormErrors, getSaveWarnings, getWindowError } from './create-save-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const NOW = new Date('2026-12-26T10:20:00.000Z');
const FIELDS: FormFields = {
  hour: 7,
  minute: 0,
  label: '  Wake up ',
  useCaseType: 'wake_up',
  completionMethod: 'confirm',
  proofMethod: 'walk',
  proofTagId: undefined,
  expectedQrPayload: 'left-over',
  proofCodeType: 'qr',
  checklistItems: [],
  notes: ' ',
  placeObject: '',
  soundId: undefined,
  attention: 'alarm',
  stillUpMinutes: undefined,
  repeatSchedule: 'weekdays',
  repeatDays: [1, 3, 5],
  gracePeriodSeconds: 600,
  socialSettings: undefined,
};
const SAVED = {
  didRefuseSteps: false,
  isExactTimingOff: false,
  isNothingSet: false,
  isRinging: true,
  omittedKinds: [],
  reach: 'alarm',
} as const;

Deno.test('the window has a minimum, which is longer for an alarm', () => {
  assertEquals(getWindowError(15, 'reminder'), undefined);
  assertEquals(getWindowError(300, 'alarm'), undefined);
  assertEquals(typeof getWindowError(14, 'reminder'), 'string');
  assertEquals(typeof getWindowError(299, 'alarm'), 'string');
  assertEquals(typeof getWindowError(NaN, 'reminder'), 'string');
});

Deno.test('only what is wrong is listed', () => {
  const form = { attention: 'reminder', label: 'Gym', scheduleError: undefined, windowSeconds: 300 } as const;
  assertEquals(getFormErrors(form), {});
  assertEquals(
    Object.keys(getFormErrors({ ...form, isCodeMissing: true, label: ' ', scheduleError: 'Past.', windowSeconds: 1 })),
    ['label', 'expectedQrPayload', 'gracePeriodSeconds', 'schedule']
  );
});

Deno.test('a new checkpoint is tidied up and starts at revision one', () => {
  const alarm = buildCheckpoint(FIELDS, { edited: null, id: 'new', now: NOW });
  assertEquals(alarm.label, 'Wake up');
  // Older versions show the place, so it always has one.
  assertEquals(alarm.placeObject, 'Wake up');
  assertEquals(alarm.notes, undefined);
  assertEquals(alarm.checklistItems, undefined);
  assertEquals([alarm.expectedQrPayload, alarm.proofCodeType], ['', undefined]);
  assertEquals(alarm.repeatDays, undefined);
  assertEquals([alarm.scheduleRevision, alarm.createdAt, alarm.isActive], [1, NOW.toISOString(), true]);
});

Deno.test('a code and custom days are kept when they are used', () => {
  const alarm = buildCheckpoint(
    { ...FIELDS, completionMethod: 'scan', expectedQrPayload: ' abc ', repeatSchedule: 'custom' },
    { edited: null, id: 'new', now: NOW }
  );
  assertEquals([alarm.expectedQrPayload, alarm.proofCodeType, alarm.repeatDays], ['abc', 'qr', [1, 3, 5]]);
});

Deno.test('an edit keeps when it was made and moves the revision on', () => {
  const edited = { scheduleRevision: 4, createdAt: '2025-01-01T00:00:00.000Z', lastOutcome: 'missed' } as Alarm;
  const alarm = buildCheckpoint(FIELDS, { edited, id: 'old', now: NOW });
  assertEquals([alarm.scheduleRevision, alarm.createdAt, alarm.lastOutcome], [5, edited.createdAt, undefined]);
});

Deno.test('nothing is said about a checkpoint that was saved as asked', () => {
  assertEquals(getSaveWarnings(SAVED), []);
  assertEquals(getSaveWarnings({ ...SAVED, isRinging: false, reach: 'reminder' }), []);
});

Deno.test('everything that turned out differently is said once', () => {
  assertEquals(getSaveWarnings({ ...SAVED, isRinging: false }), [
    'The alarm couldn’t be set, so this comes as a normal notification for now.',
  ]);
  assertEquals(getSaveWarnings({ ...SAVED, isNothingSet: true, isRinging: false })[0].includes('nothing can reach you'), true);
  assertEquals(getSaveWarnings({ ...SAVED, omittedKinds: ['urgency', 'readiness'] }), [
    'Your phone’s notification limit is reached, so this checkpoint has no last call or evening prep.',
  ]);
  assertEquals(
    getSaveWarnings({ ...SAVED, didRefuseSteps: true, isExactTimingOff: true, omittedKinds: ['ring'] }).length,
    3
  );
});
