import { getAlarmById, moveNextRun, readLocalAlarmStore } from '@/lib/alarms';
import {
  applySuggestionToAlarm,
  MissReason,
  MissReasonRecord,
  MissSuggestion,
  normalizeMissReasons,
  removeMissReason,
  setMissReason,
  settleMissReasons,
} from '@/lib/miss-reasons-plan';
import { readScopedStorageValue, removeScopedStorageValue, writeScopedStorageValue } from '@/lib/storage';

/** Kept on this phone only: never synced, shared with a circle or sent to analytics. */
const MISS_REASONS_STORAGE_KEY = 'social-pressure-alarm/miss-reasons';

export async function readMissReasons(): Promise<MissReasonRecord[]> {
  try {
    const { value } = await readScopedStorageValue(MISS_REASONS_STORAGE_KEY);
    return normalizeMissReasons(value ? JSON.parse(value) : null);
  } catch {
    return [];
  }
}

async function writeMissReasons(records: MissReasonRecord[]) {
  await writeScopedStorageValue(MISS_REASONS_STORAGE_KEY, JSON.stringify(records));
  return records;
}

/** Pass null to take a reason back. */
export async function saveMissReason(alarmId: string, missKey: string, reason: MissReason | null) {
  const records = await readMissReasons();

  return writeMissReasons(
    reason
      ? setMissReason(records, { alarmId, at: new Date().toISOString(), missKey, reason })
      : removeMissReason(records, missKey)
  );
}

export async function settleMissSuggestion(alarmId: string) {
  return writeMissReasons(settleMissReasons(await readMissReasons(), alarmId));
}

export async function applyMissSuggestion(alarmId: string, suggestion: MissSuggestion) {
  if (suggestion.kind === 'turn_on_last_call') {
    const { readNotificationPreferences, syncNotificationStrategyAsync } = await import('@/lib/notifications');
    await syncNotificationStrategyAsync({
      ...(await readNotificationPreferences()),
      urgencyRemindersEnabled: true,
    });
  } else {
    const store = await readLocalAlarmStore();
    const alarm = store.alarms.find((candidate) => candidate.id === alarmId);
    const nextAlarm = alarm ? applySuggestionToAlarm(alarm, suggestion) : null;

    if (!nextAlarm?.scheduledFor) {
      throw new Error('This checkpoint is no longer saved on this device.');
    }

    await moveNextRun(nextAlarm, nextAlarm.scheduledFor);
  }

  await settleMissSuggestion(alarmId);
  return getAlarmById(alarmId);
}

export async function clearMissReasons() {
  await removeScopedStorageValue(MISS_REASONS_STORAGE_KEY);
}
