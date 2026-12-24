import type { AlarmDefinition } from '../types/alarm.ts';
import { mergeAlarmDefinitions } from './alarm-merge.ts';
import {
  type AlarmSyncState,
  createChangeLog,
  createTurnQueue,
  getChangedAlarmIds,
  ignoreOutdatedRows,
  settleUpload,
} from './local-changes-plan.ts';
import { waitAtMost } from './social/connection-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const EARLIER = '2026-12-20T07:00:00.000Z';
const NOW = '2026-12-20T08:00:00.000Z';
const LATER = '2026-12-20T09:00:00.000Z';

function createAlarm(id: string, updatedAt = EARLIER, label = id): AlarmDefinition {
  return {
    id,
    hour: 7,
    minute: 0,
    label,
    useCaseType: 'wake_up',
    completionMethod: 'confirm',
    expectedQrPayload: '',
    repeatSchedule: 'daily',
    timezone: 'UTC',
    scheduleRevision: 1,
    gracePeriodSeconds: 600,
    isActive: true,
    createdAt: EARLIER,
    updatedAt,
  };
}

function createSync(overrides: Partial<AlarmSyncState> = {}): AlarmSyncState {
  return { pendingUpserts: [], pendingDeletes: [], uploadedAlarmIds: [], ...overrides };
}

/** What a sync keeps when the account's list arrives after `changedIds` changed here. */
function mergeAfterChanges(
  listed: AlarmDefinition[],
  saved: AlarmDefinition[],
  sync: AlarmSyncState,
  changedIds: string[]
) {
  const { expectedAlarmIds, remoteAlarms, uploadedAlarmIds } = ignoreOutdatedRows(listed, sync, new Set(changedIds));
  const merged = mergeAlarmDefinitions(remoteAlarms, saved, [], expectedAlarmIds);

  return {
    labels: merged.alarms.map((alarm) => alarm.label).sort(),
    toUpload: [...merged.dirtyAlarmIds],
    uploadedAlarmIds: uploadedAlarmIds.sort(),
  };
}

Deno.test('changes take turns, so each one builds on the one before', async () => {
  const runInTurn = createTurnQueue();
  let saved = 0;
  const addOne = () =>
    runInTurn(async () => {
      const read = saved;
      await wait(1);
      saved = read + 1;
      return saved;
    });

  assertEquals(await Promise.all([addOne(), addOne(), addOne()]), [1, 2, 3]);
});

Deno.test('a change that fails reports it and does not hold up the next', async () => {
  const runInTurn = createTurnQueue();
  const failed = runInTurn(() => Promise.reject(new Error('Disk full.'))).catch((error: Error) => error.message);
  const next = runInTurn(() => Promise.resolve('saved'));

  assertEquals(await Promise.all([failed, next]), ['Disk full.', 'saved']);
});

Deno.test('the change log tells what changed after a moment, whatever the clocks say', () => {
  const log = createChangeLog();
  log.note(['before', 'both']);
  const mark = log.mark();
  log.note(['both', 'after']);

  assertEquals([...log.since(mark)].sort(), ['after', 'both']);
  assertEquals([...log.since(log.mark())], []);
});

Deno.test('added, edited and removed checkpoints count as changed, untouched ones do not', () => {
  const before = [createAlarm('same'), createAlarm('edited'), createAlarm('removed')];
  const after = [createAlarm('same'), createAlarm('edited', NOW), createAlarm('added')];

  assertEquals(getChangedAlarmIds(before, after).sort(), ['added', 'edited', 'removed']);
});

Deno.test('a check-in or edit during a sync wins, even when the server clock runs ahead', () => {
  const listed = [createAlarm('a', LATER, 'old')];
  const saved = [createAlarm('a', NOW, 'new')];
  const sync = createSync({ uploadedAlarmIds: ['a'] });

  assertEquals(mergeAfterChanges(listed, saved, sync, ['a']), {
    labels: ['new'],
    toUpload: ['a'],
    uploadedAlarmIds: ['a'],
  });
  // Without a change here, the newer version from another phone wins.
  assertEquals(mergeAfterChanges(listed, saved, sync, []).labels, ['old']);
});

Deno.test('a checkpoint created and uploaded during a sync is not taken for one deleted elsewhere', () => {
  const saved = [createAlarm('a'), createAlarm('new', NOW)];
  const sync = createSync({ uploadedAlarmIds: ['a', 'new'] });

  assertEquals(mergeAfterChanges([createAlarm('a')], saved, sync, ['new']).labels, ['a', 'new']);
  assertEquals(mergeAfterChanges([createAlarm('a')], saved, sync, []).labels, ['a']);
});

Deno.test('a checkpoint deleted during a sync does not come back', () => {
  const listed = [createAlarm('a'), createAlarm('b')];

  // Whether its delete has reached the account by now or not.
  assertEquals(mergeAfterChanges(listed, [createAlarm('a')], createSync(), ['b']).labels, ['a']);
  assertEquals(mergeAfterChanges(listed, [createAlarm('a')], createSync({ pendingDeletes: ['b'] }), []).labels, ['a']);
});

Deno.test('an upload marks what it sent and leaves other work pending', () => {
  const sync = createSync({ pendingUpserts: ['a', 'b'], pendingDeletes: ['c'] });

  assertEquals(settleUpload(sync, ['a'], new Set(), new Set(['a', 'b'])), {
    pendingUpserts: ['b'],
    pendingDeletes: ['c'],
    uploadedAlarmIds: ['a'],
  });
});

Deno.test('what changed or was deleted during an upload is sent again', () => {
  const sync = createSync({ pendingUpserts: ['edited'] });

  assertEquals(settleUpload(sync, ['edited', 'deleted'], new Set(['edited', 'deleted']), new Set(['edited'])), {
    pendingUpserts: ['edited'],
    pendingDeletes: ['deleted'],
    uploadedAlarmIds: ['edited'],
  });
});

Deno.test('an upload that outlasts the wait still settles from what is saved by then', async () => {
  const log = createChangeLog();
  const localIds = new Set(['a', 'b']);
  let sync = createSync({ pendingUpserts: ['a', 'b'] });
  const mark = log.mark();
  const upload = wait(20).then(() => {
    sync = settleUpload(sync, ['a', 'b'], log.since(mark), localIds);
  });

  const isInTime = await waitAtMost(upload, 1).then(() => true, () => false);
  log.note(['b']);
  assertEquals([isInTime, sync.pendingUpserts], [false, ['a', 'b']]);

  await upload;
  assertEquals(sync.pendingUpserts, ['b']);
});
