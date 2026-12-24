import type { AlarmDefinition } from '../types/alarm';

/**
 * Keeps what the person does on this phone when a sync is running at the same time.
 * No React Native imports so Deno can test it.
 */

/** Runs tasks one after another. One that fails doesn't hold up the next. */
export function createTurnQueue() {
  let lastTask: Promise<unknown> = Promise.resolve();

  return function runInTurn<T>(task: () => Promise<T>): Promise<T> {
    const nextTask = lastTask.then(task);
    lastTask = nextTask.catch(() => null);
    return nextTask;
  };
}

/** Remembers the order of changes, because the phone's clock and the server's can disagree. */
export function createChangeLog() {
  let count = 0;
  const lastChangeById = new Map<string, number>();

  return {
    mark: () => count,
    note(alarmIds: Iterable<string>) {
      count += 1;
      for (const alarmId of alarmIds) {
        lastChangeById.set(alarmId, count);
      }
    },
    since: (mark: number) =>
      new Set([...lastChangeById].filter(([, change]) => change > mark).map(([alarmId]) => alarmId)),
  };
}

type AlarmVersion = Pick<AlarmDefinition, 'id' | 'updatedAt'>;

/** Checkpoints that were added, changed or removed. */
export function getChangedAlarmIds(before: readonly AlarmVersion[], after: readonly AlarmVersion[]) {
  const versionById = new Map(before.map((alarm) => [alarm.id, alarm.updatedAt]));
  const remainingIds = new Set(after.map((alarm) => alarm.id));

  return [
    ...after
      .filter((alarm) => !versionById.has(alarm.id) || versionById.get(alarm.id) !== alarm.updatedAt)
      .map((alarm) => alarm.id),
    ...before.filter((alarm) => !remainingIds.has(alarm.id)).map((alarm) => alarm.id),
  ];
}

export type AlarmSyncState = {
  pendingUpserts: string[];
  pendingDeletes: string[];
  uploadedAlarmIds: string[];
};

/**
 * The account's list may have been read before a checkpoint changed here, so it says nothing about
 * the ones in `changedIds`: this phone's version, or its absence, is the one to keep.
 */
export function ignoreOutdatedRows<T extends { id: string }>(
  listedAlarms: readonly T[],
  sync: AlarmSyncState,
  changedIds: ReadonlySet<string>
) {
  const remoteAlarms = listedAlarms.filter(
    (alarm) => !changedIds.has(alarm.id) && !sync.pendingDeletes.includes(alarm.id)
  );

  return {
    remoteAlarms,
    /** Missing from the account means deleted on another phone for these only. */
    expectedAlarmIds: new Set(sync.uploadedAlarmIds.filter((alarmId) => !changedIds.has(alarmId))),
    uploadedAlarmIds: [
      ...remoteAlarms.map((alarm) => alarm.id),
      ...sync.uploadedAlarmIds.filter((alarmId) => changedIds.has(alarmId)),
    ],
  };
}

/**
 * After an upload. The account may now hold an old version of a checkpoint that changed or was
 * deleted here in the meantime, so that change is sent again.
 */
export function settleUpload<T extends AlarmSyncState>(
  sync: T,
  sentIds: readonly string[],
  changedIds: ReadonlySet<string>,
  localIds: ReadonlySet<string>
): T {
  const outdatedIds = sentIds.filter((alarmId) => changedIds.has(alarmId));
  const keptIds = sentIds.filter((alarmId) => localIds.has(alarmId));

  return {
    ...sync,
    pendingUpserts: [
      ...new Set([
        ...sync.pendingUpserts.filter((alarmId) => !sentIds.includes(alarmId)),
        ...outdatedIds.filter((alarmId) => localIds.has(alarmId)),
      ]),
    ],
    pendingDeletes: [
      ...new Set([...sync.pendingDeletes, ...outdatedIds.filter((alarmId) => !localIds.has(alarmId))]),
    ],
    uploadedAlarmIds: [...new Set([...sync.uploadedAlarmIds, ...keptIds])],
  };
}
