import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { DaysRow } from '@/components/days-row';
import { RingRecordCard } from '@/components/ring-record-card';
import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import { ClockText } from '@/components/ui/clock-text';
import { FlowListRow, FlowTopBar } from '@/components/ui/flow-primitives';
import { LoadingBlock } from '@/components/ui/loading-block';
import { Plot } from '@/components/ui/plot';
import { ReadingRow } from '@/components/ui/reading-row';
import { chartBarSpring, settleTiming } from '@/constants/motion';
import { Radius, Spacing, TabularType, TextPresets, getAppColors, Gutter } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  getCountedMisses,
  getFailureOccurrenceTimestamp,
  getSuccessOccurrenceTimestamp,
} from '@/lib/alarm-history';
import { ALARM_RUNTIME_CACHE_MAX_AGE_MS, hydrateAlarmRuntimeForCurrentUser, readAlarmStore } from '@/lib/alarms';
import { haptics } from '@/lib/haptics';
import { getPeriodReliability, PeriodReliability, ProgressPeriod, UseCaseReliability } from '@/lib/progress';
import { formatDays, getWeekRecord } from '@/lib/week-marks';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { AlarmStore } from '@/types/alarm';
import { useGoBack } from '@/hooks/use-go-back';

type AnalyticPeriod = 'thisWeek' | 'lastWeek' | 'thisMonth';
type PeriodRange = ProgressPeriod & {
  bucketCount: number;
  comparisonLabel: string;
};
type PeriodStats = {
  attempts: number;
  successes: number;
  failures: number;
  /** How many of the failures were logged late. */
  doneLate: number;
  completionRate: number;
  clearPoints: number[];
  missPoints: number[];
};

/** A shorter run says nothing yet. */
const MIN_LONGEST_RUN = 7;
const MAX_RHYTHM_BAR_HEIGHT = 104;
/** Past this many in one column the indices would not fit, so it becomes a bar. */
const MAX_INDEXED_ATTEMPTS = 5;
/** One index and the gap above it. */
const INDEX_PITCH = 21;
const WEEKDAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const ANALYTIC_PERIOD_LABELS: Record<AnalyticPeriod, string> = {
  lastWeek: 'Last week',
  thisMonth: 'This month',
  thisWeek: 'This week',
};
const ANALYTIC_PERIOD_OPTIONS: AnalyticPeriod[] = ['thisWeek', 'lastWeek', 'thisMonth'];
const EMPTY_PERIOD_STATS: PeriodStats = {
  attempts: 0,
  clearPoints: [0, 0, 0, 0, 0, 0, 0],
  completionRate: 0,
  doneLate: 0,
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
  // Monday first, like the days in the form.
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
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
  const monthly = range.end.getTime() - range.start.getTime() > 8 * 86400000;

  return {
    ...range,
    end: new Date(range.start),
    start: monthly ? addMonths(range.start, -1) : addDays(range.start, -7),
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
  const { stats } = getPeriodReliability(store, range);
  const successes = store.successHistory.filter((entry) => isInRange(getSuccessOccurrenceTimestamp(entry), range));
  const failures = getCountedMisses(store).filter((entry) =>
    isInRange(getFailureOccurrenceTimestamp(entry), range)
  );
  const clearPoints = Array.from({ length: range.bucketCount }, () => 0);
  const missPoints = Array.from({ length: range.bucketCount }, () => 0);

  successes.forEach((entry) => {
    clearPoints[getBucketIndex(getSuccessOccurrenceTimestamp(entry), range)] += 1;
  });
  failures.forEach((entry) => {
    missPoints[getBucketIndex(getFailureOccurrenceTimestamp(entry), range)] += 1;
  });

  return {
    attempts: stats.attempts,
    clearPoints,
    completionRate: stats.completionRate,
    doneLate: failures.filter((entry) => entry.doneLateAt).length,
    failures: stats.failures,
    missPoints,
    successes: stats.successes,
  };
}

function getMostActiveUseCases(useCases: UseCaseReliability[]) {
  return [...useCases]
    .sort((left, right) => right.attempts - left.attempts || left.completionRate - right.completionRate)
    .slice(0, 4);
}

function getInsight(reliability: PeriodReliability | null) {
  if (reliability?.strongestUseCase) {
    return `${reliability.strongestUseCase.label} is your steadiest.`;
  }

  return 'Complete a checkpoint this week to spot a pattern.';
}

function getReliabilityDelta(current: PeriodStats, previous: PeriodStats, comparisonLabel: string) {
  if (current.attempts < 5 || previous.attempts < 5) {
    return {
      tone: 'warning' as const,
      value: current.attempts === 0 ? 'No check-ins in this period yet' : 'Comparisons start after 5 check-ins in each period',
    };
  }

  const delta = current.completionRate - previous.completionRate;

  if (delta === 0) {
    return { tone: 'warning' as const, value: `The same as ${comparisonLabel}` };
  }

  return {
    tone: delta > 0 ? ('success' as const) : ('danger' as const),
    value: `${Math.abs(delta)} ${Math.abs(delta) === 1 ? 'point' : 'points'} ${delta > 0 ? 'higher' : 'lower'} than ${comparisonLabel}`,
  };
}

function buildConsistencyShareMessage({
  averageClearSeconds,
  days,
  periodLabel,
  periodStats,
  topCategory,
}: {
  averageClearSeconds: number | null;
  days: string | null;
  periodLabel: string;
  periodStats: PeriodStats;
  topCategory?: UseCaseReliability;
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

  const readings = [
    days ? `Last 7 days: nothing missed on ${days}` : null,
    averageClearSeconds === null ? null : `Avg clear speed: ${averageClearSeconds}s`,
  ].filter(Boolean);
  if (readings.length > 0) {
    lines.push(readings.join(' · '));
  }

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
  const [store, setStore] = useState<AlarmStore | null>(null);

  const loadHistory = useCallback(async () => {
    const requestId = loadHistoryRequestRef.current + 1;
    loadHistoryRequestRef.current = requestId;

    if (!hasLoadedHistoryRef.current) {
      setIsLoading(true);
    }

    try {
      const nextStore = await hydrateAlarmRuntimeForCurrentUser({
        maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS,
      }).catch(() => readAlarmStore());
      if (loadHistoryRequestRef.current === requestId) {
        setStore(nextStore);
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
    () => (store ? getPeriodStats(store, periodRange) : EMPTY_PERIOD_STATS),
    [periodRange, store]
  );
  const previousPeriodStats = useMemo(
    () => (store ? getPeriodStats(store, previousPeriodRange) : EMPTY_PERIOD_STATS),
    [previousPeriodRange, store]
  );
  const periodReliability = useMemo(
    () => (store ? getPeriodReliability(store, periodRange) : null),
    [periodRange, store]
  );
  const periodCategories = useMemo(
    () => getMostActiveUseCases(periodReliability?.useCases ?? []),
    [periodReliability]
  );
  const weekRecord = useMemo(() => (store ? getWeekRecord(store, new Date()) : null), [store]);
  const reliability = periodStats.completionRate;
  const clears = periodStats.successes;
  const misses = periodStats.failures;
  const reliabilityDelta = getReliabilityDelta(periodStats, previousPeriodStats, periodRange.comparisonLabel);
  const averageClearSeconds = periodReliability?.stats.averageTimeToClearSeconds ?? null;
  const recoveryCategory = analyticPeriod === 'thisWeek' ? periodReliability?.recoveryUseCase ?? null : null;

  const canCompareCategories = periodStats.attempts >= 5 &&
    periodCategories.filter((category) => category.attempts >= 2).length >= 2;

  const handleShareSummary = useCallback(() => {
    if (!store) {
      return;
    }

    haptics.tap();
    const message = buildConsistencyShareMessage({
      averageClearSeconds,
      days: weekRecord && formatDays(weekRecord),
      periodLabel: ANALYTIC_PERIOD_LABELS[analyticPeriod],
      periodStats,
      topCategory: canCompareCategories ? periodCategories[0] : undefined,
    });

    void Share.share({
      message,
      title: `Checkpoint Alarm · ${ANALYTIC_PERIOD_LABELS[analyticPeriod]}`,
    }).catch(() => null);
  }, [analyticPeriod, averageClearSeconds, canCompareCategories, periodCategories, periodStats, store, weekRecord]);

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

  if (!store || (store.successHistory.length === 0 && store.failureHistory.length === 0)) {
    return (
      <AppScreen contentStyle={styles.screenContent}>
        <FlowTopBar
          leftAccessibilityLabel="Go back"
          leftIcon="chevron-back"
          onLeftPress={goBack}
          title="History"
        />
        {store ? <RingRecordCard alarms={store.alarms} /> : null}
        <EmptyState
          actionLabel="Go to Today"
          description="Your check-ins and misses show up here after the first scheduled run. Practice doesn’t count."
          fill
          icon="time-outline"
          onAction={() => router.dismissTo('/')}
          title="No check-ins or misses yet"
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
        title="History"
      />

      <PeriodSelector
        onSelect={setAnalyticPeriod}
        selectedPeriod={analyticPeriod}
      />

      <View style={styles.hero}>
        <Text style={[styles.period, { color: colors.textSoft }]}>
          {periodRange.start.toLocaleDateString([], { month: 'short', day: 'numeric' })} – {addDays(periodRange.end, -1).toLocaleDateString([], { month: 'short', day: 'numeric' })} · {periodStats.attempts} {periodStats.attempts === 1 ? 'attempt' : 'attempts'}
        </Text>
        {periodStats.attempts === 0 ? (
          <>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>No results this period</Text>
            <Text style={[styles.heroMessage, { color: colors.textSoft }]}>
              Check-ins and misses show up here. Practice never counts.
            </Text>
          </>
        ) : (
          <>
            <View style={styles.heroReading}>
              <ClockText
                accessibilityLabel={`${reliability}% completed`}
                color={colors.text}
                maxFontSizeMultiplier={1.2}
                size={104}
                weight="light">
                {`${reliability}%`}
              </ClockText>
              <View style={styles.heroKey}>
                <View accessible style={styles.keyLine}>
                  <Plot size={15} status="cleared" />
                  <Text style={[styles.keyText, { color: colors.text }]}>{clears} cleared</Text>
                </View>
                <View accessible style={styles.keyLine}>
                  <Plot size={15} status={misses > 0 ? 'missed' : 'idle'} />
                  <Text style={[styles.keyText, { color: colors.text }]}>{misses} missed</Text>
                </View>
                {periodStats.doneLate > 0 ? (
                  <Text style={[styles.keyText, styles.keyNote, { color: colors.textSoft }]}>
                    {periodStats.doneLate} done late
                  </Text>
                ) : null}
              </View>
            </View>
            <Text
              style={[
                styles.heroMessage,
                { color: reliabilityDelta.tone === 'success' ? colors.success : colors.textSoft },
              ]}>
              {reliabilityDelta.value}
            </Text>
            <RhythmChart
              clearPoints={periodStats.clearPoints}
              missPoints={periodStats.missPoints}
              period={analyticPeriod}
              reduceMotion={reduceMotion}
            />
          </>
        )}
      </View>

      <View style={[styles.rows, { borderBottomColor: colors.line }]}>
        {weekRecord ? <DaysRow record={weekRecord} /> : null}
        {periodStats.attempts > 0 ? (
          <ReadingRow
            helper="From due time to check-in"
            label="Average time"
            value={averageClearSeconds === null ? '—' : `${averageClearSeconds}s`}
          />
        ) : null}
        {store.longestStreak >= MIN_LONGEST_RUN ? (
          <ReadingRow helper="Most check-ins without a miss" label="Longest run" value={`${store.longestStreak}`} />
        ) : null}
        <FlowListRow
          accessibilityLabel="View today’s activity"
          grouped
          onPress={() => router.push('/today-activity')}
          title="Today’s activity"
        />
      </View>

      <RingRecordCard alarms={store.alarms} />

      {canCompareCategories && analyticPeriod === 'thisWeek' &&
        ((recoveryCategory ?? periodReliability?.strongestUseCase)?.attempts ?? 0) >= 3 ? (
      <Pressable
        accessibilityLabel="Review checkpoints based on this insight"
        accessibilityRole="button"
        onPress={() => {
          haptics.selection();
          router.push('/alarms');
        }}
        style={({ pressed }) => [styles.insightPanel, { backgroundColor: colors.card }, pressed && styles.pressed]}>
        <View style={styles.insightCopy}>
          <Text style={[styles.insightTitle, { color: colors.text }]}>
            {recoveryCategory ? `Most misses: ${recoveryCategory.label.toLowerCase()}` : 'Going well'}
          </Text>
          <Text style={[styles.insightBody, { color: colors.textSoft }]}>
            {recoveryCategory
              ? `${recoveryCategory.failures} of ${recoveryCategory.attempts} missed. See if the time still suits it.`
              : getInsight(periodReliability)}
          </Text>
        </View>
        <Ionicons color={colors.muted} name="chevron-forward" size={17} />
      </Pressable>

      ) : null}

      {canCompareCategories ? (
        <View style={styles.activitySection}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>By category</Text>
          <View>
            {periodCategories.map((entry) => (
              <ReadingRow
                helper={`${entry.successes} of ${entry.attempts} cleared`}
                key={entry.useCaseType}
                label={entry.label}
                value={`${entry.completionRate}%`}
              />
            ))}
          </View>
        </View>
      ) : null}

    </AppScreen>
  );
}

function PeriodSelector({
  onSelect,
  selectedPeriod,
}: {
  onSelect: (period: AnalyticPeriod) => void;
  selectedPeriod: AnalyticPeriod;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View accessibilityRole="tablist" style={styles.periodTabs}>
      {ANALYTIC_PERIOD_OPTIONS.map((period) => {
        const isSelected = period === selectedPeriod;

        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: isSelected }}
            key={period}
            onPress={() => {
              if (period !== selectedPeriod) {
                haptics.selection();
              }
              onSelect(period);
            }}
            style={({ pressed }) => [styles.periodTab, pressed && styles.pressed]}>
            <Text
              style={[
                styles.periodTabLabel,
                { color: isSelected ? colors.text : colors.textSoft, fontWeight: isSelected ? '600' : '500' },
              ]}>
              {ANALYTIC_PERIOD_LABELS[period]}
            </Text>
            <View style={[styles.periodIndex, { backgroundColor: isSelected ? colors.accent : 'transparent' }]} />
          </Pressable>
        );
      })}
    </View>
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
      {maximum <= MAX_INDEXED_ATTEMPTS ? (
        // One index per attempt, so a day can be counted instead of estimated.
        <View style={[styles.rhythmTrack, { height: maximum * INDEX_PITCH }]}>
          {total === 0 ? <View style={[styles.emptyRhythmBar, { backgroundColor: colors.track }]} /> : null}
          <View style={styles.indexStack}>
            {Array.from({ length: total }, (_, attempt) => (
              <Plot key={attempt} size={17} status={attempt < missCount ? 'missed' : 'cleared'} />
            ))}
          </View>
        </View>
      ) : (
      <View style={styles.rhythmTrack}>
        <Animated.View
          pointerEvents="none"
          style={[styles.emptyRhythmBar, { backgroundColor: colors.track }, emptyBarStyle]}
        />
        <Animated.View
          pointerEvents="none"
          style={[styles.rhythmStack, activeBarStyle]}>
          {displayMiss > 0 ? (
            <View style={{ backgroundColor: colors.danger, flex: displayMiss }} />
          ) : null}
          {displayClear > 0 ? (
            <View style={{ backgroundColor: colors.lume, borderColor: colors.lumeEdge, borderWidth: 1.5, flex: displayClear }} />
          ) : null}
        </Animated.View>
      </View>
      )}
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

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.xl,
    paddingBottom: Spacing.xxl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  hero: {
    gap: Spacing.sm,
  },
  period: {
    ...TabularType,
    fontSize: 15,
    lineHeight: 20,
  },
  heroReading: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.lg,
    justifyContent: 'space-between',
  },
  heroKey: {
    gap: Spacing.sm,
  },
  keyLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  keyText: {
    ...TabularType,
    fontSize: 16,
    lineHeight: 21,
  },
  // Lines up with the words above: a 15 point index is 9 wide, then the gap after it.
  keyNote: {
    marginLeft: 9 + Spacing.sm,
    marginTop: -Spacing.xs,
  },
  rows: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  indexStack: {
    alignItems: 'center',
    gap: 4,
  },
  periodIndex: {
    borderRadius: 1,
    bottom: 2,
    height: 3,
    left: 0,
    position: 'absolute',
    width: 14,
  },
  periodTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: Spacing.xl,
  },
  periodTab: {
    justifyContent: 'center',
    minHeight: 44,
    paddingVertical: 8,
  },
  periodTabLabel: {
    ...TextPresets.label,
    fontSize: 16,
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  heroMessage: {
    ...TabularType,
    fontSize: 16,
    lineHeight: 22,
  },
  activitySection: {
    gap: Spacing.md,
  },
  sectionTitle: {
    ...TextPresets.title,
    fontSize: 20,
    lineHeight: 26,
  },
  rhythmChart: {
    flexDirection: 'row',
    marginTop: Spacing.lg,
    paddingBottom: Spacing.md,
  },
  rhythmColumn: {
    alignItems: 'center',
    flex: 1,
    gap: 7,
  },
  rhythmTrack: {
    alignItems: 'center',
    height: MAX_RHYTHM_BAR_HEIGHT,
    justifyContent: 'flex-end',
    position: 'relative',
    width: 20,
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
    ...TabularType,
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 18,
    textAlign: 'center',
  },
  insightPanel: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    flexDirection: 'row',
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  insightCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  insightTitle: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
  },
  insightBody: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.82,
    transform: [{ scale: 0.99 }],
  },
});
