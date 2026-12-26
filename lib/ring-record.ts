import { getDeviceTimezone } from '@/lib/alarm-schedule';
import { clearRingLog, readRingLog } from '@/lib/checkpoint-alarm';
import { createTurnQueue } from '@/lib/local-changes-plan';
import {
  normalizeRingRecord,
  planRings,
  refuseRing,
  settleRings,
  stopExpecting,
  type RefusedRing,
  type Ring,
  type RingContext,
  type RingExpectation,
  type RingRecord,
} from '@/lib/ring-record-plan';
import { normalizeRingEvents } from '@/lib/ring-test-plan';
import {
  getActiveStorageScope,
  readDeviceStorageValue,
  readScopedStorageValueForScope,
  removeScopedStorageValueForScope,
  writeDeviceStorageValue,
  writeScopedStorageValueForScope,
} from '@/lib/storage';

export type { RingExpectation };

/** Kept on this phone only: never synced or shared with a circle. */
const RING_RECORD_STORAGE_KEY = 'social-pressure-alarm/ring-record';
/** Whose checkpoints iOS holds. */
const RING_OWNER_STORAGE_KEY = 'social-pressure-alarm/ring-record-owner';

const runInTurn = createTurnQueue();

async function readRecord(scope: string) {
  const { value } = await readScopedStorageValueForScope(RING_RECORD_STORAGE_KEY, scope);

  try {
    return { value, record: normalizeRingRecord(JSON.parse(value ?? 'null')) };
  } catch {
    return { value, record: normalizeRingRecord(null) };
  }
}

async function changeRecord(
  scope: string,
  context: RingContext,
  change: (record: RingRecord, context: RingContext) => RingRecord
) {
  const { value, record } = await readRecord(scope);
  const nextRecord = change(record, context);
  const isEmpty = nextRecord.plans.length + nextRecord.refusals.length + nextRecord.rings.length === 0;
  const nextValue = JSON.stringify(nextRecord);

  // Most people have no alarms, so nothing is saved for them.
  if (nextValue !== value && !(isEmpty && value === null)) {
    await writeScopedStorageValueForScope(RING_RECORD_STORAGE_KEY, scope, nextValue);
  }

  return nextRecord;
}

/** One at a time, because each call reads, changes and saves the whole record. */
function updateRecord(change: (record: RingRecord, context: RingContext) => RingRecord) {
  return runInTurn(async () => {
    const scope = await getActiveStorageScope();
    const context: RingContext = {
      events: normalizeRingEvents(readRingLog()),
      now: Date.now(),
      timezone: getDeviceTimezone(),
    };
    const previousScope = await readDeviceStorageValue(RING_OWNER_STORAGE_KEY);

    if (previousScope !== scope) {
      // Someone signed in or out. The phone stops ringing for the other
      // account, so its days away must not look like alarms that didn't ring.
      if (previousScope !== null) {
        await changeRecord(previousScope, context, (record, now) =>
          stopExpecting(record, record.plans.map((plan) => plan.alarmId), now)
        );
      }
      await writeDeviceStorageValue(RING_OWNER_STORAGE_KEY, scope);
    }

    return changeRecord(scope, context, change);
  });
}

/** Keeping the record must never stop an alarm from being set or ended. */
async function keepRecord(change: (record: RingRecord, context: RingContext) => RingRecord) {
  try {
    await updateRecord(change);
  } catch (error) {
    if (__DEV__) {
      console.warn('[ring-record] The ring record could not be saved', error);
    }
  }
}

/** Settles what was due under the old plan, then remembers this one. */
export async function recordRingPlan(expectation: RingExpectation): Promise<void> {
  await keepRecord((record, context) => planRings(record, expectation, context));
}

/** Settles what was due, then expects nothing more from this checkpoint. */
export async function recordRingsRemoved(alarmIds: readonly string[]): Promise<void> {
  await keepRecord((record, context) => stopExpecting(record, alarmIds, context));
}

/** iOS refused to set the ring due at `dueAtMs`. Leave that ring out of the plan. */
export async function recordRingRefused(refused: RefusedRing): Promise<void> {
  await keepRecord((record, context) => refuseRing(record, refused, context));
}

/** Compares what was due with what the native log saw. Safe to call often. */
export async function settleRingRecord(): Promise<void> {
  await keepRecord(settleRings);
}

/** Every ring that is kept, oldest first, settled up to now. */
export async function readRings(): Promise<Ring[]> {
  return (await updateRecord(settleRings)).rings;
}

/** Forgets the rings of these accounts, or of whoever is using the app, and what the phone logged. */
export async function clearRingRecord(scopes?: readonly string[]) {
  await runInTurn(async () => {
    for (const scope of scopes ?? [await getActiveStorageScope()]) {
      await removeScopedStorageValueForScope(RING_RECORD_STORAGE_KEY, scope);
    }
    clearRingLog();
  });
}
