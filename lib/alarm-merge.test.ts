import type { AlarmDefinition } from '../types/alarm.ts';
import { mergeAlarmDefinitions } from './alarm-merge.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function createAlarm(id: string, overrides: Partial<AlarmDefinition> = {}): AlarmDefinition {
  return {
    id,
    hour: 7,
    minute: 0,
    label: id,
    useCaseType: 'wake_up',
    completionMethod: 'confirm',
    expectedQrPayload: '',
    repeatSchedule: 'daily',
    timezone: 'UTC',
    scheduleRevision: 1,
    gracePeriodSeconds: 600,
    isActive: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const getIds = (alarms: AlarmDefinition[]) => alarms.map((alarm) => alarm.id);

Deno.test('a checkpoint deleted on another phone does not come back', () => {
  const merged = mergeAlarmDefinitions(
    [createAlarm('kept')],
    [createAlarm('kept'), createAlarm('deleted')],
    [],
    new Set(['kept', 'deleted'])
  );

  assertEquals(getIds(merged.alarms), ['kept']);
  assertEquals([...merged.dirtyAlarmIds], []);
});

Deno.test('a checkpoint edited here after it was deleted elsewhere stays deleted', () => {
  const merged = mergeAlarmDefinitions(
    [],
    [createAlarm('deleted', { updatedAt: '2026-12-13T00:00:00.000Z' })],
    [],
    new Set(['deleted'])
  );

  assertEquals(getIds(merged.alarms), []);
});

Deno.test('a checkpoint that was never uploaded is kept and uploaded', () => {
  const merged = mergeAlarmDefinitions(
    [createAlarm('remote')],
    [createAlarm('created-offline')],
    [createAlarm('guest')],
    new Set(['remote'])
  );

  assertEquals(getIds(merged.alarms), ['remote', 'created-offline', 'guest']);
  assertEquals([...merged.dirtyAlarmIds], ['created-offline', 'guest']);
});

Deno.test('a replaced duplicate keeps its history on the checkpoint that remains', () => {
  const merged = mergeAlarmDefinitions(
    [createAlarm('kept', { label: 'Wake up' })],
    [createAlarm('duplicate', { label: 'Wake up' })],
    [],
    new Set(['kept', 'duplicate'])
  );

  assertEquals(getIds(merged.alarms), ['kept']);
  assertEquals(merged.alarmIdMap.get('duplicate'), 'kept');
});

Deno.test('a newer copy without a choice keeps the choice between alarm and reminder', () => {
  const newer = { updatedAt: '2026-12-02T00:00:00.000Z' };
  const merge = (local: Partial<AlarmDefinition>) =>
    mergeAlarmDefinitions([createAlarm('wake', { attention: 'alarm' })], [createAlarm('wake', local)], []).alarms[0]
      .attention;

  assertEquals(merge(newer), 'alarm');
  assertEquals(merge({ ...newer, attention: 'reminder' }), 'reminder');
  assertEquals(merge({ attention: 'reminder' }), 'alarm');

  const sent = mergeAlarmDefinitions([createAlarm('wake', newer)], [createAlarm('wake', { attention: 'alarm' })], []);
  assertEquals([sent.alarms[0].attention, [...sent.dirtyAlarmIds]], ['alarm', ['wake']]);
  // Nothing to send when both agree.
  assertEquals([...mergeAlarmDefinitions([createAlarm('wake')], [createAlarm('wake')], []).dirtyAlarmIds], []);
});
