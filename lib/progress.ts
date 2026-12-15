import { getUseCaseLabel } from './checkpoint-templates';
import {
  getCountedMisses,
  getFailureOccurrenceTimestamp,
  getSuccessOccurrenceTimestamp,
  wasClearedEarly,
} from './alarm-history';
import { getStreaksByCheckpoint } from './checkpoint-streak';
import {
  GRACE_PASS_STREAK_INTERVAL,
  MAX_BANKED_GRACE_PASSES,
  normalizeGracePassCount,
} from './grace-pass';
import type { AlarmOutcome, AlarmStore, SuccessHistoryEntry, UseCaseType } from '../types/alarm';

const WEEK_IN_MS = 7 * 24 * 60 * 60 * 1000;

const STREAK_MILESTONES = [
  {
    threshold: 3,
    title: 'Building Rhythm',
    description: '3 clears in a row.',
  },
  {
    threshold: 7,
    title: 'One Week',
    description: '7 clears in a row.',
  },
  {
    threshold: 14,
    title: 'Consistent',
    description: '14 clears in a row.',
  },
  {
    threshold: 30,
    title: 'Locked In',
    description: '30 clears in a row.',
  },
] as const;

const TITLE_LEVELS = [
  { threshold: 0, title: 'Getting Started' },
  { threshold: 3, title: 'Building Rhythm' },
  { threshold: 7, title: 'One Week' },
  { threshold: 14, title: 'Consistent' },
  { threshold: 30, title: 'Locked In' },
] as const;

export type ProgressBadge = {
  id: string;
  label: string;
  description: string;
};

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

export type MilestoneProgress = {
  currentLabel: string;
  nextLabel: string | null;
  progressRatio: number;
  remainingWins: number;
};

export {
  GRACE_PASS_STREAK_INTERVAL,
  getGracePassRecovery,
  spendGracePass,
  type GracePassRecovery,
} from './grace-pass';

export type GracePassStatus = {
  banked: number;
  /** Clears until the next pass is earned; 0 while the bank is full. */
  clearsUntilNext: number;
  /** When the banked pass was earned (ISO), if known. */
  earnedAt: string | null;
};

export function getGracePassStatus(store: AlarmStore): GracePassStatus {
  const banked = normalizeGracePassCount(store.gracePasses);
  const streaksByAlarmId = getStreaksByCheckpoint(store);
  // Any active checkpoint can earn the next pass, so count down to the closest one.
  const clearsUntilNext = store.alarms
    .filter((alarm) => alarm.isActive)
    .map((alarm) => {
      const streak = streaksByAlarmId.get(alarm.id)?.current ?? 0;
      return GRACE_PASS_STREAK_INTERVAL - (streak % GRACE_PASS_STREAK_INTERVAL);
    });

  return {
    banked,
    clearsUntilNext: banked >= MAX_BANKED_GRACE_PASSES ? 0 : Math.min(GRACE_PASS_STREAK_INTERVAL, ...clearsUntilNext),
    earnedAt: banked > 0 ? store.gracePassEarnedAt ?? null : null,
  };
}

export type ProgressSummary = {
  checkpointTitle: string;
  currentStreakMilestone: (typeof STREAK_MILESTONES)[number] | null;
  nextStreakMilestone: (typeof STREAK_MILESTONES)[number] | null;
  milestoneProgress: MilestoneProgress;
  weeklyStats: WeeklyCompletionStats;
  activeBadges: ProgressBadge[];
  recentWins: SuccessHistoryEntry[];
  latestSuccess: SuccessHistoryEntry | null;
  nextGoalCopy: string;
  gracePass: GracePassStatus;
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

function getTitleForScore(score: number) {
  return [...TITLE_LEVELS].reverse().find((level) => score >= level.threshold)?.title ?? TITLE_LEVELS[0].title;
}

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
  const failureAttempts = getCountedMisses(store.failureHistory)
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

export function getMilestoneProgress(currentStreak: number): MilestoneProgress {
  const previousMilestone =
    [...STREAK_MILESTONES].reverse().find((milestone) => currentStreak >= milestone.threshold) ?? null;
  const nextMilestone = STREAK_MILESTONES.find((milestone) => currentStreak < milestone.threshold) ?? null;
  const lowerBound = previousMilestone?.threshold ?? 0;
  const upperBound = nextMilestone?.threshold ?? lowerBound;
  const range = Math.max(1, upperBound - lowerBound);
  const rawProgress = nextMilestone ? (currentStreak - lowerBound) / range : 1;

  return {
    currentLabel: previousMilestone?.title ?? TITLE_LEVELS[0].title,
    nextLabel: nextMilestone?.title ?? null,
    progressRatio: Math.max(0, Math.min(1, rawProgress)),
    remainingWins: nextMilestone ? nextMilestone.threshold - currentStreak : 0,
  };
}

function buildProgressBadges(store: AlarmStore, weeklyStats: WeeklyCompletionStats): ProgressBadge[] {
  const latestSuccess = store.successHistory[0] ?? null;
  const badges: ProgressBadge[] = [];
  const streakMilestone = [...STREAK_MILESTONES]
    .reverse()
    .find((milestone) => store.currentStreak >= milestone.threshold);

  if (streakMilestone) {
    badges.push({
      id: `milestone-${streakMilestone.threshold}`,
      label: streakMilestone.title,
      description: `${store.currentStreak} straight checkpoint clears.`,
    });
  }

  if (weeklyStats.attempts >= 3 && weeklyStats.completionRate === 100) {
    badges.push({
      id: 'perfect-week',
      label: 'Perfect Week',
      description: `No misses across ${weeklyStats.attempts} attempts this week.`,
    });
  }

  if (store.failureHistory.length > 0 && store.currentStreak >= 2) {
    badges.push({
      id: 'comeback',
      label: 'Bounce Back',
      description: `${store.currentStreak} wins since the last miss.`,
    });
  }

  if (
    latestSuccess &&
    latestSuccess.timeToScanSeconds <= Math.max(15, Math.floor(latestSuccess.gracePeriodSeconds / 3))
  ) {
    badges.push({
      id: 'fast-finish',
      label: 'Quick Clear',
      description: `Cleared in ${latestSuccess.timeToScanSeconds}s.`,
    });
  }

  return badges;
}

export function getProgressBadges(store: AlarmStore, now = Date.now()): ProgressBadge[] {
  return buildProgressBadges(store, getWeeklyCompletionStats(store, now));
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

export function getProgressSummary(store: AlarmStore, now = Date.now()): ProgressSummary {
  const currentStreakMilestone =
    [...STREAK_MILESTONES].reverse().find((milestone) => store.currentStreak >= milestone.threshold) ??
    null;
  const nextStreakMilestone =
    STREAK_MILESTONES.find((milestone) => store.currentStreak < milestone.threshold) ?? null;
  const milestoneProgress = getMilestoneProgress(store.currentStreak);
  const weeklyAttempts = getWeeklyAttemptRecords(store, now);
  const weeklyStats = buildWeeklyCompletionStats(weeklyAttempts);

  return {
    checkpointTitle: getTitleForScore(store.longestStreak),
    currentStreakMilestone,
    nextStreakMilestone,
    milestoneProgress,
    weeklyStats,
    activeBadges: buildProgressBadges(store, weeklyStats),
    recentWins: store.successHistory.slice(0, 3),
    latestSuccess: store.successHistory[0] ?? null,
    nextGoalCopy: nextStreakMilestone
      ? `${milestoneProgress.remainingWins} more ${
          milestoneProgress.remainingWins === 1 ? 'win' : 'wins'
        } to reach ${nextStreakMilestone.title}.`
      : 'You are in the highest streak tier.',
    gracePass: getGracePassStatus(store),
  };
}
