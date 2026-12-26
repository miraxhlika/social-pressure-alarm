import { type AlarmTestResult, normalizeAlarmTestResult } from '@/lib/alarm-test-plan';
import { readScopedStorageValue, removeScopedStorageValue, writeScopedStorageValue } from '@/lib/storage';

/** The last answer to "Did you hear it?". Kept on this phone only. */
const ALARM_TEST_STORAGE_KEY = 'social-pressure-alarm/alarm-test';

export async function readAlarmTestResult(): Promise<AlarmTestResult | null> {
  try {
    const { value } = await readScopedStorageValue(ALARM_TEST_STORAGE_KEY);
    return normalizeAlarmTestResult(JSON.parse(value ?? 'null'));
  } catch {
    return null;
  }
}

export async function saveAlarmTestResult(result: AlarmTestResult) {
  await writeScopedStorageValue(ALARM_TEST_STORAGE_KEY, JSON.stringify(result));
}

export async function clearAlarmTestResult() {
  await removeScopedStorageValue(ALARM_TEST_STORAGE_KEY);
}
