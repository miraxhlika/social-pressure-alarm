import type { AlarmStore, FailureHistoryEntry, SuccessHistoryEntry } from '../types/alarm.ts';
import { getPeriodReliability, getWeeklyCompletionStats } from './progress.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

// Sunday 13 December 2026 to the next Sunday.
const thisWeek = { start: new Date('2026-12-13T00:00:00.000Z'), end: new Date('2026-12-20T00:00:00.000Z') };
const now = new Date('2026-12-15T12:00:00.000Z').getTime();

const clear = (day: string): SuccessHistoryEntry => ({
  alarmId: 'pills',
  label: 'Pills',
  scheduledFor: `${day}T08:00:00.000Z`,
  confirmedAt: `${day}T08:00:30.000Z`,
  timeToScanSeconds: 30,
  gracePeriodSeconds: 600,
});
const miss = (day: string, gracedAt?: string): FailureHistoryEntry => ({
  alarmId: 'pills',
  label: 'Pills',
  scheduledFor: `${day}T08:00:00.000Z`,
  failedAt: `${day}T08:10:00.000Z`,
  gracedAt,
});

function createStore(history: Pick<AlarmStore, 'successHistory' | 'failureHistory'>): AlarmStore {
  return {
    alarms: [
      {
        id: 'pills',
        hour: 8,
        minute: 0,
        label: 'Pills',
        useCaseType: 'medication',
        completionMethod: 'confirm',
        expectedQrPayload: '',
        repeatSchedule: 'daily',
        timezone: 'UTC',
        scheduleRevision: 1,
        gracePeriodSeconds: 600,
        isActive: true,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    lifetimeAlarmCreations: 1,
    currentStreak: 0,
    longestStreak: 0,
    checkpointPresets: [],
    gracePasses: 0,
    ...history,
  };
}

Deno.test("last week's miss does not flag a category that is at 100% this week", () => {
  const reliability = getPeriodReliability(
    createStore({
      successHistory: [clear('2026-12-15'), clear('2026-12-14'), clear('2026-12-13'), clear('2026-12-12')],
      failureHistory: [miss('2026-12-11')],
    }),
    thisWeek
  );

  assertEquals(reliability.stats.completionRate, 100);
  assertEquals(reliability.useCases.map((entry) => [entry.label, entry.completionRate]), [['Medication', 100]]);
  assertEquals(reliability.recoveryUseCase, null);
});

Deno.test('a miss this week is the same number in the rate, the category and the insight', () => {
  const { stats, useCases, recoveryUseCase } = getPeriodReliability(
    createStore({
      successHistory: [clear('2026-12-15'), clear('2026-12-14'), clear('2026-12-13')],
      failureHistory: [miss('2026-12-16')],
    }),
    thisWeek
  );

  assertEquals([stats.failures, stats.attempts, stats.completionRate], [1, 4, 75]);
  assertEquals([useCases[0].failures, useCases[0].attempts, useCases[0].completionRate], [1, 4, 75]);
  assertEquals([recoveryUseCase?.failures, recoveryUseCase?.attempts], [1, 4]);
});

Deno.test('a miss forgiven by a Grace Pass does not count as missed', () => {
  const store = createStore({
    successHistory: [clear('2026-12-15'), clear('2026-12-13')],
    failureHistory: [miss('2026-12-14', '2026-12-14T09:00:00.000Z')],
  });
  const { stats, recoveryUseCase } = getPeriodReliability(store, thisWeek);
  const rolling = getWeeklyCompletionStats(store, now);

  assertEquals([stats.failures, stats.attempts, stats.completionRate], [0, 2, 100]);
  assertEquals(recoveryUseCase, null);
  assertEquals([rolling.failures, rolling.attempts, rolling.completionRate], [0, 2, 100]);
});
