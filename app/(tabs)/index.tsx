import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { DayScale, DayScaleEvent } from '@/components/ui/day-scale';
import { EmptyState } from '@/components/ui/empty-state';
import { FlowListRow, FlowPanel, FlowTopBar } from '@/components/ui/flow-primitives';
import { LoadingBlock } from '@/components/ui/loading-block';
import { dockSpring, homeRevealTiming, pressInTiming } from '@/constants/motion';
import {
  AppColors,
  ClockType,
  Fonts,
  Radius,
  Spacing,
  TextPresets,
  getAppColors,
  withAlpha,
} from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useSavedCheckpoint } from '@/hooks/use-saved-checkpoint';
import { useSnoozedUntil } from '@/hooks/use-snoozed-until';
import {
  getFailureOccurrenceTimestamp,
  getSuccessOccurrenceTimestamp,
  wasClearedEarly,
} from '@/lib/alarm-history';
import {
  ALARM_RUNTIME_CACHE_MAX_AGE_MS,
  formatAlarmRuntimeTime,
  formatRepeatSchedule,
  hydrateAlarmRuntimeForCurrentUser,
  spendGracePassForMissedCheckpoint,
} from '@/lib/alarms';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { readOfferedComebacks, rememberComebackOffer } from '@/lib/comeback';
import { ComebackMoment, getComebackMoment } from '@/lib/comeback-plan';
import { getAlarmPhaseLabel, getPrimaryAlarm } from '@/lib/dashboard';
import { canCheckInEarly } from '@/lib/early-check-in';
import { haptics } from '@/lib/haptics';
import {
  getNotificationPermissionState,
  isNotificationPermissionEnabled,
} from '@/lib/notifications';
import { ProgressSummary, getProgressSummary } from '@/lib/progress';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm, FailureHistoryEntry, SuccessHistoryEntry } from '@/types/alarm';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type HomeState = {
  alarms: Alarm[];
  comeback: ComebackMoment | null;
  currentStreak: number;
  lifetimeAlarmCreations: number;
  progressSummary: ProgressSummary | null;
  successHistory: SuccessHistoryEntry[];
  failureHistory: FailureHistoryEntry[];
  notificationsEnabled: boolean;
};

type TimelineItem = {
  id: string;
  alarmId: string;
  title: string;
  detail: string;
  statusLabel: string;
  tone: 'success' | 'danger' | 'warning' | 'primary';
  sortAt: number;
  timeLabel: string;
  destination: 'ringing' | 'checkpoint' | 'missed';
  /** A miss a Grace Pass was used on. Shown, but not counted against the day. */
  isForgiven?: boolean;
};

type HeroMood = 'calm' | 'soon' | 'live' | 'cleared' | 'missed';

const HORIZON_PROXIMITY_WINDOW_MS = 12 * 60 * 60 * 1000;

function formatTodayTitleDate(day = new Date()) {
  return day.toLocaleDateString([], {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}

function formatReachWindow(alarm: Alarm) {
  const start = alarm.scheduledFor
    ? new Date(alarm.scheduledFor)
    : (() => {
        const date = new Date();
        date.setHours(alarm.hour, alarm.minute, 0, 0);
        return date;
      })();

  if (Number.isNaN(start.getTime())) {
    return 'Choose a time for this checkpoint.';
  }

  const end = new Date(start.getTime() + alarm.gracePeriodSeconds * 1000);
  const startLabel = start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const endLabel = end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return `${startLabel} – ${endLabel}`;
}

function getLocalDayOffset(date: Date, now = new Date()) {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((startOfTarget - startOfToday) / 86_400_000);
}

function getRepeatShortLabel(alarm: Pick<Alarm, 'repeatSchedule' | 'repeatDays'>) {
  if (alarm.repeatSchedule === 'once') {
    return 'One-time';
  }

  return alarm.repeatSchedule === 'daily' ? 'Daily' : formatRepeatSchedule(alarm);
}

function formatDueDistance(timestamp: string | number | Date, now = new Date()) {
  const distanceMs = new Date(timestamp).getTime() - now.getTime();

  if (distanceMs <= 0) {
    return 'Ringing now';
  }

  const totalMinutes = Math.max(1, Math.round(distanceMs / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remainingHours = hours % 24;
    return remainingHours === 0 ? `Due in ${days}d` : `Due in ${days}d ${remainingHours}h`;
  }

  if (hours === 0) {
    return `Due in ${minutes}m`;
  }

  if (minutes === 0) {
    return `Due in ${hours}h`;
  }

  return `Due in ${hours}h ${minutes}m`;
}

/** Null once the reminder is due, when the checkpoint is simply ringing again. */
function formatSnoozedUntil(snoozedUntil: number | undefined, now: Date) {
  return snoozedUntil && snoozedUntil > now.getTime()
    ? `Reminding you at ${formatTimelineTime(snoozedUntil)}`
    : null;
}

function getHeroPresentation(
  alarm: Alarm | null,
  phaseLabel: string,
  now = new Date(),
  snoozedUntil?: number
) {
  if (!alarm) {
    return {
      badgeLabel: phaseLabel,
      countdownReadout: null as string | null,
      dayHeadline: null as string | null,
      detail: 'Choose the place or object you will prove.',
      isFutureDay: false,
      kicker: 'NEXT CHECKPOINT',
      mood: 'calm' as HeroMood,
      proximityProgress: null as number | null,
    };
  }

  if (phaseLabel === 'Cleared') {
    return {
      badgeLabel: 'Cleared',
      countdownReadout: 'Cleared today',
      dayHeadline: null,
      detail: 'You completed this checkpoint today.',
      isFutureDay: false,
      kicker: 'COMPLETED',
      mood: 'cleared' as HeroMood,
      proximityProgress: 1,
    };
  }

  if (phaseLabel === 'Missed') {
    return {
      badgeLabel: 'Missed',
      countdownReadout: 'Window closed',
      dayHeadline: null,
      detail: 'This run was missed. Open it to recover or reschedule.',
      isFutureDay: false,
      kicker: 'MISSED',
      mood: 'missed' as HeroMood,
      proximityProgress: null,
    };
  }

  const scheduledAt = alarm.scheduledFor ? new Date(alarm.scheduledFor) : null;
  const hasValidSchedule = Boolean(scheduledAt && !Number.isNaN(scheduledAt.getTime()));
  const reachWindow = formatReachWindow(alarm);
  const repeatLabel = getRepeatShortLabel(alarm);

  if (phaseLabel === 'Check in now') {
    let remainingRatio = 0.72;
    if (hasValidSchedule && scheduledAt) {
      const graceMs = Math.max(1000, alarm.gracePeriodSeconds * 1000);
      const deadlineMs = scheduledAt.getTime() + graceMs;
      const remainingMs = Math.max(0, deadlineMs - now.getTime());
      remainingRatio = Math.max(0.06, Math.min(1, remainingMs / graceMs));
    }

    const snoozeLabel = formatSnoozedUntil(snoozedUntil, now);

    return {
      badgeLabel: snoozeLabel ? 'Snoozed' : 'Live',
      countdownReadout: snoozeLabel ?? 'Ringing now',
      dayHeadline: null,
      detail: snoozeLabel ? reachWindow : `Window open · ${reachWindow}`,
      isFutureDay: false,
      kicker: 'READY TO CHECK IN',
      mood: 'live' as HeroMood,
      proximityProgress: remainingRatio,
    };
  }

  if (!hasValidSchedule || !scheduledAt) {
    return {
      badgeLabel: phaseLabel,
      countdownReadout: null,
      dayHeadline: null,
      detail: reachWindow,
      isFutureDay: false,
      kicker: 'UP NEXT',
      mood: 'calm' as HeroMood,
      proximityProgress: null,
    };
  }

  const distanceMs = scheduledAt.getTime() - now.getTime();
  const minutesUntil = distanceMs / 60_000;
  const isSoon = minutesUntil > 0 && minutesUntil <= 30;
  const mood: HeroMood = isSoon ? 'soon' : 'calm';
  const proximityProgress =
    distanceMs > 0
      ? Math.max(0.08, Math.min(0.98, 1 - Math.min(1, distanceMs / HORIZON_PROXIMITY_WINDOW_MS)))
      : 0.98;
  const dayOffset = getLocalDayOffset(scheduledAt, now);

  if (dayOffset <= 0) {
    return {
      badgeLabel: isSoon ? 'Soon' : 'Today',
      countdownReadout: formatDueDistance(scheduledAt, now),
      dayHeadline: null,
      detail: `${reachWindow} · ${repeatLabel}`,
      isFutureDay: false,
      kicker: isSoon ? 'COMING UP SOON' : 'UP NEXT',
      mood,
      proximityProgress,
    };
  }

  if (dayOffset === 1) {
    return {
      badgeLabel: isSoon ? 'Soon' : 'Tomorrow',
      countdownReadout: formatDueDistance(scheduledAt, now),
      // The status pill already says "Tomorrow"; a second headline would repeat it.
      dayHeadline: null,
      detail: `${scheduledAt.toLocaleDateString([], {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
      })} · ${reachWindow}`,
      isFutureDay: true,
      kicker: isSoon ? 'COMING UP SOON' : 'UP NEXT',
      mood,
      proximityProgress,
    };
  }

  const laterLabel = scheduledAt.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  return {
    badgeLabel: 'Scheduled',
    countdownReadout: formatDueDistance(scheduledAt, now),
    dayHeadline: laterLabel,
    detail: `${reachWindow} · ${repeatLabel}`,
    isFutureDay: true,
    kicker: 'UP NEXT',
    mood: 'calm' as HeroMood,
    proximityProgress: 0.1,
  };
}

function formatTimelineTime(timestamp: string | number | Date) {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getScheduledDateForToday(alarm: Alarm, day = new Date()) {
  if (alarm.scheduledFor) {
    return new Date(alarm.scheduledFor);
  }

  const scheduledDate = new Date(day);
  scheduledDate.setHours(alarm.hour, alarm.minute, 0, 0);
  return scheduledDate;
}

function isSameLocalDay(timestamp: string, day = new Date()) {
  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime())) {
    return false;
  }

  return (
    date.getFullYear() === day.getFullYear() &&
    date.getMonth() === day.getMonth() &&
    date.getDate() === day.getDate()
  );
}

function getTodayClears(successHistory: SuccessHistoryEntry[]) {
  return successHistory.filter((entry) => isSameLocalDay(getSuccessOccurrenceTimestamp(entry)));
}

function getTodayMisses(failureHistory: FailureHistoryEntry[]) {
  return failureHistory.filter((entry) => isSameLocalDay(getFailureOccurrenceTimestamp(entry)));
}

function normalizeTimelineTimestampKey(timestamp?: string) {
  if (!timestamp) {
    return undefined;
  }

  const timestampMs = new Date(timestamp).getTime();

  return Number.isNaN(timestampMs) ? timestamp.trim() : new Date(timestampMs).toISOString();
}

function getTimelineOccurrenceKey(
  alarmId: string,
  scheduledFor: string | undefined,
  outcome: 'confirmed' | 'missed',
  resolvedAt: string
) {
  return `${alarmId}::${normalizeTimelineTimestampKey(scheduledFor) ?? `resolved:${normalizeTimelineTimestampKey(resolvedAt) ?? 'unknown'}`}::${outcome}`;
}

function shouldPreferTimelineEntry(existingResolvedAt: string, incomingResolvedAt: string) {
  return new Date(incomingResolvedAt).getTime() < new Date(existingResolvedAt).getTime();
}

function getUniqueTodayClears(successHistory: SuccessHistoryEntry[]) {
  const entriesByKey = new Map<string, SuccessHistoryEntry>();

  for (const entry of getTodayClears(successHistory)) {
    const key = getTimelineOccurrenceKey(
      entry.alarmId,
      entry.scheduledFor,
      'confirmed',
      entry.confirmedAt
    );
    const existingEntry = entriesByKey.get(key);

    if (!existingEntry || shouldPreferTimelineEntry(existingEntry.confirmedAt, entry.confirmedAt)) {
      entriesByKey.set(key, entry);
    }
  }

  return [...entriesByKey.values()];
}

function getUniqueTodayMisses(failureHistory: FailureHistoryEntry[]) {
  const entriesByKey = new Map<string, FailureHistoryEntry>();

  for (const entry of getTodayMisses(failureHistory)) {
    const key = getTimelineOccurrenceKey(
      entry.alarmId,
      entry.scheduledFor,
      'missed',
      entry.failedAt
    );
    const existingEntry = entriesByKey.get(key);

    if (!existingEntry || shouldPreferTimelineEntry(existingEntry.failedAt, entry.failedAt)) {
      entriesByKey.set(key, entry);
    }
  }

  return [...entriesByKey.values()];
}

function getTodayTimeline(
  successHistory: SuccessHistoryEntry[],
  failureHistory: FailureHistoryEntry[],
  alarms: Alarm[],
  now = new Date(),
  snoozedUntil: ReadonlyMap<string, number> = new Map()
) {
  const todayClears = getUniqueTodayClears(successHistory);
  const todayMisses = getUniqueTodayMisses(failureHistory);
  const resolvedAlarmIds = new Set([
    ...todayClears.map((entry) => entry.alarmId),
    ...todayMisses.map((entry) => entry.alarmId),
  ]);
  const clearedItems = todayClears.map<TimelineItem>((entry) => ({
    id: `success-${entry.alarmId}-${entry.confirmedAt}`,
    alarmId: entry.alarmId,
    title: entry.label,
    detail: wasClearedEarly(entry) ? 'Checked in early' : `Checked in · ${entry.timeToScanSeconds}s`,
    statusLabel: 'Done',
    tone: 'success',
    sortAt: new Date(getSuccessOccurrenceTimestamp(entry)).getTime(),
    timeLabel: formatTimelineTime(getSuccessOccurrenceTimestamp(entry)),
    destination: 'checkpoint',
  }));
  const missedItems = todayMisses.map<TimelineItem>((entry) => ({
    id: `miss-${entry.alarmId}-${entry.failedAt}`,
    alarmId: entry.alarmId,
    title: entry.label,
    detail: entry.gracedAt ? 'Missed · Grace Pass used' : 'Missed',
    statusLabel: entry.gracedAt ? 'Forgiven' : 'Missed',
    isForgiven: Boolean(entry.gracedAt),
    tone: 'danger',
    sortAt: new Date(getFailureOccurrenceTimestamp(entry)).getTime(),
    timeLabel: formatTimelineTime(getFailureOccurrenceTimestamp(entry)),
    destination: 'missed',
  }));

  const scheduledItems = alarms
    .filter((alarm) => alarm.isActive && !resolvedAlarmIds.has(alarm.id))
    .map((alarm) => {
      const scheduledDate = getScheduledDateForToday(alarm, now);
      return { alarm, scheduledDate };
    })
    .filter(({ scheduledDate }) => isSameLocalDay(scheduledDate.toISOString(), now))
    .map<TimelineItem>(({ alarm, scheduledDate }) => {
      const isDue = now.getTime() >= scheduledDate.getTime();
      return {
        id: `scheduled-${alarm.id}`,
        alarmId: alarm.id,
        title: alarm.label,
        detail: formatSnoozedUntil(snoozedUntil.get(alarm.id), now) ?? formatDueDistance(scheduledDate, now),
        statusLabel: isDue ? 'Live' : 'Soon',
        tone: isDue ? 'warning' : 'primary',
        sortAt: scheduledDate.getTime(),
        timeLabel: formatTimelineTime(scheduledDate),
        destination: isDue ? 'ringing' : 'checkpoint',
      };
    });

  return [...clearedItems, ...missedItems, ...scheduledItems].sort(
    (left, right) => left.sortAt - right.sortAt
  );
}

function getUpcomingAlarms(alarms: Alarm[], primaryAlarmId?: string, nowMs = Date.now()) {
  return [...alarms]
    .filter((alarm) => alarm.isActive && alarm.id !== primaryAlarmId)
    .sort((left, right) => {
      const leftTime = left.scheduledFor
        ? new Date(left.scheduledFor).getTime()
        : Number.MAX_SAFE_INTEGER;
      const rightTime = right.scheduledFor
        ? new Date(right.scheduledFor).getTime()
        : Number.MAX_SAFE_INTEGER;
      return leftTime - rightTime;
    })
    .filter((alarm) => !alarm.scheduledFor || new Date(alarm.scheduledFor).getTime() >= nowMs)
    .slice(0, 3);
}

function getWeeklyReliabilityCopy(progressSummary: ProgressSummary | null) {
  const weeklyStats = progressSummary?.weeklyStats;

  if (!weeklyStats || weeklyStats.attempts === 0) {
    return {
      value: '0%',
      helper: 'No attempts yet',
      progress: 0,
    };
  }

  return {
    value: `${weeklyStats.completionRate}%`,
    // Rolling seven days, not the calendar week Progress uses; say so to keep the two from disagreeing.
    helper: `${weeklyStats.successes}/${weeklyStats.attempts} in the last 7 days`,
    progress: weeklyStats.completionRate / 100,
  };
}

function HomeReveal({
  children,
  delayMs = 0,
  style,
}: {
  children: ReactNode;
  delayMs?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const progress = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    cancelAnimation(progress);
    if (reduceMotion) {
      progress.set(1);
      return;
    }

    progress.set(0);
    progress.set(withDelay(delayMs, withTiming(1, homeRevealTiming)));
    return () => cancelAnimation(progress);
  }, [delayMs, progress, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => {
    const p = progress.get();
    return {
      opacity: p,
      transform: [{ translateY: interpolate(p, [0, 1], [8, 0]) }],
    };
  });

  return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
}

function SpringPressable({
  accessibilityHint,
  accessibilityLabel,
  children,
  onPress,
  scaleTo = 0.984,
  style,
}: {
  accessibilityHint?: string;
  accessibilityLabel?: string;
  children: ReactNode;
  onPress: () => void;
  scaleTo?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  return (
    <AnimatedPressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      onPressIn={() => {
        if (!reduceMotion) {
          scale.set(withTiming(scaleTo, pressInTiming));
        }
      }}
      onPressOut={() => {
        if (!reduceMotion) {
          scale.set(withSpring(1, dockSpring));
        }
      }}
      style={[style, animatedStyle]}>
      {children}
    </AnimatedPressable>
  );
}

function LiveBreathingDot({ color, pulse }: { color: string; pulse: boolean }) {
  const { reduceMotion } = useMaterialPreferences();
  const breath = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(breath);
    if (!pulse || reduceMotion) {
      breath.set(0);
      return;
    }

    breath.set(
      withRepeat(
        withSequence(
          withTiming(1, { duration: 950, easing: Easing.inOut(Easing.sin) }),
          withTiming(0, { duration: 950, easing: Easing.inOut(Easing.sin) })
        ),
        -1,
        false
      )
    );
    return () => cancelAnimation(breath);
  }, [breath, pulse, reduceMotion]);

  const haloStyle = useAnimatedStyle(() => {
    if (!pulse || reduceMotion) {
      return { opacity: 0, transform: [{ scale: 1 }] };
    }

    const p = breath.get();
    return {
      opacity: interpolate(p, [0, 1], [0.22, 0.65]),
      transform: [{ scale: interpolate(p, [0, 1], [1, 2.2]) }],
    };
  });

  return (
    <View style={styles.liveDotStage}>
      <Animated.View
        pointerEvents="none"
        style={[styles.liveDotHalo, { backgroundColor: color }, haloStyle]}
      />
      <View style={[styles.heroStatusDot, { backgroundColor: color }]} />
    </View>
  );
}

function HeroProximityBar({
  colors,
  mood,
  progress,
}: {
  colors: AppColors;
  mood: HeroMood;
  progress: number;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const clamped = Math.max(0.06, Math.min(1, progress));
  const fill = useSharedValue(reduceMotion ? clamped : 0.06);

  useEffect(() => {
    cancelAnimation(fill);
    if (reduceMotion) {
      fill.set(clamped);
      return;
    }

    fill.set(withTiming(clamped, { duration: 480, easing: Easing.out(Easing.cubic) }));
    return () => cancelAnimation(fill);
  }, [clamped, fill, reduceMotion]);

  const barStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(0.04, Math.min(1, fill.get())) }],
  }));

  const gradientColors: readonly [string, string] =
    mood === 'live'
      ? [colors.warning, colors.primary]
      : mood === 'soon'
        ? [colors.warning, colors.primaryStrong]
        : mood === 'cleared'
          ? [colors.success, colors.success]
          : [colors.primary, colors.primaryStrong];

  const trackColor =
    mood === 'live' || mood === 'soon'
      ? withAlpha(colors.warning, '24')
      : mood === 'cleared'
        ? withAlpha(colors.success, '22')
        : withAlpha(colors.primary, '1C');

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.proximityTrack, { backgroundColor: trackColor }]}>
      <Animated.View
        style={[
          styles.proximityFill,
          { transformOrigin: I18nManager.isRTL ? 'right center' : 'left center' },
          barStyle,
        ]}>
        <LinearGradient
          colors={gradientColors}
          end={{ x: 1, y: 0.5 }}
          start={{ x: 0, y: 0.5 }}
          style={StyleSheet.absoluteFillObject}
        />
      </Animated.View>
    </View>
  );
}

function MomentumStrip({
  colors,
  completedToday,
  currentStreak,
  onPress,
  totalToday,
  weeklyHelper,
  weeklyProgress,
  weeklyValue,
}: {
  colors: AppColors;
  completedToday: number;
  currentStreak: number;
  onPress: () => void;
  totalToday: number;
  weeklyHelper: string;
  weeklyProgress: number;
  weeklyValue: string;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const hasTodayPlan = totalToday > 0;
  const targetRatio = hasTodayPlan
    ? Math.min(1, completedToday / totalToday)
    : Math.min(1, weeklyProgress);
  const fill = useSharedValue(reduceMotion ? targetRatio : 0);

  useEffect(() => {
    cancelAnimation(fill);
    if (reduceMotion) {
      fill.set(targetRatio);
      return;
    }

    fill.set(
      withDelay(
        110,
        withTiming(targetRatio, { duration: 520, easing: Easing.out(Easing.cubic) })
      )
    );
    return () => cancelAnimation(fill);
  }, [fill, reduceMotion, targetRatio]);

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: fill.get() }],
  }));

  const headline = hasTodayPlan
    ? `${completedToday} of ${totalToday} cleared today`
    : `${weeklyValue} weekly clear rate`;
  const subcopy = hasTodayPlan ? `${weeklyValue} · ${weeklyHelper}` : weeklyHelper;
  const allClearedToday = hasTodayPlan && completedToday >= totalToday;

  return (
    <SpringPressable
      accessibilityLabel={`${headline}. ${currentStreak}-clear streak. Open progress history.`}
      onPress={() => {
        haptics.selection();
        onPress();
      }}>
      <FlowPanel style={styles.momentumCard} tone="muted">
        <View style={styles.momentumTopRow}>
          <View style={styles.momentumCopy}>
            <Text style={[styles.momentumEyebrow, { color: colors.textSoft }]}>MOMENTUM</Text>
            <Text style={[styles.momentumHeadline, { color: colors.text }]}>{headline}</Text>
            <Text style={[styles.momentumSubcopy, { color: colors.textSoft }]}>{subcopy}</Text>
          </View>

          <View style={styles.momentumRight}>
            <View
              style={[
                styles.streakPill,
                {
                  backgroundColor:
                    currentStreak > 0 ? colors.primarySurface : colors.elevated,
                  borderColor:
                    currentStreak > 0 ? withAlpha(colors.primary, '38') : colors.line,
                },
              ]}>
              <Ionicons
                color={currentStreak > 0 ? colors.primary : colors.muted}
                name={currentStreak > 0 ? 'flame' : 'flame-outline'}
                size={15}
              />
              <Text
                style={[
                  styles.streakPillValue,
                  { color: currentStreak > 0 ? colors.primary : colors.textSoft },
                ]}>
                {currentStreak}
              </Text>
            </View>
            <Ionicons color={colors.muted} name="chevron-forward" size={16} />
          </View>
        </View>

        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.momentumTrack, { backgroundColor: colors.line }]}>
          <Animated.View
            style={[
              styles.momentumFill,
              { transformOrigin: I18nManager.isRTL ? 'right center' : 'left center' },
              fillStyle,
            ]}>
            <LinearGradient
              colors={
                allClearedToday
                  ? [colors.success, colors.success]
                  : [colors.primary, colors.primaryStrong]
              }
              end={{ x: 1, y: 0.5 }}
              start={{ x: 0, y: 0.5 }}
              style={StyleSheet.absoluteFillObject}
            />
          </Animated.View>
        </View>
      </FlowPanel>
    </SpringPressable>
  );
}

/** Offers the banked Grace Pass after a miss the user never saw happen. */
function ComebackCard({
  colors,
  comeback,
  isSpending,
  onDismiss,
  onUse,
}: {
  colors: AppColors;
  comeback: ComebackMoment;
  isSpending: boolean;
  onDismiss: (comeback: ComebackMoment) => Promise<void>;
  onUse: (comeback: ComebackMoment) => Promise<void>;
}) {
  return (
    <HomeReveal>
      <FlowPanel style={styles.comebackCard} tone="warning">
        <View style={styles.comebackHeader}>
          <Ionicons color={colors.warning} name="ticket" size={20} />
          <View style={styles.comebackCopy}>
            <Text style={[styles.comebackTitle, { color: colors.text }]}>You missed {comeback.label}</Text>
            <Text style={[styles.comebackBody, { color: colors.textSoft }]}>
              Use your Grace Pass to keep your {comeback.preservedStreak}-clear streak.
            </Text>
          </View>
        </View>
        <View style={styles.comebackActions}>
          <AppButton
            disabled={isSpending}
            label={isSpending ? 'Using pass…' : `Keep ${comeback.preservedStreak}`}
            onPress={() => void onUse(comeback)}
            size="compact"
            style={styles.comebackAction}
          />
          <AppButton
            disabled={isSpending}
            label="Not now"
            onPress={() => void onDismiss(comeback)}
            size="compact"
            style={styles.comebackAction}
            variant="secondary"
          />
        </View>
      </FlowPanel>
    </HomeReveal>
  );
}

export default function TodayScreen() {
  const router = useRouter();
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const isDark = colorScheme === 'dark';
  const hasLoadedHomeRef = useRef(false);
  const loadHomeRequestRef = useRef(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [previewAlarmId, setPreviewAlarmId] = useState<string | null>(null);
  const { alert } = useAppDialog();
  const [isSpendingGracePass, setIsSpendingGracePass] = useState(false);
  const [state, setState] = useState<HomeState>({
    alarms: [],
    comeback: null,
    currentStreak: 0,
    lifetimeAlarmCreations: 0,
    progressSummary: null,
    successHistory: [],
    failureHistory: [],
    notificationsEnabled: true,
  });
  const savedCheckpoint = useSavedCheckpoint(state.alarms);
  const snoozedUntil = useSnoozedUntil(state.alarms);

  useEffect(() => {
    const interval = setInterval(() => {
      setNowTick(Date.now());
    }, 15_000);
    return () => clearInterval(interval);
  }, []);

  const loadHome = useCallback(async () => {
    const requestId = loadHomeRequestRef.current + 1;
    loadHomeRequestRef.current = requestId;

    if (!hasLoadedHomeRef.current) {
      setIsLoading(true);
    }

    try {
      const [store, notificationPermissionState, offeredComebacks] = await Promise.all([
        hydrateAlarmRuntimeForCurrentUser({ maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS }),
        getNotificationPermissionState(),
        readOfferedComebacks(),
      ]);

      if (loadHomeRequestRef.current === requestId) {
        setLoadError('');
        setState({
          alarms: store.alarms,
          comeback: getComebackMoment(store, offeredComebacks),
          currentStreak: store.currentStreak,
          lifetimeAlarmCreations: store.lifetimeAlarmCreations,
          progressSummary: getProgressSummary(store),
          successHistory: store.successHistory,
          failureHistory: store.failureHistory,
          notificationsEnabled: isNotificationPermissionEnabled(notificationPermissionState),
        });
      }
    } catch (error) {
      if (loadHomeRequestRef.current === requestId) {
        setLoadError(
          error instanceof Error ? error.message : 'Today could not be loaded right now.'
        );
      }
    } finally {
      if (loadHomeRequestRef.current === requestId) {
        hasLoadedHomeRef.current = true;
        setIsLoading(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setNowTick(Date.now());
      void loadHome();
    }, [loadHome])
  );

  const handleDismissComeback = async (comeback: ComebackMoment) => {
    setState((current) => ({ ...current, comeback: null }));
    await rememberComebackOffer(comeback.offerKey).catch(() => null);
  };

  const handleUseGracePass = async (comeback: ComebackMoment) => {
    if (isSpendingGracePass) {
      return;
    }

    setIsSpendingGracePass(true);

    try {
      await spendGracePassForMissedCheckpoint(comeback.alarmId);
      haptics.success();
      await handleDismissComeback(comeback);

      const alarm = state.alarms.find((candidate) => candidate.id === comeback.alarmId);

      if (alarm) {
        void trackAnalyticsEvent('miss_recovery_action', {
          checkpointId: alarm.id,
          useCaseType: alarm.useCaseType,
          repeatSchedule: alarm.repeatSchedule,
          gracePeriodSeconds: alarm.gracePeriodSeconds,
          action: 'grace_pass',
        }).catch(() => null);
      }
    } catch (error) {
      haptics.error();
      void alert({
        title: 'Unable to use Grace Pass',
        description: error instanceof Error ? error.message : 'The Grace Pass could not be used right now.',
        tone: 'warning',
      });
    } finally {
      setIsSpendingGracePass(false);
      await loadHome();
    }
  };

  const nowDate = useMemo(() => new Date(nowTick), [nowTick]);
  const primaryAlarm = useMemo(() => getPrimaryAlarm(state.alarms), [state.alarms]);
  const alarmById = useMemo(
    () => new Map(state.alarms.map((alarm) => [alarm.id, alarm])),
    [state.alarms]
  );

  const previewAlarm = useMemo(
    () => (previewAlarmId ? alarmById.get(previewAlarmId) ?? null : null),
    [alarmById, previewAlarmId]
  );

  useEffect(() => {
    if (previewAlarmId && !alarmById.has(previewAlarmId)) {
      setPreviewAlarmId(null);
    }
  }, [alarmById, previewAlarmId]);

  const focusedAlarm = previewAlarm ?? primaryAlarm;
  const isPreviewingOther = Boolean(
    previewAlarm && primaryAlarm && previewAlarm.id !== primaryAlarm.id
  );
  const focusedPhaseLabel = getAlarmPhaseLabel(focusedAlarm);
  const hero = useMemo(
    () =>
      getHeroPresentation(
        focusedAlarm,
        focusedPhaseLabel,
        nowDate,
        focusedAlarm ? snoozedUntil.get(focusedAlarm.id) : undefined
      ),
    [focusedAlarm, focusedPhaseLabel, nowDate, snoozedUntil]
  );

  const weeklyReliability = getWeeklyReliabilityCopy(state.progressSummary);
  const todayTimeline = useMemo(
    () => getTodayTimeline(state.successHistory, state.failureHistory, state.alarms, nowDate, snoozedUntil),
    [nowDate, snoozedUntil, state.alarms, state.failureHistory, state.successHistory]
  );
  const dayScaleEvents = useMemo<DayScaleEvent[]>(
    () =>
      todayTimeline.map((item) => {
        const timestamp = new Date(item.sortAt);
        const minutesOfDay = Number.isFinite(timestamp.getTime())
          ? timestamp.getHours() * 60 + timestamp.getMinutes()
          : 0;
        const status: DayScaleEvent['status'] =
          item.tone === 'success'
            ? 'completed'
            : item.tone === 'danger'
              ? 'missed'
              : item.tone === 'warning'
                ? 'ringing'
                : 'upcoming';

        return {
          id: item.id,
          alarmId: item.alarmId,
          minutesOfDay,
          status,
        };
      }),
    [todayTimeline]
  );

  const completedTodayCount = useMemo(
    () => todayTimeline.filter((item) => item.tone === 'success').length,
    [todayTimeline]
  );
  const totalTodayCount = todayTimeline.filter((item) => !item.isForgiven).length;
  const upcomingAlarms = useMemo(
    () => getUpcomingAlarms(state.alarms, primaryAlarm?.id, nowTick),
    [nowTick, primaryAlarm?.id, state.alarms]
  );

  const canCheckIn =
    focusedPhaseLabel === 'Check in now' ||
    (focusedAlarm !== null && canCheckInEarly(focusedAlarm, nowTick));
  const heroActionLabel =
    focusedPhaseLabel === 'Check in now' ? 'Check in now' : canCheckIn ? 'Check in early' : 'View checkpoint';

  const handleHeroPrimaryPress = useCallback(() => {
    if (focusedAlarm && canCheckIn) {
      haptics.medium();
      router.push(`/ringing?alarmId=${focusedAlarm.id}`);
      return;
    }

    haptics.selection();
    if (focusedAlarm) {
      router.push(`/checkpoint/${focusedAlarm.id}`);
      return;
    }

    router.push({ pathname: '/create', params: { returnTo: '/' } });
  }, [canCheckIn, focusedAlarm, router]);

  const handleTogglePreview = useCallback(
    (alarmId: string) => {
      haptics.selection();
      setPreviewAlarmId((current) => {
        if (current === alarmId) {
          return null;
        }
        if (primaryAlarm?.id === alarmId && current === null) {
          return null;
        }
        return alarmId;
      });
    },
    [primaryAlarm?.id]
  );

  const handleCreateCheckpoint = useCallback(() => {
    router.push({ pathname: '/create', params: { returnTo: '/' } });
  }, [router]);

  const showTopCreateAction = !isLoading && !loadError && state.alarms.length > 0;

  const heroAmbientColors = useMemo<readonly [string, string, string]>(() => {
    switch (hero.mood) {
      case 'live':
        return [
          withAlpha(colors.warning, isDark ? '30' : '26'),
          withAlpha(colors.primary, isDark ? '1B' : '12'),
          'rgba(0, 0, 0, 0)',
        ];
      case 'soon':
        return [
          withAlpha(colors.warning, isDark ? '26' : '20'),
          withAlpha(colors.glow, isDark ? '16' : '18'),
          'rgba(0, 0, 0, 0)',
        ];
      case 'cleared':
        return [
          withAlpha(colors.success, isDark ? '1E' : '14'),
          withAlpha(colors.glow, isDark ? '0E' : '0A'),
          'rgba(0, 0, 0, 0)',
        ];
      case 'missed':
        return [
          withAlpha(colors.danger, isDark ? '1E' : '14'),
          withAlpha(colors.primary, isDark ? '0A' : '06'),
          'rgba(0, 0, 0, 0)',
        ];
      default:
        return [
          withAlpha(colors.glow, isDark ? '22' : '2C'),
          withAlpha(colors.primary, isDark ? '10' : '0A'),
          'rgba(0, 0, 0, 0)',
        ];
    }
  }, [colors.danger, colors.glow, colors.primary, colors.success, colors.warning, hero.mood, isDark]);

  const statusToneColor =
    hero.mood === 'cleared'
      ? colors.success
      : hero.mood === 'missed'
        ? colors.danger
        : hero.mood === 'live' || hero.mood === 'soon'
          ? colors.warning
          : colors.primary;

  const statusSurfaceColor =
    hero.mood === 'cleared'
      ? colors.successSurface
      : hero.mood === 'missed'
        ? colors.dangerSurface
        : hero.mood === 'live' || hero.mood === 'soon'
          ? colors.warningSurface
          : colors.primarySurface;

  return (
    <AppScreen hasDock contentStyle={styles.screenContent}>
      <FlowTopBar
        onRightPress={showTopCreateAction ? handleCreateCheckpoint : undefined}
        rightAccessibilityLabel={showTopCreateAction ? 'Create checkpoint' : undefined}
        rightIcon={showTopCreateAction ? 'add' : undefined}
        rightTone="primary"
        subtitle={formatTodayTitleDate(nowDate)}
        statusMessage={savedCheckpoint ? `Saved · ${savedCheckpoint.label}` : undefined}
        title="Today"
      />

      {!isLoading && !loadError && state.alarms.length > 0 && !state.notificationsEnabled ? (
        <FlowListRow
          description="Active checkpoints cannot remind you until notifications are enabled in device settings."
          leading={<Ionicons color={colors.danger} name="notifications-off-outline" size={20} />}
          onPress={() => router.push('/account')}
          statusLabel="Fix"
          statusTone="danger"
          title="Checkpoint reminders are off"
        />
      ) : null}

      {isLoading ? (
        <LoadingBlock
          description="Checking your next checkpoint and latest check-in."
          layout="hero"
          style={styles.loadingHero}
          title="Loading today"
          tone="canvas"
        />
      ) : loadError ? (
        <EmptyState
          actionLabel="Try again"
          description={loadError}
          icon="alert-circle-outline"
          onAction={() => void loadHome()}
          title="Today could not be loaded"
          tone="danger"
        />
      ) : state.alarms.length === 0 ? (
        <HomeReveal delayMs={0}>
          <FlowPanel style={styles.emptyHeroPanel} tone="primary">
            <LinearGradient
              colors={[
                withAlpha(colors.glow, isDark ? '24' : '30'),
                withAlpha(colors.primary, isDark ? '0E' : '08'),
                'rgba(0, 0, 0, 0)',
              ]}
              end={{ x: 0.9, y: 1 }}
              pointerEvents="none"
              start={{ x: 0.1, y: 0 }}
              style={StyleSheet.absoluteFillObject}
            />
            <View style={styles.emptyHeaderRow}>
              <Text style={[styles.dueKicker, { color: colors.primary }]}>
                YOUR 24-HOUR HORIZON
              </Text>
              <View style={[styles.heroStatus, { backgroundColor: colors.primarySurface }]}>
                <View style={[styles.heroStatusDot, { backgroundColor: colors.primary }]} />
                <Text style={[styles.heroStatusText, { color: colors.primary }]}>Ready</Text>
              </View>
            </View>

            <Text style={[styles.emptyEditorialTitle, { color: colors.text }]}>
              No checkpoints yet
            </Text>
            <Text style={[styles.emptyEditorialBody, { color: colors.textSoft }]}>
              Anchor one routine to a real place or moment. Your day horizon lights up the moment
              you schedule your first checkpoint.
            </Text>

            <DayScale activeAlarm={null} isEmptyPreview now={nowDate} />

            <AppButton
              icon="add"
              label="Create checkpoint"
              onPress={handleCreateCheckpoint}
              style={styles.emptyAction}
            />
          </FlowPanel>
        </HomeReveal>
      ) : (
        <>
          {state.comeback ? (
            <ComebackCard
              colors={colors}
              comeback={state.comeback}
              isSpending={isSpendingGracePass}
              onDismiss={handleDismissComeback}
              onUse={handleUseGracePass}
            />
          ) : null}

          <HomeReveal delayMs={0}>
            <FlowPanel
              style={[
                styles.heroPanel,
                hero.mood === 'live' && {
                  borderColor: withAlpha(colors.warning, '85'),
                  borderWidth: 1.5,
                },
                hero.mood === 'soon' && {
                  borderColor: withAlpha(colors.warning, '4D'),
                },
              ]}
              tone="primary">
              <LinearGradient
                colors={heroAmbientColors}
                end={{ x: 0.92, y: 1 }}
                pointerEvents="none"
                start={{ x: 0.08, y: 0 }}
                style={StyleSheet.absoluteFillObject}
              />

              <View style={styles.heroHeader}>
                <Text style={[styles.dueKicker, { color: statusToneColor }]}>
                  {isPreviewingOther ? 'HORIZON PREVIEW' : hero.kicker}
                </Text>

                <View style={styles.heroHeaderBadges}>
                  {isPreviewingOther ? (
                    <Pressable
                      accessibilityLabel="Return to next checkpoint"
                      accessibilityRole="button"
                      onPress={() => {
                        haptics.selection();
                        setPreviewAlarmId(null);
                      }}
                      style={({ pressed }) => [
                        styles.previewResetPill,
                        {
                          backgroundColor: colors.elevated,
                          borderColor: colors.line,
                        },
                        pressed && styles.pressed,
                      ]}>
                      <Ionicons color={colors.textSoft} name="return-up-back" size={12} />
                      <Text style={[styles.previewResetText, { color: colors.textSoft }]}>
                        Next
                      </Text>
                    </Pressable>
                  ) : null}

                  <View style={[styles.heroStatus, { backgroundColor: statusSurfaceColor }]}>
                    <LiveBreathingDot color={statusToneColor} pulse={hero.mood === 'live'} />
                    <Text style={[styles.heroStatusText, { color: statusToneColor }]}>
                      {hero.badgeLabel}
                    </Text>
                  </View>
                </View>
              </View>

              {hero.dayHeadline ? (
                <Text style={[styles.heroDay, { color: colors.primary }]}>{hero.dayHeadline}</Text>
              ) : null}

              <Text
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.3}
                numberOfLines={1}
                style={[
                  styles.heroTime,
                  { color: colors.text },
                  hero.dayHeadline ? styles.heroTimeWithDay : null,
                ]}>
                {focusedAlarm ? formatAlarmRuntimeTime(focusedAlarm) : '—'}
              </Text>

              <Text numberOfLines={2} style={[styles.heroTitle, { color: colors.text }]}>
                {focusedAlarm ? focusedAlarm.label : 'Create checkpoint'}
              </Text>

              <View style={styles.heroCountdownRow}>
                {hero.countdownReadout ? (
                  <Text style={[styles.heroCountdown, { color: statusToneColor }]}>
                    {hero.countdownReadout}
                  </Text>
                ) : null}
                <Text numberOfLines={1} style={[styles.heroBody, { color: colors.textSoft }]}>
                  {hero.countdownReadout ? `· ${hero.detail}` : hero.detail}
                </Text>
              </View>

              {hero.proximityProgress !== null ? (
                <HeroProximityBar
                  colors={colors}
                  mood={hero.mood}
                  progress={hero.proximityProgress}
                />
              ) : null}

              <DayScale
                activeAlarm={focusedAlarm}
                events={dayScaleEvents}
                isLive={hero.mood === 'live'}
                now={nowDate}
              />

              <SpringPressable
                accessibilityLabel={
                  canCheckIn
                    ? heroActionLabel
                    : hero.isFutureDay
                      ? `View checkpoint for ${hero.dayHeadline}`
                      : 'Open checkpoint'
                }
                onPress={handleHeroPrimaryPress}
                style={[
                  styles.checkInButton,
                  {
                    backgroundColor: canCheckIn ? colors.primary : colors.panelMuted,
                  },
                ]}>
                <Text
                  style={[
                    styles.checkInLabel,
                    {
                      color: canCheckIn ? colors.primaryText : colors.text,
                    },
                  ]}>
                  {heroActionLabel}
                </Text>
                <Ionicons
                  color={canCheckIn ? colors.primaryText : colors.text}
                  name="arrow-forward"
                  size={16}
                />
              </SpringPressable>
            </FlowPanel>
          </HomeReveal>

          <HomeReveal delayMs={45}>
            <MomentumStrip
              colors={colors}
              completedToday={completedTodayCount}
              currentStreak={state.currentStreak}
              onPress={() => router.push('/history')}
              totalToday={totalTodayCount}
              weeklyHelper={weeklyReliability.helper}
              weeklyProgress={weeklyReliability.progress}
              weeklyValue={weeklyReliability.value}
            />
          </HomeReveal>

          <HomeReveal delayMs={90} style={styles.todaySection}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>Today&apos;s plan</Text>
              <Text style={[styles.sectionCount, { color: colors.textSoft }]}>
                {todayTimeline.length}{' '}
                {todayTimeline.length === 1 ? 'checkpoint' : 'checkpoints'}
              </Text>
            </View>
            <FlowPanel style={styles.timelineList} tone="muted">
              {todayTimeline.length > 0 ? (
                todayTimeline.map((item, index) => {
                  const canPreviewOnHorizon =
                    todayTimeline.length > 1 && alarmById.has(item.alarmId) && !canRecover(item);
                  const isFocusedOnHorizon = focusedAlarm?.id === item.alarmId;

                  return (
                    <TimelineRow
                      canPreview={canPreviewOnHorizon}
                      isFocused={isFocusedOnHorizon}
                      item={item}
                      key={item.id}
                      onPreviewPress={
                        canPreviewOnHorizon ? () => handleTogglePreview(item.alarmId) : undefined
                      }
                      onPress={() => {
                        if (item.destination === 'ringing') {
                          haptics.medium();
                          router.push(`/ringing?alarmId=${item.alarmId}`);
                          return;
                        }

                        haptics.selection();
                        if (item.destination === 'missed') {
                          router.push(`/missed?alarmId=${item.alarmId}`);
                          return;
                        }

                        router.push(`/checkpoint/${item.alarmId}`);
                      }}
                      showLine={index < todayTimeline.length - 1}
                    />
                  );
                })
              ) : (
                <Text style={[styles.emptyCopy, { color: colors.textSoft }]}>
                  Proof events will appear here as the day unfolds.
                </Text>
              )}
            </FlowPanel>
          </HomeReveal>

          {upcomingAlarms.length > 0 ? (
            <HomeReveal delayMs={135} style={styles.todaySection}>
              <View style={styles.sectionHeader}>
                <Text style={[styles.sectionTitle, { color: colors.text }]}>Coming up</Text>
                <Text style={[styles.sectionCount, { color: colors.textSoft }]}>
                  {upcomingAlarms.length} next
                </Text>
              </View>
              <View style={styles.upcomingList}>
                {upcomingAlarms.slice(0, 2).map((alarm) => (
                  <UpcomingCheckpointCard
                    alarm={alarm}
                    isFocused={focusedAlarm?.id === alarm.id}
                    key={alarm.id}
                    onPreviewPress={() => handleTogglePreview(alarm.id)}
                    onPress={() => {
                      haptics.selection();
                      router.push(`/checkpoint/${alarm.id}`);
                    }}
                  />
                ))}
              </View>
            </HomeReveal>
          ) : null}
        </>
      )}
    </AppScreen>
  );
}

function UpcomingCheckpointCard({
  alarm,
  isFocused,
  onPreviewPress,
  onPress,
}: {
  alarm: Alarm;
  isFocused: boolean;
  onPreviewPress: () => void;
  onPress: () => void;
}) {
  const colors = getAppColors(useColorScheme());
  const dateLabel = alarm.scheduledFor
    ? new Date(alarm.scheduledFor).toLocaleDateString([], {
        day: 'numeric',
        month: 'short',
        weekday: 'short',
      })
    : 'Next run';

  return (
    <View
      style={[
        styles.upcomingCard,
        {
          backgroundColor: colors.panelMuted,
          borderColor: isFocused ? withAlpha(colors.primary, '66') : colors.line,
        },
      ]}>
      <SpringPressable
        accessibilityLabel={`${alarm.label}. ${dateLabel} at ${formatAlarmRuntimeTime(alarm)}`}
        onPress={onPress}
        style={styles.upcomingMainAction}>
        <View style={[styles.upcomingIcon, { backgroundColor: colors.primarySurface }]}>
          <Ionicons color={colors.primary} name="alarm-outline" size={19} />
        </View>
        <View style={styles.upcomingCopy}>
          <Text numberOfLines={1} style={[styles.upcomingTitle, { color: colors.text }]}>
            {alarm.label}
          </Text>
          <View style={styles.upcomingMeta}>
            <View style={[styles.upcomingDot, { backgroundColor: colors.primary }]} />
            <Text style={[styles.upcomingDate, { color: colors.textSoft }]}>{dateLabel}</Text>
          </View>
        </View>
        <View style={styles.upcomingTimeWrap}>
          <Text style={[styles.upcomingTime, { color: colors.text }]}>
            {formatAlarmRuntimeTime(alarm)}
          </Text>
          <Ionicons color={colors.muted} name="chevron-forward" size={16} />
        </View>
      </SpringPressable>
      <Pressable
        accessibilityLabel={`Preview ${alarm.label} on day horizon`}
        accessibilityRole="button"
        accessibilityState={{ selected: isFocused }}
        hitSlop={8}
        onPress={onPreviewPress}
        style={({ pressed }) => [
          styles.horizonPinButton,
          {
            backgroundColor: isFocused ? colors.primarySurface : 'transparent',
          },
          pressed && styles.pressed,
        ]}>
        <Ionicons
          color={isFocused ? colors.primary : colors.muted}
          name={isFocused ? 'eye' : 'eye-outline'}
          size={16}
        />
      </Pressable>
    </View>
  );
}

/** A miss that still counts and can be acted on. */
function canRecover(item: TimelineItem) {
  return item.destination === 'missed' && !item.isForgiven;
}

function TimelineRow({
  canPreview,
  isFocused,
  item,
  onPreviewPress,
  onPress,
  showLine,
}: {
  canPreview: boolean;
  isFocused: boolean;
  item: TimelineItem;
  onPreviewPress?: () => void;
  onPress: () => void;
  showLine: boolean;
}) {
  const colors = getAppColors(useColorScheme());
  const dotColor =
    item.tone === 'success'
      ? colors.success
      : item.tone === 'danger'
        ? colors.danger
        : item.tone === 'warning'
          ? colors.warning
          : colors.primary;
  const isSuccess = item.tone === 'success';
  const isMissed = item.tone === 'danger';
  const showRecover = canRecover(item);

  return (
    <View
      style={[
        styles.timelineRowShell,
        isFocused && canPreview
          ? {
              backgroundColor: withAlpha(colors.primary, '10'),
              borderRadius: Radius.sm,
              marginHorizontal: -Spacing.xs,
              paddingHorizontal: Spacing.xs,
              paddingVertical: 4,
            }
          : null,
      ]}>
      <SpringPressable
        accessibilityHint={showRecover ? 'Opens ways to recover from this miss' : undefined}
        accessibilityLabel={`${item.title}. ${item.detail}. ${item.timeLabel}`}
        onPress={onPress}
        style={styles.timelineRow}>
        <View style={styles.timelineTimeColumn}>
          <Text style={[styles.timelineTime, { color: colors.textSoft }]}>{item.timeLabel}</Text>
        </View>
        <View style={styles.timelineMarkerColumn}>
          <View
            style={[
              styles.timelineDot,
              {
                backgroundColor: isSuccess || isMissed ? dotColor : colors.elevated,
                borderColor: dotColor,
              },
            ]}>
            {isSuccess ? <Ionicons color={colors.successText} name="checkmark" size={9} /> : null}
            {isMissed ? <Ionicons color={colors.dangerText} name="close" size={10} /> : null}
          </View>
          {showLine ? (
            <View style={[styles.timelineStem, { backgroundColor: colors.line }]} />
          ) : null}
        </View>
        <View style={styles.timelineCopy}>
          <Text numberOfLines={1} style={[styles.timelineTitle, { color: colors.text }]}>
            {item.title}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.timelineDetail, { color: isMissed ? colors.danger : colors.textSoft }]}>
            {item.detail}
          </Text>
        </View>
        {showRecover ? (
          <View style={[styles.timelineRecover, { backgroundColor: colors.dangerSurface }]}>
            <Text style={[styles.timelineRecoverLabel, { color: colors.danger }]}>Recover</Text>
          </View>
        ) : canPreview ? null : (
          <Ionicons color={colors.muted} name="chevron-forward" size={14} style={styles.timelineChevron} />
        )}
      </SpringPressable>
      {canPreview && onPreviewPress ? (
        <Pressable
          accessibilityLabel={`Preview ${item.title} on day horizon`}
          accessibilityRole="button"
          accessibilityState={{ selected: isFocused }}
          hitSlop={8}
          onPress={onPreviewPress}
          style={({ pressed }) => [
            styles.horizonPinButton,
            styles.timelinePinButton,
            {
              backgroundColor: isFocused ? colors.primarySurface : 'transparent',
            },
            pressed && styles.pressed,
          ]}>
          <Ionicons
            color={isFocused ? colors.primary : colors.muted}
            name={isFocused ? 'eye' : 'eye-outline'}
            size={15}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.lg,
    paddingBottom: Spacing.lg,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xs,
  },
  loadingHero: {
    minHeight: 188,
  },
  emptyHeroPanel: {
    borderRadius: Radius.xl,
    gap: Spacing.sm,
    overflow: 'hidden',
    padding: Spacing.xl,
  },
  emptyHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: Spacing.xs,
  },
  emptyEditorialTitle: {
    fontFamily: Fonts.serif,
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.7,
    lineHeight: 38,
  },
  emptyEditorialBody: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 21,
  },
  emptyAction: {
    marginTop: Spacing.md,
  },
  heroPanel: {
    borderRadius: Radius.xl,
    gap: Spacing.xs,
    overflow: 'hidden',
    padding: Spacing.xl,
  },
  heroHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: Spacing.xs,
  },
  heroHeaderBadges: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  previewResetPill: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  previewResetText: {
    ...TextPresets.eyebrow,
    fontSize: 10,
    lineHeight: 13,
  },
  heroStatus: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  liveDotStage: {
    alignItems: 'center',
    height: 8,
    justifyContent: 'center',
    width: 8,
  },
  liveDotHalo: {
    borderRadius: Radius.pill,
    height: 6,
    position: 'absolute',
    width: 6,
  },
  heroStatusDot: {
    borderRadius: Radius.pill,
    height: 6,
    width: 6,
  },
  heroStatusText: {
    ...TextPresets.eyebrow,
    fontSize: 11,
    lineHeight: 14,
  },
  dueKicker: {
    ...TextPresets.eyebrow,
    fontSize: 11,
    lineHeight: 14,
  },
  heroDay: {
    ...TextPresets.label,
    fontFamily: Fonts.rounded,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
    lineHeight: 20,
    marginBottom: 2,
  },
  heroTime: {
    ...ClockType,
    fontSize: 54,
    fontWeight: '800',
    letterSpacing: -1.2,
    lineHeight: 62,
  },
  heroTimeWithDay: {
    marginTop: 0,
  },
  heroTitle: {
    fontFamily: Fonts.rounded,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.25,
    lineHeight: 26,
  },
  heroCountdownRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  heroCountdown: {
    ...ClockType,
    fontSize: 13,
    fontWeight: '800',
    lineHeight: 18,
  },
  heroBody: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  proximityTrack: {
    borderRadius: Radius.pill,
    height: 4,
    marginTop: Spacing.sm,
    overflow: 'hidden',
    width: '100%',
  },
  proximityFill: {
    borderRadius: Radius.pill,
    height: '100%',
    overflow: 'hidden',
    width: '100%',
  },
  checkInButton: {
    alignItems: 'center',
    borderRadius: Radius.md,
    flexDirection: 'row',
    gap: Spacing.xs,
    justifyContent: 'center',
    marginTop: Spacing.md,
    minHeight: 46,
    paddingHorizontal: Spacing.md,
  },
  checkInLabel: {
    ...TextPresets.label,
    fontSize: 14,
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.78,
  },
  comebackCard: {
    borderRadius: Radius.lg,
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
  },
  comebackHeader: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  comebackCopy: {
    flex: 1,
    gap: 2,
  },
  comebackTitle: {
    ...TextPresets.label,
    fontSize: 16,
  },
  comebackBody: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 20,
  },
  comebackActions: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  comebackAction: {
    flex: 1,
  },
  momentumCard: {
    borderRadius: Radius.lg,
    gap: 10,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
  },
  momentumTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
  },
  momentumCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  momentumEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 10,
    lineHeight: 13,
  },
  momentumHeadline: {
    ...ClockType,
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
    lineHeight: 21,
  },
  momentumSubcopy: {
    ...TextPresets.body,
    ...ClockType,
    fontSize: 12,
    lineHeight: 16,
  },
  momentumRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  streakPill: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  streakPillValue: {
    ...ClockType,
    fontSize: 14,
    fontWeight: '800',
    lineHeight: 18,
  },
  momentumTrack: {
    borderRadius: Radius.pill,
    height: 6,
    overflow: 'hidden',
    width: '100%',
  },
  momentumFill: {
    borderRadius: Radius.pill,
    height: '100%',
    overflow: 'hidden',
    width: '100%',
  },
  timelineList: {
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
  },
  todaySection: {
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
  upcomingList: {
    gap: Spacing.sm,
  },
  upcomingCard: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.xs,
    minHeight: 76,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
  },
  upcomingMainAction: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.md,
    minWidth: 0,
  },
  upcomingIcon: {
    alignItems: 'center',
    borderRadius: Radius.sm,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  upcomingCopy: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  upcomingTitle: {
    ...TextPresets.label,
    fontSize: 14,
    lineHeight: 19,
  },
  upcomingMeta: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  upcomingDot: {
    borderRadius: Radius.pill,
    height: 5,
    width: 5,
  },
  upcomingDate: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  upcomingTimeWrap: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  upcomingTime: {
    ...ClockType,
    fontSize: 16,
    fontWeight: '800',
    lineHeight: 20,
  },
  timelineRowShell: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  timelineRow: {
    alignItems: 'flex-start',
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    minWidth: 0,
  },
  timelineChevron: {
    marginTop: 4,
  },
  timelineRecover: {
    alignSelf: 'center',
    borderRadius: Radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  timelineRecoverLabel: {
    ...TextPresets.label,
    fontSize: 12,
    lineHeight: 16,
  },
  timelinePinButton: {
    marginTop: 1,
  },
  timelineTimeColumn: {
    alignItems: 'flex-end',
    minWidth: 48,
  },
  timelineTime: {
    ...TextPresets.body,
    ...ClockType,
    fontSize: 12,
    lineHeight: 17,
  },
  timelineMarkerColumn: {
    alignItems: 'center',
    alignSelf: 'stretch',
    paddingTop: 1,
    width: 14,
  },
  timelineStem: {
    borderRadius: Radius.pill,
    flex: 1,
    marginTop: 3,
    minHeight: 18,
    width: 1,
  },
  timelineDot: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    height: 14,
    justifyContent: 'center',
    marginTop: 1,
    width: 14,
  },
  timelineCopy: {
    flex: 1,
    minWidth: 0,
  },
  timelineTitle: {
    ...TextPresets.label,
    fontSize: 14,
    lineHeight: 18,
  },
  timelineDetail: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  horizonPinButton: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    height: 26,
    justifyContent: 'center',
    width: 26,
  },
  sectionCount: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  emptyCopy: {
    ...TextPresets.body,
    fontSize: 13,
    lineHeight: 19,
  },
});
