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

Deno.test('switching the question after a check-in off wins over an older choice, and a missing one does not', () => {
  const newer = { updatedAt: '2026-12-02T00:00:00.000Z' };
  const merge = (remote: Partial<AlarmDefinition>, local: Partial<AlarmDefinition>) => {
    const { alarms, dirtyAlarmIds } = mergeAlarmDefinitions(
      [createAlarm('wake', remote)],
      [createAlarm('wake', local)],
      []
    );
    return [alarms[0].stillUpMinutes, dirtyAlarmIds.size];
  };

  // Off, chosen now on either side.
  assertEquals(merge({ stillUpMinutes: 10 }, { ...newer, stillUpMinutes: 0 }), [0, 1]);
  assertEquals(merge({ ...newer, stillUpMinutes: 0 }, { stillUpMinutes: 10 }), [0, 0]);
  // An older version saved it later, and doesn't know the choice.
  assertEquals(merge({ stillUpMinutes: 10 }, newer), [10, 1]);
  assertEquals(merge(newer, { stillUpMinutes: 10 }), [10, 1]);
  assertEquals(merge(newer, { stillUpMinutes: 0 }), [0, 1]);
  assertEquals(merge({}, {}), [undefined, 0]);
});

Deno.test('a copy that misses both choices gets both back', () => {
  const [merged] = mergeAlarmDefinitions(
    [createAlarm('wake', { updatedAt: '2026-12-02T00:00:00.000Z' })],
    [createAlarm('wake', { attention: 'alarm', stillUpMinutes: 5 })],
    []
  ).alarms;
  assertEquals([merged.attention, merged.stillUpMinutes], ['alarm', 5]);
});

Deno.test('a copy from an older version keeps the walk, and a real change replaces it', () => {
  const TAG = `tag1:${'a1'.repeat(32)}`;
  const newer = { updatedAt: '2026-12-13T00:00:00.000Z' };
  const merge = (remote: Partial<AlarmDefinition>, local: Partial<AlarmDefinition>) => {
    const { alarms, dirtyAlarmIds } = mergeAlarmDefinitions([createAlarm('wake', remote)], [createAlarm('wake', local)], []);
    return [alarms[0].proofMethod, alarms[0].proofTagId, dirtyAlarmIds.size];
  };

  assertEquals(merge({ proofMethod: 'walk' }, newer), ['walk', undefined, 1]);
  assertEquals(merge({ ...newer, proofMethod: undefined }, { proofMethod: 'tag', proofTagId: TAG }), ['tag', TAG, 1]);
  assertEquals(merge({ proofMethod: 'walk' }, { ...newer, proofMethod: 'confirm' }), ['confirm', undefined, 1]);
  // The tag goes with its method, never on its own.
  assertEquals(merge({ proofMethod: 'tag', proofTagId: TAG }, { ...newer, proofMethod: 'walk' }), ['walk', undefined, 1]);
  assertEquals(merge({ ...newer, proofMethod: 'confirm' }, { proofMethod: 'walk' }), ['confirm', undefined, 0]);
});
