import { getUseCaseLabel } from './checkpoint-templates';
import {
  getCountedMisses,
  getFailureOccurrenceTimestamp,
  getSuccessOccurrenceTimestamp,
  wasClearedEarly,
} from './alarm-history';
import type { AlarmOutcome, AlarmStore, UseCaseType } from '../types/alarm';

const WEEK_IN_MS = 7 * 24 * 60 * 60 * 1000;

export type WeeklyCompletionStats = {
  attempts: number;
  successes: number;
  failures: number;
  completionRate: number;
  averageTimeToClearSeconds: number | null;
  fastestClearSeconds: number | null;
};

export type UseCaseReliability = {
  useCaseType: UseCaseType;
  label: string;
  attempts: number;
  successes: number;
  failures: number;
  completionRate: number;
  averageTimeToClearSeconds: number | null;
  fastestClearSeconds: number | null;
  lastOutcome: AlarmOutcome | null;
  lastResolvedAt: string | null;
};

/** A span of time, start included and end not. */
export type ProgressPeriod = {
  start: Date;
  end: Date;
};

export type PeriodReliability = {
  stats: WeeklyCompletionStats;
  useCases: UseCaseReliability[];
  strongestUseCase: UseCaseReliability | null;
  recoveryUseCase: UseCaseReliability | null;
};

type AttemptRecord = {
  alarmId: string;
  label: string;
  outcome: AlarmOutcome;
  resolvedAt: string;
  timeToScanSeconds: number | null;
  gracePeriodSeconds: number | null;
  useCaseType: UseCaseType;
};

function roundAverage(values: number[]) {
  if (values.length === 0) {
    return null;
  }

  const sum = values.reduce((total, value) => total + value, 0);
  return Math.round(sum / values.length);
}

function getUseCaseTypesByAlarmId(store: AlarmStore) {
  return new Map(store.alarms.map((alarm) => [alarm.id, alarm.useCaseType]));
}

function getUseCaseTypeForAlarm(useCaseTypesByAlarmId: Map<string, UseCaseType>, alarmId: string): UseCaseType {
  return useCaseTypesByAlarmId.get(alarmId) ?? 'custom';
}

function getAttemptRecords(store: AlarmStore, isInPeriod: (occurredAt: number) => boolean): AttemptRecord[] {
  const useCaseTypesByAlarmId = getUseCaseTypesByAlarmId(store);
  const successAttempts = store.successHistory
    .filter((entry) => isInPeriod(new Date(getSuccessOccurrenceTimestamp(entry)).getTime()))
    .map<AttemptRecord>((entry) => ({
      alarmId: entry.alarmId,
      label: entry.label,
      outcome: 'confirmed',
      resolvedAt: getSuccessOccurrenceTimestamp(entry),
      timeToScanSeconds: wasClearedEarly(entry) ? null : entry.timeToScanSeconds,
      gracePeriodSeconds: entry.gracePeriodSeconds,
      useCaseType: getUseCaseTypeForAlarm(useCaseTypesByAlarmId, entry.alarmId),
    }));
  const failureAttempts = getCountedMisses(store)
    .filter((entry) => isInPeriod(new Date(getFailureOccurrenceTimestamp(entry)).getTime()))
    .map<AttemptRecord>((entry) => ({
      alarmId: entry.alarmId,
      label: entry.label,
      outcome: 'missed',
      resolvedAt: getFailureOccurrenceTimestamp(entry),
      timeToScanSeconds: null,
      gracePeriodSeconds: null,
      useCaseType: getUseCaseTypeForAlarm(useCaseTypesByAlarmId, entry.alarmId),
    }));

  return [...successAttempts, ...failureAttempts].sort(
    (left, right) => new Date(right.resolvedAt).getTime() - new Date(left.resolvedAt).getTime()
  );
}

function getWeeklyAttemptRecords(store: AlarmStore, now: number) {
  return getAttemptRecords(store, (occurredAt) => occurredAt >= now - WEEK_IN_MS);
}

function buildWeeklyCompletionStats(attempts: AttemptRecord[]): WeeklyCompletionStats {
  const successes = attempts.filter((entry) => entry.outcome === 'confirmed');
  const failures = attempts.length - successes.length;
  const clearTimes = successes
    .map((entry) => entry.timeToScanSeconds)
    .filter((value): value is number => typeof value === 'number');

  return {
    attempts: attempts.length,
    successes: successes.length,
    failures,
    completionRate: attempts.length === 0 ? 0 : Math.round((successes.length / attempts.length) * 100),
    averageTimeToClearSeconds: roundAverage(clearTimes),
    fastestClearSeconds: clearTimes.length > 0 ? Math.min(...clearTimes) : null,
  };
}

export function getWeeklyCompletionStats(store: AlarmStore, now = Date.now()): WeeklyCompletionStats {
  return buildWeeklyCompletionStats(getWeeklyAttemptRecords(store, now));
}

function buildUseCaseReliability(attempts: AttemptRecord[]): UseCaseReliability[] {
  const groupedAttempts = attempts.reduce<Record<UseCaseType, AttemptRecord[]>>((groups, entry) => {
    const existingGroup = groups[entry.useCaseType] ?? [];
    existingGroup.push(entry);
    groups[entry.useCaseType] = existingGroup;
    return groups;
  }, {} as Record<UseCaseType, AttemptRecord[]>);

  return (Object.entries(groupedAttempts) as [UseCaseType, AttemptRecord[]][])
    .map(([useCaseType, groupedEntries]) => {
      const stats = buildWeeklyCompletionStats(groupedEntries);
      const lastAttempt = groupedEntries[0] ?? null;

      return {
        useCaseType,
        label: getUseCaseLabel(useCaseType),
        attempts: stats.attempts,
        successes: stats.successes,
        failures: stats.failures,
        completionRate: stats.completionRate,
        averageTimeToClearSeconds: stats.averageTimeToClearSeconds,
        fastestClearSeconds: stats.fastestClearSeconds,
        lastOutcome: lastAttempt?.outcome ?? null,
        lastResolvedAt: lastAttempt?.resolvedAt ?? null,
      };
    })
    .sort((left, right) => {
      if (right.completionRate !== left.completionRate) {
        return right.completionRate - left.completionRate;
      }

      if (right.attempts !== left.attempts) {
        return right.attempts - left.attempts;
      }

      return left.failures - right.failures;
    });
}

function getStrongestUseCase(useCaseReliability: UseCaseReliability[]) {
  return (
    [...useCaseReliability]
      .filter((entry) => entry.successes > 0)
      .sort((left, right) => {
        if (right.completionRate !== left.completionRate) {
          return right.completionRate - left.completionRate;
        }

        if (right.successes !== left.successes) {
          return right.successes - left.successes;
        }

        return right.attempts - left.attempts;
      })[0] ?? null
  );
}

function getRecoveryUseCase(useCaseReliability: UseCaseReliability[]) {
  return (
    [...useCaseReliability]
      .filter((entry) => entry.failures > 0)
      .sort((left, right) => {
        if (right.failures !== left.failures) {
          return right.failures - left.failures;
        }

        if (left.completionRate !== right.completionRate) {
          return left.completionRate - right.completionRate;
        }

        return right.attempts - left.attempts;
      })[0] ?? null
  );
}

/**
 * Everything Progress says about the selected period. The rate, the categories and the insight all
 * come from the same attempts, so they cannot disagree.
 */
export function getPeriodReliability(store: AlarmStore, period: ProgressPeriod): PeriodReliability {
  const attempts = getAttemptRecords(
    store,
    (occurredAt) => occurredAt >= period.start.getTime() && occurredAt < period.end.getTime()
  );
  const useCases = buildUseCaseReliability(attempts);

  return {
    stats: buildWeeklyCompletionStats(attempts),
    useCases,
    strongestUseCase: getStrongestUseCase(useCases),
    recoveryUseCase: getRecoveryUseCase(useCases),
  };
}
