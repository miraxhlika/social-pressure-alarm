import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import {
  FlowIconBadge,
  FlowPanel,
  FlowTopBar,
} from '@/components/ui/flow-primitives';
import {
  FlowProgressBar,
} from '@/components/ui/flow-visuals';
import { GlassSurface } from '@/components/ui/glass-surface';
import { LoadingBlock } from '@/components/ui/loading-block';
import { chartBarSpring, dockSpring, settleTiming } from '@/constants/motion';
import { ClockType, Fonts, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  getFailureOccurrenceTimestamp,
  getSuccessOccurrenceTimestamp,
} from '@/lib/alarm-history';
import { ALARM_RUNTIME_CACHE_MAX_AGE_MS, hydrateAlarmRuntimeForCurrentUser, readAlarmStore } from '@/lib/alarms';
import { getUseCaseLabel } from '@/lib/checkpoint-templates';
import { haptics } from '@/lib/haptics';
import { getHeadlineStreak } from '@/lib/checkpoint-streak';
import { getProgressSummary, ProgressSummary } from '@/lib/progress';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { AlarmStore, UseCaseType } from '@/types/alarm';
import { useGoBack } from '@/hooks/use-go-back';

type HistoryState = {
  store: AlarmStore | null;
  summary: ProgressSummary | null;
};

type AnalyticPeriod = 'thisWeek' | 'lastWeek' | 'thisMonth';
type PeriodRange = {
  start: Date;
  end: Date;
  bucketCount: number;
  comparisonLabel: string;
};
type PeriodStats = {
  attempts: number;
  successes: number;
  failures: number;
  completionRate: number;
  clearPoints: number[];
  missPoints: number[];
};
type PeriodCategory = {
  attempts: number;
  completionRate: number;
  label: string;
  successes: number;
  useCaseType: UseCaseType;
};

const MAX_RHYTHM_BAR_HEIGHT = 58;
const WEEKDAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const ANALYTIC_PERIOD_LABELS: Record<AnalyticPeriod, string> = {
  lastWeek: 'Last Week',
  thisMonth: 'This Month',
  thisWeek: 'This Week',
};
const ANALYTIC_PERIOD_OPTIONS: AnalyticPeriod[] = ['thisWeek', 'lastWeek', 'thisMonth'];
const EMPTY_PERIOD_STATS: PeriodStats = {
  attempts: 0,
  clearPoints: [0, 0, 0, 0, 0, 0, 0],
  completionRate: 0,
  failures: 0,
  missPoints: [0, 0, 0, 0, 0, 0, 0],
  successes: 0,
};

function startOfLocalDay(day: Date) {
  const nextDate = new Date(day);
  nextDate.setHours(0, 0, 0, 0);
  return nextDate;
}

function addDays(day: Date, amount: number) {
  const nextDate = new Date(day);
  nextDate.setDate(nextDate.getDate() + amount);
  return nextDate;
}

function addMonths(day: Date, amount: number) {
  const nextDate = new Date(day);
  nextDate.setMonth(nextDate.getMonth() + amount);
  return nextDate;
}

function getStartOfWeek(day = new Date()) {
  const weekStart = startOfLocalDay(day);
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  return weekStart;
}

function getStartOfMonth(day = new Date()) {
  const monthStart = startOfLocalDay(day);
  monthStart.setDate(1);
  return monthStart;
}

function getAnalyticPeriodRange(period: AnalyticPeriod, day = new Date()): PeriodRange {
  const thisWeekStart = getStartOfWeek(day);
  const thisMonthStart = getStartOfMonth(day);

  switch (period) {
    case 'lastWeek': {
      const start = addDays(thisWeekStart, -7);
      return {
        bucketCount: 7,
        comparisonLabel: 'the week before',
        end: thisWeekStart,
        start,
      };
    }
    case 'thisMonth':
      return {
        bucketCount: 7,
        comparisonLabel: 'last month',
        end: addMonths(thisMonthStart, 1),
        start: thisMonthStart,
      };
    default:
      return {
        bucketCount: 7,
        comparisonLabel: 'last week',
        end: addDays(thisWeekStart, 7),
        start: thisWeekStart,
      };
  }
}

function getPreviousPeriodRange(range: PeriodRange): PeriodRange {
  const duration = range.end.getTime() - range.start.getTime();

  return {
    ...range,
    end: new Date(range.start),
    start: new Date(range.start.getTime() - duration),
  };
}

function isInRange(timestamp: string, range: PeriodRange) {
  const time = new Date(timestamp).getTime();
  return time >= range.start.getTime() && time < range.end.getTime();
}

function getBucketIndex(timestamp: string, range: PeriodRange) {
  const time = new Date(timestamp).getTime();
  const duration = range.end.getTime() - range.start.getTime();
  const bucketDuration = duration / range.bucketCount;
  return Math.max(0, Math.min(range.bucketCount - 1, Math.floor((time - range.start.getTime()) / bucketDuration)));
}

function getPeriodStats(store: AlarmStore, range: PeriodRange): PeriodStats {
  const successes = store.successHistory.filter((entry) => isInRange(getSuccessOccurrenceTimestamp(entry), range));
  const failures = store.failureHistory.filter((entry) => isInRange(getFailureOccurrenceTimestamp(entry), range));
  const clearPoints = Array.from({ length: range.bucketCount }, () => 0);
  const missPoints = Array.from({ length: range.bucketCount }, () => 0);

  successes.forEach((entry) => {
    clearPoints[getBucketIndex(getSuccessOccurrenceTimestamp(entry), range)] += 1;
  });
  failures.forEach((entry) => {
    missPoints[getBucketIndex(getFailureOccurrenceTimestamp(entry), range)] += 1;
  });

  return {
    attempts: successes.length + failures.length,
    clearPoints,
    completionRate: successes.length + failures.length === 0 ? 0 : Math.round((successes.length / (successes.length + failures.length)) * 100),
    failures: failures.length,
    missPoints,
    successes: successes.length,
  };
}

function getPeriodCategories(store: AlarmStore, range: PeriodRange): PeriodCategory[] {
  const alarmTypes = new Map(store.alarms.map((alarm) => [alarm.id, alarm.useCaseType]));
  const groups = new Map<UseCaseType, { attempts: number; successes: number }>();

  const recordAttempt = (alarmId: string, didSucceed: boolean) => {
    const useCaseType = alarmTypes.get(alarmId) ?? 'custom';
    const current = groups.get(useCaseType) ?? { attempts: 0, successes: 0 };
    groups.set(useCaseType, {
      attempts: current.attempts + 1,
      successes: current.successes + (didSucceed ? 1 : 0),
    });
  };

  store.successHistory
    .filter((entry) => isInRange(getSuccessOccurrenceTimestamp(entry), range))
    .forEach((entry) => recordAttempt(entry.alarmId, true));
  store.failureHistory
    .filter((entry) => isInRange(getFailureOccurrenceTimestamp(entry), range))
    .forEach((entry) => recordAttempt(entry.alarmId, false));

  return [...groups.entries()]
    .map(([useCaseType, stats]) => ({
      ...stats,
      completionRate: Math.round((stats.successes / stats.attempts) * 100),
      label: getUseCaseLabel(useCaseType),
      useCaseType,
    }))
    .sort((left, right) => right.attempts - left.attempts || left.completionRate - right.completionRate)
    .slice(0, 4);
}

function getInsight(summary: ProgressSummary | null) {
  if (!summary) {
    return 'Keep one checkpoint simple until the app has enough history to spot a pattern.';
  }

  if (summary.weeklyReview.strongestUseCase) {
    return `You're most consistent with ${summary.weeklyReview.strongestUseCase.label.toLowerCase()}. Keep building that momentum.`;
  }

  return summary.weeklyReview.body;
}

function getReliabilityDelta(current: PeriodStats, previous: PeriodStats, comparisonLabel: string) {
  if (previous.attempts === 0) {
    return {
      tone: 'warning' as const,
      value: current.attempts === 0 ? 'No check-ins in this period yet' : 'First baseline for this period',
    };
  }

  const delta = current.completionRate - previous.completionRate;

  if (delta === 0) {
    return { tone: 'warning' as const, value: `No change vs ${comparisonLabel}` };
  }

  return {
    tone: delta > 0 ? ('success' as const) : ('danger' as const),
    value: `${Math.abs(delta)} pts ${delta > 0 ? 'higher' : 'lower'} than ${comparisonLabel}`,
  };
}

function buildConsistencyShareMessage({
  averageClearSeconds,
  currentStreak,
  periodLabel,
  periodStats,
  topCategory,
}: {
  averageClearSeconds: number | null;
  currentStreak: number;
  periodLabel: string;
  periodStats: PeriodStats;
  topCategory?: PeriodCategory;
}) {
  const lines = [`Checkpoint Alarm · ${periodLabel}`];

  if (periodStats.attempts === 0) {
    lines.push('No check-ins recorded yet for this period.');
  } else {
    const missClause = periodStats.failures > 0 ? `, ${periodStats.failures} missed` : '';
    lines.push(
      `${periodStats.completionRate}% consistency (${periodStats.successes} of ${periodStats.attempts} completed${missClause})`
    );
  }

  const streakLabel = `Current streak: ${currentStreak} ${currentStreak === 1 ? 'clear' : 'clears'}`;
  const speedLabel = averageClearSeconds === null ? null : `Avg clear speed: ${averageClearSeconds}s`;
  lines.push(speedLabel ? `${streakLabel} · ${speedLabel}` : streakLabel);

  if (topCategory) {
    lines.push(`Most active: ${topCategory.label} (${topCategory.completionRate}%)`);
  }

  return lines.join('\n');
}

export default function HistoryScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const hasLoadedHistoryRef = useRef(false);
  const loadHistoryRequestRef = useRef(0);
  const [isLoading, setIsLoading] = useState(true);
  const [analyticPeriod, setAnalyticPeriod] = useState<AnalyticPeriod>('thisWeek');
  const [state, setState] = useState<HistoryState>({ store: null, summary: null });

  const loadHistory = useCallback(async () => {
    const requestId = loadHistoryRequestRef.current + 1;
    loadHistoryRequestRef.current = requestId;

    if (!hasLoadedHistoryRef.current) {
      setIsLoading(true);
    }

    try {
      const store = await hydrateAlarmRuntimeForCurrentUser({
        maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS,
      }).catch(() => readAlarmStore());
      if (loadHistoryRequestRef.current === requestId) {
        setState({ store, summary: getProgressSummary(store) });
      }
    } finally {
      if (loadHistoryRequestRef.current === requestId) {
        hasLoadedHistoryRef.current = true;
        setIsLoading(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadHistory();
    }, [loadHistory])
  );

  const periodRange = useMemo(() => getAnalyticPeriodRange(analyticPeriod), [analyticPeriod]);
  const previousPeriodRange = useMemo(() => getPreviousPeriodRange(periodRange), [periodRange]);
  const periodStats = useMemo(
    () => (state.store ? getPeriodStats(state.store, periodRange) : EMPTY_PERIOD_STATS),
    [periodRange, state.store]
  );
  const previousPeriodStats = useMemo(
    () => (state.store ? getPeriodStats(state.store, previousPeriodRange) : EMPTY_PERIOD_STATS),
    [previousPeriodRange, state.store]
  );
  const periodCategories = useMemo(
    () => (state.store ? getPeriodCategories(state.store, periodRange) : []),
    [periodRange, state.store]
  );
  const headlineStreak = useMemo(() => (state.store ? getHeadlineStreak(state.store) : null), [state.store]);
  const reliability = periodStats.completionRate;
  const clears = periodStats.successes;
  const misses = periodStats.failures;
  const reliabilityDelta = getReliabilityDelta(periodStats, previousPeriodStats, periodRange.comparisonLabel);
  const averageClearSeconds = useMemo(() => {
    if (!state.store) {
      return null;
    }

    const clearTimes = state.store.successHistory
      .filter((entry) => isInRange(getSuccessOccurrenceTimestamp(entry), periodRange))
      .map((entry) => entry.timeToScanSeconds);

    return clearTimes.length === 0
      ? null
      : Math.round(clearTimes.reduce((total, value) => total + value, 0) / clearTimes.length);
  }, [periodRange, state.store]);
  const recoveryCategory = analyticPeriod === 'thisWeek' ? state.summary?.weeklyReview.recoveryUseCase ?? null : null;

  const handleShareSummary = useCallback(() => {
    if (!state.store) {
      return;
    }

    haptics.tap();
    const message = buildConsistencyShareMessage({
      averageClearSeconds,
      currentStreak: state.store.currentStreak,
      periodLabel: ANALYTIC_PERIOD_LABELS[analyticPeriod],
      periodStats,
      topCategory: periodCategories[0],
    });

    void Share.share({
      message,
      title: `Checkpoint Alarm · ${ANALYTIC_PERIOD_LABELS[analyticPeriod]}`,
    }).catch(() => null);
  }, [analyticPeriod, averageClearSeconds, periodCategories, periodStats, state.store]);

  if (isLoading) {
    return (
      <AppScreen contentStyle={styles.screenContent}>
        <LoadingBlock
          description="Building your clears, misses, and weekly review."
          layout="analytics"
          title="Loading history"
        />
      </AppScreen>
    );
  }

  if (!state.store || (state.store.successHistory.length === 0 && state.store.failureHistory.length === 0)) {
    return (
      <AppScreen contentStyle={styles.screenContent}>
        <FlowTopBar
          leftAccessibilityLabel="Go back"
          leftIcon="chevron-back"
          onLeftPress={goBack}
          title="Progress"
        />
        <EmptyState
          actionLabel="Back to today"
          description="Create or run a checkpoint to start building your history."
          onAction={() => router.replace('/')}
          title="History starts after the first live run"
          tone="primary"
        />
      </AppScreen>
    );
  }

  return (
    <AppScreen contentStyle={styles.screenContent}>
      <FlowTopBar
        leftAccessibilityLabel="Go back"
        leftIcon="chevron-back"
        onLeftPress={goBack}
        onRightPress={handleShareSummary}
        rightAccessibilityLabel="Share consistency summary"
        rightHaptic="none"
        rightIcon="share-outline"
        title="Progress"
      />

      <PeriodSelector
        onSelect={setAnalyticPeriod}
        reduceMotion={reduceMotion}
        selectedPeriod={analyticPeriod}
      />

      <FlowPanel style={styles.progressHero}>
        <Text style={[styles.heroEyebrow, { color: colors.textSoft }]}>COMPLETION RATE</Text>
        <View style={styles.heroMetricRow}>
          <Text style={[styles.reliabilityValue, { color: colors.text }]}>{reliability}%</Text>
          <View style={styles.heroSummary}>
            <View style={styles.summaryLine}>
              <View style={[styles.summaryDot, { backgroundColor: colors.success }]} />
              <Text style={[styles.summaryText, { color: colors.textSoft }]}>{clears} completed</Text>
            </View>
            <View style={styles.summaryLine}>
              <View style={[styles.summaryDot, { backgroundColor: misses > 0 ? colors.danger : colors.line }]} />
              <Text style={[styles.summaryText, { color: colors.textSoft }]}>{misses} missed</Text>
            </View>
          </View>
        </View>
        <FlowProgressBar progress={reliability / 100} tone={reliability >= 70 ? 'success' : 'warning'} />
        <View style={styles.trendRow}>
          <Ionicons
            color={
              reliabilityDelta.tone === 'success'
                ? colors.success
                : reliabilityDelta.tone === 'danger'
                  ? colors.danger
                  : colors.warning
            }
            name={
              reliabilityDelta.tone === 'success'
                ? 'trending-up'
                : reliabilityDelta.tone === 'danger'
                  ? 'trending-down'
                  : 'remove'
            }
            size={15}
          />
          <Text
            style={[
              styles.trendText,
              {
                color:
                  reliabilityDelta.tone === 'success'
                    ? colors.success
                    : reliabilityDelta.tone === 'danger'
                      ? colors.danger
                      : colors.textSoft,
              },
            ]}>
            {reliabilityDelta.value}
          </Text>
        </View>
        <Text style={[styles.heroMessage, { color: colors.textSoft }]}>
          {periodStats.attempts === 0
            ? 'Complete a checkpoint to start tracking this period.'
            : reliability === 100
              ? 'Every checkpoint completed. Keep the rhythm going.'
              : `${clears} of ${periodStats.attempts} checkpoints completed this period.`}
        </Text>
      </FlowPanel>

      <View style={styles.activitySection}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Your rhythm</Text>
          <Text style={[styles.sectionCount, { color: colors.textSoft }]}>
            {analyticPeriod === 'thisMonth' ? 'This month' : '7-day view'}
          </Text>
        </View>
        <FlowPanel style={styles.rhythmPanel}>
          <RhythmChart
            clearPoints={periodStats.clearPoints}
            missPoints={periodStats.missPoints}
            period={analyticPeriod}
            reduceMotion={reduceMotion}
          />
          <View style={styles.rhythmLegend}>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: colors.success }]} />
              <Text style={[styles.legendLabel, { color: colors.textSoft }]}>Completed</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: colors.danger }]} />
              <Text style={[styles.legendLabel, { color: colors.textSoft }]}>Missed</Text>
            </View>
          </View>
        </FlowPanel>
      </View>

      <View style={styles.metricGrid}>
        <ProgressStat
          helper={headlineStreak ? `in a row · ${headlineStreak.label}` : 'Clear one to start'}
          icon="flame-outline"
          label="Current streak"
          value={`${state.store.currentStreak}`}
        />
        <ProgressStat
          helper={averageClearSeconds === null ? 'Complete one to measure' : 'average completion time'}
          icon="timer-outline"
          label="Clear speed"
          value={averageClearSeconds === null ? '—' : `${averageClearSeconds}s`}
        />
      </View>

      <Pressable
        accessibilityLabel="Review checkpoints based on this insight"
        accessibilityRole="button"
        onPress={() => {
          haptics.selection();
          router.push('/alarms');
        }}
        style={({ pressed }) => [
          styles.insightPanel,
          {
            backgroundColor: colors.primarySurface,
            borderColor: colors.ring,
          },
          pressed && styles.pressed,
        ]}>
        <FlowIconBadge icon={recoveryCategory ? 'build-outline' : 'sparkles-outline'} size="small" tone="primary" />
        <View style={styles.insightCopy}>
          <Text style={[styles.insightTitle, { color: colors.text }]}>
            {recoveryCategory ? `${recoveryCategory.label} needs attention` : 'Pattern spotted'}
          </Text>
          <Text style={[styles.insightBody, { color: colors.textSoft }]}>
            {recoveryCategory
              ? `${recoveryCategory.failures} of ${recoveryCategory.attempts} attempts were missed. Review its time or setup.`
              : analyticPeriod === 'thisWeek'
                ? getInsight(state.summary)
                : reliabilityDelta.value}
          </Text>
        </View>
        <Ionicons color={colors.primary} name="chevron-forward" size={18} />
      </Pressable>

      {periodCategories.length > 1 ? (
        <View style={styles.activitySection}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>By category</Text>
            <Text style={[styles.sectionCount, { color: colors.textSoft }]}>Most active</Text>
          </View>
          <FlowPanel tone="muted" style={styles.categoryGrid}>
            {periodCategories.map((entry) => (
              <CategoryTile entry={entry} key={entry.useCaseType} />
            ))}
          </FlowPanel>
        </View>
      ) : null}

    </AppScreen>
  );
}

function PeriodSelector({
  onSelect,
  reduceMotion,
  selectedPeriod,
}: {
  onSelect: (period: AnalyticPeriod) => void;
  reduceMotion: boolean;
  selectedPeriod: AnalyticPeriod;
}) {
  const colors = getAppColors(useColorScheme());
  const [trackWidth, setTrackWidth] = useState(0);
  const selectedIndex = Math.max(0, ANALYTIC_PERIOD_OPTIONS.indexOf(selectedPeriod));
  const segmentWidth = trackWidth / ANALYTIC_PERIOD_OPTIONS.length;
  const direction = I18nManager.isRTL ? -1 : 1;
  const selection = useSharedValue(selectedIndex);

  useLayoutEffect(() => {
    selection.set(
      reduceMotion
        ? selectedIndex
        : withSpring(selectedIndex, dockSpring)
    );
  }, [reduceMotion, selectedIndex, selection]);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: selection.get() * segmentWidth * direction }],
  }));

  return (
    <GlassSurface material="control" style={styles.periodTabs}>
      <View
        onLayout={({ nativeEvent }) => setTrackWidth(nativeEvent.layout.width)}
        style={styles.periodTabsTrack}>
        {segmentWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.periodIndicator,
              {
                backgroundColor: colors.elevated,
                borderTopColor: colors.glassEdge,
                shadowColor: colors.text,
                width: segmentWidth,
              },
              indicatorStyle,
            ]}
          />
        ) : null}
        {ANALYTIC_PERIOD_OPTIONS.map((period) => {
          const isSelected = period === selectedPeriod;

          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              key={period}
              onPress={() => {
                if (period !== selectedPeriod) {
                  haptics.selection();
                }
                onSelect(period);
              }}
              style={({ pressed }) => [
                styles.periodTab,
                segmentWidth === 0 && isSelected && { backgroundColor: colors.elevated },
                pressed && styles.pressed,
              ]}>
              <Text style={[styles.periodTabLabel, { color: isSelected ? colors.text : colors.textSoft }]}>
                {ANALYTIC_PERIOD_LABELS[period]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </GlassSurface>
  );
}

function RhythmBarColumn({
  clearCount,
  index,
  label,
  maximum,
  missCount,
  reduceMotion,
}: {
  clearCount: number;
  index: number;
  label: string;
  maximum: number;
  missCount: number;
  reduceMotion: boolean;
}) {
  const colors = getAppColors(useColorScheme());
  const total = clearCount + missCount;
  const targetScale =
    total === 0
      ? 0
      : Math.max(12 / MAX_RHYTHM_BAR_HEIGHT, Math.min(1, total / maximum));
  const [renderedSegments, setRenderedSegments] = useState({ clear: clearCount, miss: missCount });
  const hasMountedRef = useRef(false);
  const scaleY = useSharedValue(reduceMotion ? targetScale : 0);
  const barOpacity = useSharedValue(reduceMotion ? (total > 0 ? 1 : 0) : 0);
  const emptyOpacity = useSharedValue(total === 0 ? 1 : 0);

  useEffect(() => {
    if (total > 0) {
      setRenderedSegments({ clear: clearCount, miss: missCount });
    }
  }, [clearCount, missCount, total]);

  useEffect(() => {
    cancelAnimation(scaleY);
    cancelAnimation(barOpacity);
    cancelAnimation(emptyOpacity);

    const isInitialMount = !hasMountedRef.current;
    hasMountedRef.current = true;

    if (reduceMotion) {
      scaleY.set(targetScale);
      barOpacity.set(total > 0 ? 1 : 0);
      emptyOpacity.set(total === 0 ? 1 : 0);
      return;
    }

    const staggerMs = isInitialMount ? index * 24 : index * 16;

    if (targetScale === 0) {
      scaleY.set(withDelay(staggerMs, withTiming(0, settleTiming)));
      barOpacity.set(withDelay(staggerMs, withTiming(0, settleTiming)));
      emptyOpacity.set(withDelay(staggerMs, withTiming(1, settleTiming)));
    } else {
      scaleY.set(withDelay(staggerMs, withSpring(targetScale, chartBarSpring)));
      barOpacity.set(withDelay(staggerMs, withTiming(1, settleTiming)));
      emptyOpacity.set(withDelay(staggerMs, withTiming(0, settleTiming)));
    }

    return () => {
      cancelAnimation(scaleY);
      cancelAnimation(barOpacity);
      cancelAnimation(emptyOpacity);
    };
  }, [barOpacity, emptyOpacity, index, reduceMotion, scaleY, targetScale, total]);

  const activeBarStyle = useAnimatedStyle(() => ({
    opacity: barOpacity.get(),
    transform: [{ scaleY: Math.max(0, scaleY.get()) }],
  }));

  const emptyBarStyle = useAnimatedStyle(() => ({
    opacity: emptyOpacity.get(),
  }));

  const displayMiss = total > 0 ? missCount : renderedSegments.miss;
  const displayClear = total > 0 ? clearCount : renderedSegments.clear;

  return (
    <View
      accessibilityLabel={`${label}. ${clearCount} completed, ${missCount} missed`}
      style={styles.rhythmColumn}>
      <View style={styles.rhythmTrack}>
        <Animated.View
          pointerEvents="none"
          style={[styles.emptyRhythmBar, { backgroundColor: colors.line }, emptyBarStyle]}
        />
        <Animated.View
          pointerEvents="none"
          style={[styles.rhythmStack, activeBarStyle]}>
          {displayMiss > 0 ? (
            <View style={{ backgroundColor: colors.danger, flex: displayMiss }} />
          ) : null}
          {displayClear > 0 ? (
            <View style={{ backgroundColor: colors.success, flex: displayClear }} />
          ) : null}
        </Animated.View>
      </View>
      <Text style={[styles.rhythmLabel, { color: total > 0 ? colors.text : colors.muted }]}>
        {label}
      </Text>
    </View>
  );
}

function RhythmChart({
  clearPoints,
  missPoints,
  period,
  reduceMotion,
}: {
  clearPoints: number[];
  missPoints: number[];
  period: AnalyticPeriod;
  reduceMotion: boolean;
}) {
  const totals = clearPoints.map((value, index) => value + (missPoints[index] ?? 0));
  const maximum = Math.max(1, ...totals);
  const range = getAnalyticPeriodRange(period);
  const bucketDuration = (range.end.getTime() - range.start.getTime()) / clearPoints.length;
  const labels =
    period === 'thisMonth'
      ? clearPoints.map((_, index) =>
          new Date(range.start.getTime() + index * bucketDuration).toLocaleDateString([], { day: 'numeric' })
        )
      : WEEKDAY_LABELS;

  return (
    <View
      accessibilityLabel={`${clearPoints.reduce((total, value) => total + value, 0)} completed and ${missPoints.reduce((total, value) => total + value, 0)} missed across this period`}
      style={styles.rhythmChart}>
      {clearPoints.map((clearCount, index) => (
        <RhythmBarColumn
          clearCount={clearCount}
          index={index}
          key={index}
          label={labels[index]}
          maximum={maximum}
          missCount={missPoints[index] ?? 0}
          reduceMotion={reduceMotion}
        />
      ))}
    </View>
  );
}

function ProgressStat({
  helper,
  icon,
  label,
  value,
}: {
  helper: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <FlowPanel style={styles.progressStat}>
      <View style={styles.progressStatHeader}>
        <Ionicons color={colors.primary} name={icon} size={17} />
        <Text style={[styles.progressStatLabel, { color: colors.textSoft }]}>{label}</Text>
      </View>
      <Text style={[styles.progressStatValue, { color: colors.text }]}>{value}</Text>
      <Text style={[styles.progressStatHelper, { color: colors.muted }]}>{helper}</Text>
    </FlowPanel>
  );
}

function getCategoryIcon(useCaseType: UseCaseType): keyof typeof Ionicons.glyphMap {
  switch (useCaseType) {
    case 'wake_up':
      return 'sunny-outline';
    case 'medication':
      return 'medical-outline';
    case 'study_start':
      return 'book-outline';
    case 'deep_work':
      return 'layers-outline';
    case 'leave_home':
      return 'exit-outline';
    case 'workout':
      return 'barbell-outline';
    default:
      return 'shapes-outline';
  }
}

function CategoryTile({ entry }: { entry: PeriodCategory }) {
  const colors = getAppColors(useColorScheme());
  const tone = entry.completionRate >= 70 ? 'success' : entry.completionRate >= 40 ? 'warning' : 'danger';
  const accentColor = tone === 'success' ? colors.success : tone === 'warning' ? colors.warning : colors.danger;
  const accentSurface =
    tone === 'success' ? colors.successSurface : tone === 'warning' ? colors.warningSurface : colors.dangerSurface;

  return (
    <View style={[styles.categoryTile, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }]}>
      <View style={styles.categoryTileHeader}>
        <View style={[styles.categoryTileIcon, { backgroundColor: accentSurface }]}>
          <Ionicons color={accentColor} name={getCategoryIcon(entry.useCaseType)} size={18} />
        </View>
        <Text style={[styles.categoryTileValue, { color: accentColor }]}>{entry.completionRate}%</Text>
      </View>
      <View style={styles.categoryTileCopy}>
        <Text numberOfLines={1} style={[styles.categoryTileTitle, { color: colors.text }]}>
          {entry.label}
        </Text>
        <Text style={[styles.categoryTileHelper, { color: colors.textSoft }]}>
          {entry.successes} of {entry.attempts} completed
        </Text>
      </View>
      <FlowProgressBar progress={entry.completionRate / 100} tone={tone} />
    </View>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.lg,
    paddingBottom: 36,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xs,
  },
  periodTabs: {
    borderRadius: Radius.md,
    padding: 3,
  },
  periodTabsTrack: {
    flexDirection: 'row',
    position: 'relative',
  },
  periodIndicator: {
    borderRadius: Radius.md - 3,
    borderTopWidth: StyleSheet.hairlineWidth,
    bottom: 0,
    elevation: 2,
    left: 0,
    position: 'absolute',
    shadowOffset: { height: 2, width: 0 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    top: 0,
  },
  periodTab: {
    alignItems: 'center',
    borderRadius: Radius.md - 3,
    flex: 1,
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: 6,
  },
  periodTabLabel: {
    ...TextPresets.label,
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
  },
  progressHero: {
    borderRadius: Radius.lg,
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  heroEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 11,
    lineHeight: 15,
  },
  heroMetricRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xl,
    justifyContent: 'space-between',
  },
  heroSummary: {
    gap: Spacing.sm,
  },
  summaryLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 7,
  },
  summaryDot: {
    borderRadius: Radius.pill,
    height: 7,
    width: 7,
  },
  summaryText: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  heroMessage: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 17,
  },
  trendRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  trendText: {
    ...TextPresets.label,
    flex: 1,
    fontSize: 11,
    lineHeight: 15,
  },
  activitySection: {
    gap: Spacing.md,
  },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xs,
  },
  sectionTitle: {
    fontFamily: Fonts.rounded,
    fontSize: 16,
    fontWeight: '800',
    lineHeight: 21,
  },
  sectionCount: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  rhythmPanel: {
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  rhythmChart: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: Spacing.sm,
    height: 86,
    justifyContent: 'space-between',
  },
  rhythmColumn: {
    alignItems: 'center',
    flex: 1,
    gap: 7,
  },
  rhythmTrack: {
    alignItems: 'center',
    height: 62,
    justifyContent: 'flex-end',
    position: 'relative',
    width: 18,
  },
  rhythmStack: {
    borderRadius: 6,
    bottom: 0,
    height: MAX_RHYTHM_BAR_HEIGHT,
    overflow: 'hidden',
    position: 'absolute',
    transformOrigin: 'bottom center',
    width: 16,
  },
  emptyRhythmBar: {
    borderRadius: Radius.pill,
    bottom: 0,
    height: 4,
    position: 'absolute',
    width: 16,
  },
  rhythmLabel: {
    ...ClockType,
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 14,
  },
  rhythmLegend: {
    flexDirection: 'row',
    gap: Spacing.lg,
    justifyContent: 'center',
  },
  legendItem: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  legendDot: {
    borderRadius: Radius.pill,
    height: 6,
    width: 6,
  },
  legendLabel: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  reliabilityValue: {
    ...ClockType,
    fontSize: 40,
    fontWeight: '800',
    letterSpacing: -1.2,
    lineHeight: 43,
  },
  metricGrid: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  progressStat: {
    flex: 1,
    gap: 6,
    minWidth: 0,
    padding: Spacing.md,
  },
  progressStatHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  progressStatLabel: {
    ...TextPresets.eyebrow,
    flex: 1,
    fontSize: 11,
    lineHeight: 14,
  },
  progressStatValue: {
    ...ClockType,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.6,
    lineHeight: 32,
  },
  progressStatHelper: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  categoryTile: {
    flexBasis: '47%',
    flexGrow: 1,
    gap: Spacing.sm,
    minWidth: 0,
    padding: Spacing.md,
  },
  categoryTileHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  categoryTileIcon: {
    alignItems: 'center',
    borderRadius: Radius.sm,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  categoryTileValue: {
    ...ClockType,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.3,
    lineHeight: 22,
  },
  categoryTileCopy: {
    gap: 1,
  },
  categoryTileTitle: {
    ...TextPresets.label,
    fontSize: 13,
    fontWeight: '800',
    lineHeight: 17,
  },
  categoryTileHelper: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  insightPanel: {
    alignItems: 'center',
    borderRadius: Radius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.md,
    padding: Spacing.md,
  },
  insightCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  insightTitle: {
    ...TextPresets.label,
    fontSize: 14,
    lineHeight: 18,
  },
  insightBody: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  pressed: {
    opacity: 0.82,
    transform: [{ scale: 0.99 }],
  },
});
