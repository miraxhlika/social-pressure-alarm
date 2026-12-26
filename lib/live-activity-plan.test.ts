import type { Alarm } from '../types/alarm';
import {
  LIVE_ACTIVITY_LEAD_MS,
  buildCheckpointActivityPayload,
  buildCheckpointDeepLink,
  getCheckpointActivityBadge,
  getCheckpointActivityPayloadKey,
  getCheckpointActivityPhase,
  selectLiveActivityAlarm,
} from './live-activity-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const NOW = Date.UTC(2026, 10, 29, 7, 0, 0);
const MINUTE = 60 * 1000;

function makeAlarm(overrides: Partial<Alarm> = {}): Alarm {
  return {
    id: 'alarm-1',
    hour: 7,
    minute: 0,
    label: 'Take morning meds',
    useCaseType: 'medication',
    completionMethod: 'confirm',
    expectedQrPayload: '',
    repeatSchedule: 'daily',
    timezone: 'UTC',
    scheduleRevision: 1,
    gracePeriodSeconds: 300,
    isActive: true,
    createdAt: new Date(NOW - 7 * 24 * 60 * MINUTE).toISOString(),
    scheduledFor: new Date(NOW).toISOString(),
    ...overrides,
  };
}

Deno.test('phase is live inside the grace window and upcoming within the lead time', () => {
  const alarm = makeAlarm();

  assertEquals(getCheckpointActivityPhase(alarm, NOW - LIVE_ACTIVITY_LEAD_MS - 1), null);
  assertEquals(getCheckpointActivityPhase(alarm, NOW - LIVE_ACTIVITY_LEAD_MS), 'upcoming');
  assertEquals(getCheckpointActivityPhase(alarm, NOW - 1), 'upcoming');
  assertEquals(getCheckpointActivityPhase(alarm, NOW), 'live');
  assertEquals(getCheckpointActivityPhase(alarm, NOW + 300 * 1000), 'live');
  assertEquals(getCheckpointActivityPhase(alarm, NOW + 300 * 1000 + 1), null);
});

Deno.test('paused, unscheduled, and invalid checkpoints never show an activity', () => {
  assertEquals(getCheckpointActivityPhase(makeAlarm({ isActive: false }), NOW), null);
  assertEquals(getCheckpointActivityPhase(makeAlarm({ scheduledFor: undefined }), NOW), null);
  assertEquals(getCheckpointActivityPhase(makeAlarm({ scheduledFor: 'not-a-date' }), NOW), null);
});

Deno.test('a ringing checkpoint wins over an upcoming one, then the earliest wins', () => {
  const upcomingSoon = makeAlarm({ id: 'soon', scheduledFor: new Date(NOW + 2 * MINUTE).toISOString() });
  const ringingLate = makeAlarm({ id: 'late', scheduledFor: new Date(NOW - 1 * MINUTE).toISOString() });
  const ringingEarly = makeAlarm({ id: 'early', scheduledFor: new Date(NOW - 3 * MINUTE).toISOString() });
  const farAway = makeAlarm({ id: 'far', scheduledFor: new Date(NOW + 60 * MINUTE).toISOString() });

  assertEquals(selectLiveActivityAlarm([upcomingSoon, ringingLate, ringingEarly], NOW)?.alarm.id, 'early');
  assertEquals(selectLiveActivityAlarm([upcomingSoon, ringingLate], NOW)?.phase, 'live');
  assertEquals(selectLiveActivityAlarm([farAway, upcomingSoon], NOW)?.alarm.id, 'soon');
  assertEquals(selectLiveActivityAlarm([farAway], NOW), null);
  assertEquals(selectLiveActivityAlarm([], NOW), null);
});

Deno.test('badge reflects how the checkpoint is completed', () => {
  assertEquals(getCheckpointActivityBadge(makeAlarm()), { kind: 'confirm', label: 'Open to check in' });
  assertEquals(getCheckpointActivityBadge(makeAlarm({ completionMethod: 'scan', proofCodeType: 'qr' })), {
    kind: 'scan',
    label: 'QR Scan',
  });
  assertEquals(getCheckpointActivityBadge(makeAlarm({ completionMethod: 'scan', proofCodeType: 'barcode' })), {
    kind: 'scan',
    label: 'Barcode Scan',
  });
  assertEquals(
    getCheckpointActivityBadge(
      makeAlarm({ completionMethod: 'scan', checklistItems: [{ id: 'a', label: 'Pills' }] })
    ),
    { kind: 'checklist', label: 'Checklist' }
  );
  assertEquals(getCheckpointActivityBadge(makeAlarm({ proofMethod: 'walk' })), { kind: 'confirm', label: 'Walk 30 steps' });
  assertEquals(getCheckpointActivityBadge(makeAlarm({ proofMethod: 'tag', proofTagId: 'tag1:a1' })), {
    kind: 'confirm',
    label: 'Tap your tag',
  });

  const checklistItems = [{ id: 'a', label: 'Drink water' }];
  assertEquals(getCheckpointActivityBadge(makeAlarm({ proofMethod: 'walk', checklistItems })), {
    kind: 'confirm',
    label: 'Walk 30 steps and checklist',
  });
  assertEquals(
    getCheckpointActivityBadge(makeAlarm({ proofMethod: 'tag', proofTagId: 'tag1:a1', checklistItems })),
    { kind: 'confirm', label: 'Tap your tag and checklist' }
  );
});

Deno.test('the deep link opens /ringing for the checkpoint', () => {
  assertEquals(buildCheckpointDeepLink('abc 123'), 'socialpressurealarm://ringing?alarmId=abc%20123');
});

Deno.test('payload carries the window, place hint, and links', () => {
  const payload = buildCheckpointActivityPayload(
    makeAlarm({ placeObject: '  Bathroom cabinet ', label: '  ' })
  );

  assertEquals(payload, {
    alarmId: 'alarm-1',
    title: 'Checkpoint',
    badgeKind: 'confirm',
    badgeLabel: 'Open to check in',
    placeHint: 'Bathroom cabinet',
    firesAtMs: NOW,
    deadlineMs: NOW + 300 * 1000,
    ringingUrl: 'socialpressurealarm://ringing?alarmId=alarm-1',
  });
  assertEquals(buildCheckpointActivityPayload(makeAlarm({ scheduledFor: undefined })), null);
});

Deno.test('payload key changes with phase so the stale date advances', () => {
  const payload = buildCheckpointActivityPayload(makeAlarm())!;

  if (getCheckpointActivityPayloadKey(payload, 'upcoming') === getCheckpointActivityPayloadKey(payload, 'live')) {
    throw new Error('Expected the phase to change the payload key');
  }
});

Deno.test('app and widget compile identical CheckpointActivityAttributes', () => {
  const moduleCopy = Deno.readTextFileSync(
    new URL('../modules/checkpoint-live-activity/ios/CheckpointActivityAttributes.swift', import.meta.url)
  );
  const widgetCopy = Deno.readTextFileSync(
    new URL('../targets/checkpoint-live-activity/CheckpointActivityAttributes.swift', import.meta.url)
  );

  if (moduleCopy !== widgetCopy) {
    throw new Error('CheckpointActivityAttributes.swift differs between the module and the widget target');
  }
});

function readSwift(path: string) {
  return Deno.readTextFileSync(new URL(`../${path}`, import.meta.url));
}

const MODULE_SWIFT = 'modules/checkpoint-live-activity/ios/CheckpointLiveActivityModule.swift';
const WIDGET_SWIFT = 'targets/checkpoint-live-activity/CheckpointLiveActivityWidget.swift';

Deno.test('the Lock Screen never asks for a hold, which only works in the app', () => {
  for (const path of [
    MODULE_SWIFT,
    WIDGET_SWIFT,
    'modules/checkpoint-live-activity/ios/CheckpointActivityAttributes.swift',
    'targets/checkpoint-live-activity/CheckpointActivityAttributes.swift',
  ]) {
    assertEquals([path, readSwift(path).includes('Hold to confirm')], [path, false]);
  }
});

Deno.test('the caption stays true when the card is not redrawn at the deadline', () => {
  assertEquals(readSwift(WIDGET_SWIFT).includes('Check in by \\(state.deadline'), false);
});

Deno.test('the module and the widget agree on how soon iOS can redraw the card', () => {
  const moduleRule = readSwift(MODULE_SWIFT).match(/firesAt\.timeIntervalSince\(Date\(\)\) > ([\d* ]+) \?/)?.[1];
  const widgetRule = readSwift(WIDGET_SWIFT).match(/minimumStaleDelay: TimeInterval = ([\d* ]+)\n/)?.[1];

  assertEquals(moduleRule, '2 * 60');
  assertEquals(widgetRule, moduleRule);
});
