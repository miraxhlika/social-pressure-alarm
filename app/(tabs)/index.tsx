import { formatGracePeriodLabel, getEnteredPlace } from '@/lib/checkpoint-templates';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import Animated, {
  FadeIn,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { AlarmMark } from '@/components/alarm-mark';
import { readReachWarning, ReachWarningRow } from '@/components/reach-warning';
import { StillUpCard } from '@/components/still-up-card';
import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { registerTodayDial, todayDialFrame } from '@/lib/today-dial';
import { ClockText } from '@/components/ui/clock-text';
import { DayDial, DayDialEvent, TimeGlyph } from '@/components/ui/day-dial';
import { EmptyState } from '@/components/ui/empty-state';
import { FlowPanel, FlowTopBar } from '@/components/ui/flow-primitives';
import { LoadingBlock } from '@/components/ui/loading-block';
import { Plot, PlotStatus } from '@/components/ui/plot';
import { dockSpring, homeRevealTiming, pressInTiming, settleTiming } from '@/constants/motion';
import { AppColors, Fonts, Gutter, Radius, Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useReturnToApp } from '@/hooks/use-return-to-app';
import { useSavedCheckpoint } from '@/hooks/use-saved-checkpoint';
import { useSnoozedUntil } from '@/hooks/use-snoozed-until';
import { useStillUp } from '@/hooks/use-still-up';
import {
  formatEmergencyStop,
  getFailureOccurrenceTimestamp,
  hasRetried,
  getSuccessOccurrenceTimestamp,
  wasClearedEarly,
} from '@/lib/alarm-history';
import {
  ALARM_RUNTIME_CACHE_MAX_AGE_MS,
  formatAlarmRuntimeTime,
  hydrateAlarmRuntimeForCurrentUser,
  readLocalAlarmStore,
  spendGracePassForMissedCheckpoint,
} from '@/lib/alarms';
import { rememberAlarmSuggestion, turnIntoAlarm, wasAlarmSuggested } from '@/lib/alarm-suggestion';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { getAlarmSuggestion, getRingingCheckpoints, hasRing } from '@/lib/attention-choice-plan';
import { getMinGraceSeconds } from '@/lib/attention-plan';
import { getProof } from '@/lib/checkpoint-completion';
import { STEPS_TO_WALK } from '@/lib/checkpoint-steps-plan';
import { readOfferedComebacks, rememberComebackOffer } from '@/lib/comeback';
import { ComebackMoment, getComebackMoment } from '@/lib/comeback-plan';
import { getAlarmPhaseLabel, getPrimaryAlarm } from '@/lib/dashboard';
import { canCheckInEarly } from '@/lib/early-check-in';
import { haptics } from '@/lib/haptics';
import { formatDoneLate } from '@/lib/late-log-plan';
import {
  getNotificationPermissionState,
  isNotificationPermissionEnabled,
} from '@/lib/notifications';
import { ProgressSummary, getProgressSummary } from '@/lib/progress';
import type { StillUpQuestion } from '@/lib/still-up-plan';
import { DayMark, getWeekMarks } from '@/lib/week-marks';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm, AlarmStore, FailureHistoryEntry, SuccessHistoryEntry } from '@/types/alarm';

/** How long a checkpoint picked out on the rim stays in the middle of the dial. */
const SELECTION_MS = 6000;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type HomeState = {
  alarms: Alarm[];
  canSuggestAlarm: boolean;
  comeback: ComebackMoment | null;
  currentStreak: number;
  lifetimeAlarmCreations: number;
  progressSummary: ProgressSummary | null;
  successHistory: SuccessHistoryEntry[];
  failureHistory: FailureHistoryEntry[];
  notificationsEnabled: boolean;
};

const centreIn = FadeIn.duration(settleTiming.duration).easing(settleTiming.easing);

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
  /** Logged after the window closed. Still a miss, but there is nothing left to recover. */
  isDoneLate?: boolean;
};

type HeroMood = 'calm' | 'soon' | 'live' | 'cleared' | 'missed';

/** What there is to do, where, and by when. */
function formatTask(alarm: Alarm) {
  const start = alarm.scheduledFor
    ? new Date(alarm.scheduledFor)
    : (() => {
        const date = new Date();
        date.setHours(alarm.hour, alarm.minute, 0, 0);
        return date;
      })();

  if (Number.isNaN(start.getTime())) {
    return 'No time set yet.';
  }

  const end = new Date(start.getTime() + alarm.gracePeriodSeconds * 1000);
  const endLabel = end.toLocaleTimeString([], {
    hour: 'numeric', minute: '2-digit', second: alarm.gracePeriodSeconds % 60 !== 0 ? '2-digit' : undefined,
  });

  if (alarm.completionMethod === 'scan') {
    const place = getEnteredPlace(alarm);
    const target = place ? `at ${place}` : alarm.proofCodeType === 'barcode' ? 'your barcode' : 'your code';
    return `Scan ${target} by ${endLabel}`;
  }

  const itemCount = alarm.checklistItems?.length ?? 0;
  const proof = getProof(alarm);
  const place = proof === 'tag' ? getEnteredPlace(alarm) : '';
  const todo =
    proof === 'walk' ? `Walk ${STEPS_TO_WALK} steps` : proof === 'tag' ? `Tap your tag${place ? ` at ${place}` : ''}` : 'Check in';
  const checklist = itemCount > 0 ? `\u00A0· ${itemCount} ${itemCount === 1 ? 'item' : 'items'} to tick` : '';
  return `${todo} by ${endLabel}${checklist}`;
}

function getLocalDayOffset(date: Date, now = new Date()) {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((startOfTarget - startOfToday) / 86_400_000);
}

function formatDueDistance(timestamp: string | number | Date, now = new Date()) {
  const distanceMs = new Date(timestamp).getTime() - now.getTime();

  if (distanceMs <= 0) {
    return 'Due now';
  }

  const totalMinutes = Math.max(1, Math.round(distanceMs / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remainingHours = hours % 24;
    return remainingHours === 0 ? `in ${days} d` : `in ${days} d ${remainingHours} h`;
  }

  if (hours === 0) {
    return `in ${minutes} min`;
  }

  if (minutes === 0) {
    return `in ${hours} h`;
  }

  return `in ${hours} h ${minutes} min`;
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
  snoozedUntil?: number,
  doneLateAt?: string
) {
  if (!alarm) {
    return {
      badgeLabel: phaseLabel,
      countdownReadout: null as string | null,
      dayHeadline: null as string | null,
      detail: 'Choose the place or object you will prove.',
      isFutureDay: false,
      mood: 'calm' as HeroMood,
    };
  }

  if (phaseLabel === 'Cleared') {
    return {
      badgeLabel: 'Cleared',
      countdownReadout: alarm.lastOutcome === 'confirmed' ? 'Cleared' : 'Paused',
      dayHeadline: null,
      detail: '',
      isFutureDay: false,
      mood: 'cleared' as HeroMood,
    };
  }

  if (phaseLabel === 'Missed' && doneLateAt) {
    return {
      badgeLabel: 'Missed',
      countdownReadout: formatDoneLate(doneLateAt),
      dayHeadline: null,
      detail: '',
      isFutureDay: false,
      mood: 'calm' as HeroMood,
    };
  }

  if (phaseLabel === 'Missed') {
    return {
      badgeLabel: 'Missed',
      countdownReadout: 'Missed',
      dayHeadline: null,
      detail: 'Start it again now, or move it to another day.',
      isFutureDay: false,
      mood: 'missed' as HeroMood,
    };
  }

  const scheduledAt = alarm.scheduledFor ? new Date(alarm.scheduledFor) : null;
  const hasValidSchedule = Boolean(scheduledAt && !Number.isNaN(scheduledAt.getTime()));
  const task = formatTask(alarm);

  if (phaseLabel === 'Check in now') {
    const snoozeLabel = formatSnoozedUntil(snoozedUntil, now);

    return {
      badgeLabel: snoozeLabel ? 'Snoozed' : 'Live',
      countdownReadout: snoozeLabel ?? 'Due now',
      dayHeadline: null,
      detail: task,
      isFutureDay: false,
      mood: 'live' as HeroMood,
    };
  }

  if (!hasValidSchedule || !scheduledAt) {
    return {
      badgeLabel: phaseLabel,
      countdownReadout: null,
      dayHeadline: null,
      detail: task,
      isFutureDay: false,
      mood: 'calm' as HeroMood,
    };
  }

  const distanceMs = scheduledAt.getTime() - now.getTime();
  const minutesUntil = distanceMs / 60_000;
  const isSoon = minutesUntil > 0 && minutesUntil <= 30;
  const mood: HeroMood = isSoon ? 'soon' : 'calm';
  const dayOffset = getLocalDayOffset(scheduledAt, now);

  if (dayOffset <= 0) {
    return {
      badgeLabel: isSoon ? 'Soon' : 'Today',
      countdownReadout: formatDueDistance(scheduledAt, now),
      dayHeadline: null,
      detail: task,
      isFutureDay: false,
      mood,
    };
  }

  if (dayOffset === 1) {
    return {
      badgeLabel: isSoon ? 'Soon' : 'Tomorrow',
      // From the evening on, how long is left is how long there is to sleep.
      countdownReadout: minutesUntil <= 12 * 60 ? formatDueDistance(scheduledAt, now) : '',
      dayHeadline: 'Tomorrow',
      detail: task,
      isFutureDay: true,
      mood,
    };
  }

  const laterLabel = scheduledAt.toLocaleDateString([], {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return {
    badgeLabel: 'Scheduled',
    countdownReadout: '',
    dayHeadline: laterLabel,
    detail: task,
    isFutureDay: true,
    mood: 'calm' as HeroMood,
  };
}

function formatSeconds(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return minutes === 0 ? `${seconds} s` : `${minutes} min ${seconds % 60} s`;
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

/** When this checkpoint's current run was logged late, such as a one-time checkpoint that stays on the dial. */
function getDoneLateAt(alarm: Alarm, failureHistory: FailureHistoryEntry[]) {
  const runAt = alarm.scheduledFor ? new Date(alarm.scheduledFor).getTime() : null;
  return failureHistory.find(
    (entry) => entry.alarmId === alarm.id && new Date(getFailureOccurrenceTimestamp(entry)).getTime() === runAt
  )?.doneLateAt;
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
    detail: wasClearedEarly(entry) ? 'Done ahead of time' : `Done in ${formatSeconds(entry.timeToScanSeconds)}`,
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
    detail: entry.doneLateAt
      ? `${formatDoneLate(entry.doneLateAt)}${entry.gracedAt ? ' · Pass used' : ''}`
      : entry.gracedAt
        ? 'Covered by a Grace Pass'
        : hasRetried(entry)
          ? 'Missed, then tried again'
          : (formatEmergencyStop(entry) ?? 'Missed'),
    statusLabel: entry.gracedAt ? 'Forgiven' : 'Missed',
    isForgiven: Boolean(entry.gracedAt),
    isDoneLate: Boolean(entry.doneLateAt),
    tone: 'danger',
    sortAt: new Date(getFailureOccurrenceTimestamp(entry)).getTime(),
    timeLabel: formatTimelineTime(getFailureOccurrenceTimestamp(entry)),
    destination: hasRetried(entry) ? 'checkpoint' : 'missed',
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
    // Anything still due today is already listed under Today.
    .filter((alarm) => !alarm.scheduledFor || !isSameLocalDay(alarm.scheduledFor, new Date(nowMs)))
    .slice(0, 3);
}

function getWeeklyReliabilityCopy(progressSummary: ProgressSummary | null) {
  const weeklyStats = progressSummary?.weeklyStats;

  if (!weeklyStats || weeklyStats.attempts === 0) {
    return {
      value: '—',
      helper: 'No runs this week yet',
    };
  }

  return {
    value: `${weeklyStats.completionRate}%`,
    // Rolling seven days, not the calendar week Progress uses. The heading says so, to keep the two from disagreeing.
    helper: `${weeklyStats.successes} of ${weeklyStats.attempts} cleared`,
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
  const opacity = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ scale: scale.get() }],
  }));

  return (
    <AnimatedPressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      onPressIn={() => {
        if (reduceMotion) {
          opacity.set(0.7);
        } else {
          scale.set(withTiming(scaleTo, pressInTiming));
        }
      }}
      onPressOut={() => {
        opacity.set(1);
        if (!reduceMotion) {
          scale.set(withSpring(1, dockSpring));
        }
      }}
      style={[style, animatedStyle]}>
      {children}
    </AnimatedPressable>
  );
}

/** The last seven days as a row of indices, with the streak and the rate they add up to. */
function WeekRecord({
  colors,
  currentStreak,
  marks,
  onPress,
  weeklyHelper,
  weeklyValue,
}: {
  colors: AppColors;
  currentStreak: number;
  marks: DayMark[];
  onPress: () => void;
  weeklyHelper: string;
  weeklyValue: string;
}) {
  return (
    <SpringPressable
      accessibilityLabel={`${currentStreak}-clear streak. ${weeklyValue === '—' ? '' : `${weeklyValue}. `}${weeklyHelper}. Open progress history.`}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={[styles.record, { borderTopColor: colors.line }]}>
      <View style={styles.recordHeader}>
        <Text style={[styles.sectionTitle, { color: colors.textSoft }]}>Last 7 days</Text>
        <Ionicons color={colors.muted} name="chevron-forward" size={16} />
      </View>
      <View style={styles.week}>
        {marks.map((mark, index) => {
          const isToday = index === marks.length - 1;
          return (
            <View key={mark.date.toISOString()} style={styles.weekDay}>
              <View style={styles.weekMark}>
                {mark.status === 'empty' ? (
                  <View style={[styles.weekEmpty, { backgroundColor: colors.track }]} />
                ) : (
                  <Plot size={26} status={mark.status} />
                )}
              </View>
              <Text
                maxFontSizeMultiplier={1.3}
                style={[
                  styles.weekLabel,
                  { color: isToday ? colors.text : colors.muted, fontWeight: isToday ? '600' : '400' },
                ]}>
                {mark.date.toLocaleDateString([], { weekday: 'short' })}
              </Text>
            </View>
          );
        })}
      </View>
      <View style={styles.recordFigures}>
        <View style={styles.recordFigure}>
          <ClockText color={colors.text} maxFontSizeMultiplier={1.4} size={38}>
            {String(currentStreak)}
          </ClockText>
          <Text style={[styles.recordLabel, { color: colors.textSoft }]}>
            {currentStreak === 1 ? 'clear in a row' : 'clears in a row'}
          </Text>
        </View>
        <View style={styles.recordFigure}>
          <ClockText color={colors.text} maxFontSizeMultiplier={1.4} size={38}>
            {weeklyValue}
          </ClockText>
          <Text style={[styles.recordLabel, { color: colors.textSoft }]}>{weeklyHelper}</Text>
        </View>
      </View>
    </SpringPressable>
  );
}

/** One thing to decide, above the dial. Today shows at most one of these at a time. */
function OfferCard({
  actionLabel,
  body,
  busyLabel,
  isBusy = false,
  onAction,
  onDismiss,
  title,
}: {
  actionLabel: string;
  body: string;
  busyLabel?: string;
  isBusy?: boolean;
  onAction: () => void;
  onDismiss: () => void;
  title: string;
}) {
  const colors = getAppColors(useColorScheme());
  const { fontScale, width } = useWindowDimensions();
  const isLargeText = fontScale >= 1.3 || width / fontScale < 375;
  const buttonStyle = isLargeText ? undefined : styles.offerAction;

  return (
    <HomeReveal>
      <FlowPanel style={styles.offerCard}>
        <View style={styles.offerCopy}>
          <Text accessibilityRole="header" style={[styles.offerTitle, { color: colors.text }]}>
            {title}
          </Text>
          <Text style={[styles.offerBody, { color: colors.textSoft }]}>{body}</Text>
        </View>
        <View style={[styles.offerActions, isLargeText && styles.offerActionsStacked]}>
          <AppButton
            busy={isBusy}
            busyLabel={busyLabel}
            label={actionLabel}
            onPress={onAction}
            size="compact"
            style={buttonStyle}
          />
          <AppButton
            disabled={isBusy}
            label="Not now"
            onPress={onDismiss}
            size="compact"
            style={buttonStyle}
            variant="secondary"
          />
        </View>
      </FlowPanel>
    </HomeReveal>
  );
}

/** Offers the banked Grace Pass after a miss the user never saw happen. */
function ComebackCard({
  comeback,
  isSpending,
  onDismiss,
  onUse,
}: {
  comeback: ComebackMoment;
  isSpending: boolean;
  onDismiss: (comeback: ComebackMoment) => Promise<void>;
  onUse: (comeback: ComebackMoment) => Promise<void>;
}) {
  return (
    <OfferCard
      actionLabel="Use Grace Pass"
      body={`Your Grace Pass can cover it and keep your streak of ${comeback.preservedStreak}.`}
      busyLabel="Using your pass"
      isBusy={isSpending}
      onAction={() => void onUse(comeback)}
      onDismiss={() => void onDismiss(comeback)}
      title={`You missed ${comeback.label}`}
    />
  );
}

function getAlarmSuggestionBody(alarm: Alarm) {
  const minimum = getMinGraceSeconds('alarm');
  const longerWindow =
    alarm.gracePeriodSeconds < minimum ? ` You’ll have ${formatGracePeriodLabel(minimum)} to check in.` : '';

  return `It’s a reminder now. An alarm can ring even when your phone is silent.${longerWindow}`;
}

export default function TodayScreen() {
  const router = useRouter();
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);

  const hasLoadedHomeRef = useRef(false);
  const loadHomeRequestRef = useRef(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const { alert } = useAppDialog();
  const [isSpendingGracePass, setIsSpendingGracePass] = useState(false);
  const [state, setState] = useState<HomeState>({
    alarms: [],
    canSuggestAlarm: false,
    comeback: null,
    currentStreak: 0,
    lifetimeAlarmCreations: 0,
    progressSummary: null,
    successHistory: [],
    failureHistory: [],
    notificationsEnabled: true,
  });
  const savedCheckpoint = useSavedCheckpoint(state.alarms);
  const { access: alarmAccess, getShown, request: requestAlarmAccess } = useAlarmAttention();
  const { offerAlarmTest } = useLocalSearchParams<{ offerAlarmTest?: string }>();
  const [hasNewAlarm, setHasNewAlarm] = useState(false);
  // From saving one in the form, or from switching one here.
  const isAlarmTestOffered = hasNewAlarm || offerAlarmTest === '1';
  const [isSwitchingToAlarm, setIsSwitchingToAlarm] = useState(false);
  // Kept apart from what is loaded, so a load that was already running can't bring it back.
  const [isSuggestionAnswered, setIsSuggestionAnswered] = useState(false);
  const snoozedUntil = useSnoozedUntil(state.alarms);
  const stillUp = useStillUp();
  // Stays until its card has folded away, so nothing else takes its place halfway.
  const [stillUpCard, setStillUpCard] = useState<StillUpQuestion | null>(stillUp);
  if (stillUp && stillUp !== stillUpCard) {
    setStillUpCard(stillUp);
  }

  useEffect(() => {
    const interval = setInterval(() => {
      setNowTick(Date.now());
    }, 15_000);
    return () => clearInterval(interval);
  }, []);

  const loadHome = useCallback(async ({ isReturn = false } = {}) => {
    const requestId = loadHomeRequestRef.current + 1;
    loadHomeRequestRef.current = requestId;

    if (!hasLoadedHomeRef.current) {
      setIsLoading(true);
    }

    const showStore = async (loadStore: Promise<AlarmStore>) => {
      const [store, notificationPermissionState, offeredComebacks, wasSuggested] = await Promise.all([
        loadStore,
        getNotificationPermissionState(),
        readOfferedComebacks(),
        wasAlarmSuggested(),
      ]);

      if (loadHomeRequestRef.current === requestId) {
        setLoadError('');
        setState({
          alarms: store.alarms,
          canSuggestAlarm: !wasSuggested,
          comeback: getComebackMoment(store, offeredComebacks),
          currentStreak: store.currentStreak,
          lifetimeAlarmCreations: store.lifetimeAlarmCreations,
          progressSummary: getProgressSummary(store),
          successHistory: store.successHistory,
          failureHistory: store.failureHistory,
          notificationsEnabled: isNotificationPermissionEnabled(notificationPermissionState),
        });
      }
    };

    try {
      if (isReturn) {
        // A Done on the Lock Screen is usually saved by now, so it can show before the account is read.
        await showStore(readLocalAlarmStore());
      }

      await showStore(
        hydrateAlarmRuntimeForCurrentUser(isReturn ? {} : { maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS })
      );
    } catch (error) {
      // What is on screen is still right when only the refresh failed.
      if (loadHomeRequestRef.current === requestId && !(isReturn && hasLoadedHomeRef.current)) {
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

  useReturnToApp(
    useCallback(() => {
      setNowTick(Date.now());
      void loadHome({ isReturn: true });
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
          useCaseType: alarm.useCaseType,
          repeatSchedule: alarm.repeatSchedule,
          gracePeriodSeconds: alarm.gracePeriodSeconds,
          action: 'grace_pass',
        }).catch(() => null);
      }
    } catch (error) {
      haptics.error();
      void alert({
        title: 'Couldn’t use Grace Pass',
        description: error instanceof Error ? error.message : 'The Grace Pass could not be used right now.',
        tone: 'warning',
      });
    } finally {
      setIsSpendingGracePass(false);
      await loadHome();
    }
  };

  const closeAlarmTestOffer = () => {
    setHasNewAlarm(false);
    router.setParams({ offerAlarmTest: undefined });
  };

  const handleDismissAlarmSuggestion = async () => {
    setIsSuggestionAnswered(true);
    await rememberAlarmSuggestion().catch(() => null);
  };

  const handleSwitchToAlarm = async (alarm: Alarm) => {
    if (isSwitchingToAlarm) {
      return;
    }

    setIsSwitchingToAlarm(true);

    try {
      const nextAccess = alarmAccess === 'granted' ? alarmAccess : await requestAlarmAccess();

      if (nextAccess === 'granted') {
        const { changedAlarm, crowdingReason } = await turnIntoAlarm(alarm.id, nextAccess);

        if (crowdingReason) {
          void alert({
            title: 'It’s still a reminder',
            description: crowdingReason,
            icon: 'notifications-outline',
          });
        } else if (hasRing(changedAlarm)) {
          haptics.success();
          setHasNewAlarm(true);
        } else {
          void alert({
            title: 'It’s a reminder for now',
            description: 'The alarm couldn’t be set, so this still comes as a normal notification.',
            icon: 'notifications-outline',
            tone: 'warning',
          });
        }
      } else {
        void alert({
          title: 'It’s still a reminder',
          description: `Alarms weren’t allowed, so nothing changed. You can allow them in Settings, then edit “${alarm.label}”.`,
          icon: 'notifications-outline',
        });
      }

      await handleDismissAlarmSuggestion();
    } catch (error) {
      haptics.error();
      void alert({
        title: 'Couldn’t make it an alarm',
        description: error instanceof Error ? error.message : 'Nothing changed. Try again.',
        tone: 'warning',
      });
    } finally {
      setIsSwitchingToAlarm(false);
      await loadHome();
    }
  };

  const nowDate = useMemo(() => new Date(nowTick), [nowTick]);
  const primaryAlarm = useMemo(() => getPrimaryAlarm(state.alarms), [state.alarms]);
  const focusedPhaseLabel = getAlarmPhaseLabel(primaryAlarm);
  const primaryDoneLateAt = useMemo(
    () => (primaryAlarm ? getDoneLateAt(primaryAlarm, state.failureHistory) : undefined),
    [primaryAlarm, state.failureHistory]
  );
  const hero = useMemo(
    () =>
      getHeroPresentation(
        primaryAlarm,
        focusedPhaseLabel,
        nowDate,
        primaryAlarm ? snoozedUntil.get(primaryAlarm.id) : undefined,
        primaryDoneLateAt
      ),
    [primaryAlarm, primaryDoneLateAt, focusedPhaseLabel, nowDate, snoozedUntil]
  );

  const weeklyReliability = getWeeklyReliabilityCopy(state.progressSummary);
  const todayTimeline = useMemo(
    () => getTodayTimeline(state.successHistory, state.failureHistory, state.alarms, nowDate, snoozedUntil),
    [nowDate, snoozedUntil, state.alarms, state.failureHistory, state.successHistory]
  );
  const dayDialEvents = useMemo<DayDialEvent[]>(
    () =>
      todayTimeline.map((item) => {
        const timestamp = new Date(item.sortAt);
        const minutesOfDay = Number.isFinite(timestamp.getTime())
          ? timestamp.getHours() * 60 + timestamp.getMinutes()
          : 0;
        const status: DayDialEvent['status'] =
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

  const weekMarks = useMemo(
    () => getWeekMarks(state.successHistory, state.failureHistory, nowDate),
    [nowDate, state.failureHistory, state.successHistory]
  );
  const upcomingAlarms = useMemo(
    () => getUpcomingAlarms(state.alarms, primaryAlarm?.id, nowTick),
    [nowTick, primaryAlarm?.id, state.alarms]
  );

  const canCheckIn =
    focusedPhaseLabel === 'Check in now' ||
    (primaryAlarm !== null && canCheckInEarly(primaryAlarm, nowTick));
  const heroActionLabel =
    focusedPhaseLabel === 'Check in now' ? 'Check in' : canCheckIn ? 'Check in early' : 'Recover';
  // Opening a checkpoint is what the dial itself does. A button only appears when there is something to act on.
  const hasHeroAction = canCheckIn || hero.mood === 'missed';
  const isDayDone =
    hero.isFutureDay &&
    todayTimeline.length > 0 &&
    todayTimeline.every((item) => item.tone === 'success' || item.tone === 'danger');
  const hasMissedToday = todayTimeline.some(countsAsMissed);

  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const dialSize = Math.min(windowWidth - Gutter * 2 + Spacing.lg, 400);
  // With nothing set, the button below is the point of the screen, so the dial gives way on a short phone.
  const emptyDialSize = Math.min(dialSize, Math.max(windowHeight - 437, 200));
  const dialRef = useRef<ViewInstance>(null);
  const { reduceMotion } = useMaterialPreferences();
  useFocusEffect(
    useCallback(() => {
      if (primaryAlarm && !reduceMotion) return registerTodayDial(primaryAlarm.id, dialRef);
    }, [primaryAlarm, reduceMotion])
  );
  const handleHeroPrimaryPress = useCallback(() => {
    if (primaryAlarm && canCheckIn) {
      haptics.medium();
      const alarmId = primaryAlarm.id;
      router.push({ pathname: '/ringing', params: { alarmId, dial: todayDialFrame(alarmId) } });
      return;
    }

    haptics.selection();
    if (primaryAlarm) {
      router.push(
        focusedPhaseLabel === 'Missed' ? `/missed?alarmId=${primaryAlarm.id}` : `/checkpoint/${primaryAlarm.id}`
      );
      return;
    }

    router.push({ pathname: '/create', params: { returnTo: '/' } });
  }, [canCheckIn, focusedPhaseLabel, primaryAlarm, router]);

  const handleOpenItem = useCallback(
    (item: TimelineItem) => {
      if (item.destination === 'ringing') {
        haptics.medium();
        router.push(`/ringing?alarmId=${item.alarmId}`);
        return;
      }

      haptics.selection();
      router.push(
        item.destination === 'missed' ? `/missed?alarmId=${item.alarmId}` : `/checkpoint/${item.alarmId}`
      );
    },
    [router]
  );

  // A mark picked out on the rim takes over the middle of the dial for a moment, then the next one returns.
  const selectedItem = todayTimeline.find((item) => item.id === selectedItemId) ?? null;
  const selectedAlarm =
    selectedItem && selectedItem.tone !== 'success' && selectedItem.tone !== 'danger'
      ? state.alarms.find((alarm) => alarm.id === selectedItem.alarmId)
      : undefined;
  const selectedTask = selectedAlarm ? formatTask(selectedAlarm) : '';
  const selectedMark = selectedItem
    ? {
        alarmId: selectedItem.alarmId,
        minutesOfDay: dayDialEvents.find((event) => event.id === selectedItem.id)?.minutesOfDay ?? 0,
      }
    : null;

  const handleMarkPress = useCallback(
    (alarmId: string, minutesOfDay: number) => {
      const event = dayDialEvents.find(
        (candidate) => candidate.alarmId === alarmId && candidate.minutesOfDay === minutesOfDay
      );
      haptics.selection();
      setSelectedItemId((current) =>
        !event || event.id === current || (alarmId === primaryAlarm?.id && event.status === 'upcoming')
          ? null
          : event.id
      );
    },
    [dayDialEvents, primaryAlarm?.id]
  );

  useEffect(() => {
    if (!selectedItemId) return;
    const timer = setTimeout(() => setSelectedItemId(null), SELECTION_MS);
    return () => clearTimeout(timer);
  }, [selectedItemId]);

  const handleCreateCheckpoint = useCallback(() => {
    router.push({ pathname: '/create', params: { returnTo: '/' } });
  }, [router]);

  const showTopCreateAction = !isLoading && !loadError && state.alarms.length > 0;

  const statusToneColor =
    hero.mood === 'cleared'
      ? colors.success
      : hero.mood === 'missed'
        ? colors.danger
        : hero.mood === 'live' || hero.mood === 'soon'
          ? colors.warning
          : colors.textSoft;

  const heroLine = [hero.dayHeadline, hero.countdownReadout ?? hero.badgeLabel].filter(Boolean).join(', ');
  const centre = selectedItem
    ? {
        color: getTimelineColor(selectedItem, colors),
        line: selectedItem.detail,
        time: selectedItem.timeLabel,
        title: selectedItem.title,
        titleColor: colors.text,
      }
    : isDayDone && primaryAlarm
      ? {
          color: colors.textSoft,
          line: [primaryAlarm.label, hero.dayHeadline === 'Tomorrow' ? 'tomorrow' : hero.dayHeadline].join(', '),
          time: formatAlarmRuntimeTime(primaryAlarm),
          title: hasMissedToday ? 'Nothing left today' : 'Done for today',
          titleColor: hasMissedToday ? colors.text : colors.success,
        }
      : {
          color: statusToneColor,
          line: heroLine,
          time: primaryAlarm ? formatAlarmRuntimeTime(primaryAlarm) : '—',
          title: primaryAlarm?.label ?? '',
          titleColor: colors.text,
        };
  const reachWarning = readReachWarning(state.alarms, state.notificationsEnabled, getShown, nowTick);
  const suggestedAlarm =
    state.canSuggestAlarm && !isSuggestionAnswered && !reachWarning
      ? getAlarmSuggestion(state.alarms, alarmAccess, getRingingCheckpoints(state.alarms, alarmAccess, nowDate), nowTick)
      : null;
  const isRealAlarm = (alarm: Alarm | null | undefined) => Boolean(alarm && getShown(alarm) === 'alarm');
  const isCentreAlarm = isRealAlarm(selectedItem ? selectedAlarm : primaryAlarm);
  // Ends whichever list is last, so it is there on an empty day and when everything is switched off.
  const allCheckpointsRow = (
    <AllCheckpointsRow
      count={state.alarms.length}
      onPress={() => {
        haptics.selection();
        router.push('/alarms');
      }}
    />
  );
  const hasRecord = state.currentStreak > 0 || Boolean(state.progressSummary?.weeklyStats.attempts);

  return (
    <AppScreen hasDock contentStyle={styles.screenContent}>
      <FlowTopBar
        onRightPress={showTopCreateAction ? handleCreateCheckpoint : undefined}
        rightAccessibilityLabel={showTopCreateAction ? 'Create checkpoint' : undefined}
        rightIcon={showTopCreateAction ? 'add' : undefined}
        rightTone="primary"
        subtitle={nowDate.toLocaleDateString([], { day: 'numeric', month: 'long' })}
        statusMessage={savedCheckpoint ? `Saved · ${savedCheckpoint.label}` : undefined}
        title={nowDate.toLocaleDateString([], { weekday: 'long' })}
      />

      {!isLoading && !loadError && reachWarning ? (
        <ReachWarningRow onAllowed={() => void loadHome({ isReturn: true })} warning={reachWarning} />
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
          fill
          icon="alert-circle-outline"
          onAction={() => void loadHome()}
          title="Couldn’t load Today"
        />
      ) : state.alarms.length === 0 ? (
        <HomeReveal delayMs={0}>
          <View style={styles.heroPanel}>
            <DayDial now={nowDate} size={emptyDialSize}>
              <ClockText
                adjustsFontSizeToFit
                color={colors.text}
                maxFontSizeMultiplier={1.1}
                numberOfLines={1}
                size={Math.min(emptyDialSize * 0.27, emptyDialSize * 0.38 - 40)}
                style={{ maxWidth: emptyDialSize - 116 }}
                weight="light">
                {formatTimelineTime(nowDate)}
              </ClockText>
            </DayDial>
            <View style={styles.emptyCopyBlock}>
              <Text style={[styles.emptyTitle, { color: colors.text }]}>Set your first checkpoint</Text>
              <Text style={[styles.emptyBody, { color: colors.textSoft }]}>
                Pick a time and something to do. It goes on the dial, and you check in when the hand gets there.
              </Text>
            </View>
            <AppButton label="Create checkpoint" onPress={handleCreateCheckpoint} />
          </View>
        </HomeReveal>
      ) : (
        <>
          {stillUpCard ? (
            <StillUpCard
              gap={Spacing.xl}
              isAnswered={!stillUp}
              key={stillUpCard.ringId}
              onGone={() => setStillUpCard(null)}
              question={stillUpCard}
            />
          ) : state.comeback ? (
            <ComebackCard
              comeback={state.comeback}
              isSpending={isSpendingGracePass}
              onDismiss={handleDismissComeback}
              onUse={handleUseGracePass}
            />
          ) : isAlarmTestOffered ? (
            <OfferCard
              actionLabel="Test my alarm"
              body="Hear how it rings before you rely on it."
              key="test"
              onAction={() => {
                closeAlarmTestOffer();
                router.push('/test-alarm' as Href);
              }}
              onDismiss={closeAlarmTestOffer}
              title="Your alarm is set"
            />
          ) : suggestedAlarm ? (
            <OfferCard
              actionLabel="Make it an alarm"
              body={getAlarmSuggestionBody(suggestedAlarm)}
              busyLabel="Changing"
              isBusy={isSwitchingToAlarm}
              key="suggestion"
              onAction={() => void handleSwitchToAlarm(suggestedAlarm)}
              onDismiss={() => void handleDismissAlarmSuggestion()}
              title={`Should “${suggestedAlarm.label}” ring?`}
            />
          ) : null}

          <HomeReveal delayMs={0}>
            <View style={styles.heroPanel}>
              <DayDial
                alarm={primaryAlarm}
                dialRef={dialRef}
                events={dayDialEvents}
                isLive={hero.mood === 'live'}
                accessibilityHint={canCheckIn ? 'Opens the check-in' : 'Opens the checkpoint'}
                accessibilityLabel={[centre.title, centre.time, centre.line, isCentreAlarm ? 'Alarm' : null].filter(Boolean).join('. ')}
                now={nowDate}
                onMarkPress={handleMarkPress}
                onPress={selectedItem ? () => handleOpenItem(selectedItem) : handleHeroPrimaryPress}
                selected={selectedMark}
                size={dialSize}>
                <Animated.View
                  entering={reduceMotion ? undefined : centreIn}
                  key={selectedItem?.id ?? 'next'}
                  style={[styles.heroCentre, { width: dialSize - 112 }]}>
                  <Text
                    maxFontSizeMultiplier={1.25}
                    numberOfLines={2}
                    style={[styles.heroTitle, { color: centre.titleColor }]}>
                    {centre.title}
                    <Text style={{ color: colors.muted }}>{'\u00A0'}<Ionicons name="chevron-forward" size={13} /></Text>
                  </Text>
                  <ClockText
                    adjustsFontSizeToFit
                    color={colors.text}
                    maxFontSizeMultiplier={1.1}
                    numberOfLines={1}
                    size={dialSize * 0.27}
                    weight="light">
                    {centre.time}
                  </ClockText>
                  <Text
                    maxFontSizeMultiplier={1.25}
                    numberOfLines={2}
                    style={[styles.heroCountdown, { color: centre.color }]}>
                    {centre.line}
                  </Text>
                </Animated.View>
              </DayDial>
              {hero.detail && !isDayDone ? (
                // Keeps its line when the picked mark has nothing left to do, so the list below holds still.
                <Text style={[styles.heroBody, { color: colors.textSoft }]}>
                  {isCentreAlarm ? (
                    <>
                      <AlarmMark color={colors.textSoft} />
                      {'\u00A0 '}
                    </>
                  ) : null}
                  {(selectedItem ? selectedTask : hero.detail) || ' '}
                </Text>
              ) : null}
              {hasHeroAction ? (
                <AppButton
                  haptic={false}
                  label={heroActionLabel}
                  onPress={handleHeroPrimaryPress}
                  style={styles.heroAction}
                  variant={canCheckIn ? 'signal' : 'primary'}
                />
              ) : null}
            </View>
          </HomeReveal>

          <HomeReveal delayMs={0} style={styles.todaySection}>
            <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.textSoft }]}>
              Today
            </Text>
            <View style={styles.timelineList}>
              {todayTimeline.length > 0 ? (
                todayTimeline.map((item) => (
                  <TimelineRow
                    isAlarm={
                      item.id.startsWith('scheduled-') &&
                      isRealAlarm(state.alarms.find((alarm) => alarm.id === item.alarmId))
                    }
                    item={item}
                    key={item.id}
                    onPress={() => handleOpenItem(item)}
                  />
                ))
              ) : (
                <Text style={[styles.emptyCopy, { borderTopColor: colors.line, color: colors.textSoft }]}>
                  Nothing is due today.
                </Text>
              )}
              {upcomingAlarms.length === 0 ? allCheckpointsRow : null}
            </View>
          </HomeReveal>

          {upcomingAlarms.length > 0 ? (
            <HomeReveal delayMs={0} style={styles.todaySection}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.textSoft }]}>
                Coming up
              </Text>
              <View style={styles.timelineList}>
                {upcomingAlarms.map((alarm) => (
                  <UpcomingCheckpointCard
                    alarm={alarm}
                    isAlarm={isRealAlarm(alarm)}
                    key={alarm.id}
                    onPress={() => {
                      haptics.selection();
                      router.push(`/checkpoint/${alarm.id}`);
                    }}
                  />
                ))}
                {allCheckpointsRow}
              </View>
            </HomeReveal>
          ) : null}

          {hasRecord ? (
            <HomeReveal delayMs={0}>
              <WeekRecord
                colors={colors}
                currentStreak={state.currentStreak}
                marks={weekMarks}
                onPress={() => router.push('/history')}
                weeklyHelper={weeklyReliability.helper}
                weeklyValue={weeklyReliability.value}
              />
            </HomeReveal>
          ) : null}
        </>
      )}
    </AppScreen>
  );
}

function UpcomingCheckpointCard({
  alarm,
  isAlarm,
  onPress,
}: {
  alarm: Alarm;
  isAlarm: boolean;
  onPress: () => void;
}) {
  const colors = getAppColors(useColorScheme());
  const scheduled = alarm.scheduledFor ? new Date(alarm.scheduledFor) : null;
  const dateLabel = scheduled
    ? getLocalDayOffset(scheduled) === 1
      ? 'Tomorrow'
      : scheduled.toLocaleDateString([], { day: 'numeric', month: 'short', weekday: 'short' })
    : 'Next run';
  const isLargeText = useWindowDimensions().fontScale >= 1.4;

  return (
    <View style={[styles.rowShell, { borderTopColor: colors.line }]}>
      <SpringPressable
        accessibilityLabel={`${alarm.label}. ${dateLabel} at ${formatAlarmRuntimeTime(alarm)}${isAlarm ? '. Alarm' : ''}`}
        onPress={onPress}
        style={[styles.row, isLargeText && styles.rowStacked]}>
        {!isLargeText ? <TimeGlyph minutes={alarm.hour * 60 + alarm.minute} /> : null}
        <View style={[styles.rowCopy, isLargeText && styles.rowCopyStacked]}>
          <Text numberOfLines={isLargeText ? undefined : 1} style={[styles.rowTitle, { color: colors.text }]}>
            {alarm.label}
          </Text>
          <Text style={[styles.rowDetail, { color: colors.textSoft }]}>{dateLabel}</Text>
        </View>
        <View style={styles.rowTime}>
          {isAlarm ? <AlarmMark color={colors.muted} /> : null}
          <ClockText color={colors.text} maxFontSizeMultiplier={1.4} size={24}>
            {formatAlarmRuntimeTime(alarm)}
          </ClockText>
        </View>
      </SpringPressable>
    </View>
  );
}

/** The way to every checkpoint, also the ones that are switched off. */
function AllCheckpointsRow({ count, onPress }: { count: number; onPress: () => void }) {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={[styles.rowShell, { borderTopColor: colors.line }]}>
      <SpringPressable accessibilityLabel={`All checkpoints, ${count}`} onPress={onPress} style={styles.row}>
        <Text style={[styles.rowTitle, styles.rowCopy, { color: colors.text }]}>All checkpoints</Text>
        <Text style={[styles.rowCount, { color: colors.textSoft }]}>{count}</Text>
        <Ionicons color={colors.muted} name="chevron-forward" size={16} />
      </SpringPressable>
    </View>
  );
}

const TIMELINE_PLOT: Record<TimelineItem['tone'], PlotStatus> = {
  danger: 'missed',
  primary: 'upcoming',
  success: 'cleared',
  warning: 'live',
};

/** A miss that still counts, so the day isn't simply done. */
function countsAsMissed(item: TimelineItem) {
  return item.destination === 'missed' && !item.isForgiven;
}

/** A miss that still counts and can be acted on. */
function canRecover(item: TimelineItem) {
  return countsAsMissed(item) && !item.isDoneLate;
}

function getTimelineColor(item: TimelineItem, colors: AppColors) {
  if (item.isDoneLate) return colors.textSoft;
  if (item.tone === 'danger') return colors.danger;
  return item.tone === 'warning' ? colors.warning : colors.textSoft;
}

function TimelineRow({ isAlarm, item, onPress }: { isAlarm: boolean; item: TimelineItem; onPress: () => void }) {
  const colors = getAppColors(useColorScheme());
  const showRecover = canRecover(item);
  const isPast = item.tone === 'success' || item.tone === 'danger';
  const isLargeText = useWindowDimensions().fontScale >= 1.4;

  return (
    <View style={[styles.rowShell, { borderTopColor: colors.line }]}>
      <SpringPressable
        accessibilityHint={showRecover ? 'Opens ways to recover from this miss' : undefined}
        accessibilityLabel={
          item.isDoneLate
            ? `${item.title}. Missed at ${item.timeLabel}. ${item.detail}`
            : `${item.title}. ${item.detail}. ${item.timeLabel}${isAlarm ? '. Alarm' : ''}`
        }
        onPress={onPress}
        style={[styles.row, isLargeText && styles.rowStacked]}>
        {!isLargeText ? (
          <View style={styles.rowPlot}>
            <Plot size={20} status={TIMELINE_PLOT[item.tone]} />
          </View>
        ) : null}
        <View style={[styles.rowCopy, isLargeText && styles.rowCopyStacked]}>
          <Text numberOfLines={isLargeText ? undefined : 1} style={[styles.rowTitle, { color: colors.text }]}>
            {item.title}
          </Text>
          <Text
            numberOfLines={isLargeText ? undefined : item.isDoneLate ? 2 : 1}
            style={[styles.rowDetail, { color: item.isForgiven ? colors.textSoft : getTimelineColor(item, colors) }]}>
            {item.detail}
            {showRecover && !isLargeText ? (
              <Text style={[styles.rowAction, { color: colors.accent }]}>{'   Recover'}</Text>
            ) : null}
          </Text>
          {showRecover && isLargeText ? (
            <Text style={[styles.rowDetail, styles.rowAction, { color: colors.accent }]}>Recover</Text>
          ) : null}
        </View>
        <View style={styles.rowTime}>
          {isAlarm ? <AlarmMark color={colors.muted} /> : null}
          <ClockText color={isPast ? colors.textSoft : colors.text} maxFontSizeMultiplier={1.4} size={24}>
            {item.timeLabel}
          </ClockText>
        </View>
      </SpringPressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.xl,
    paddingBottom: Spacing.lg,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  loadingHero: {
    minHeight: 188,
  },
  heroPanel: {
    gap: Spacing.lg,
    paddingBottom: Spacing.sm,
  },
  heroCentre: {
    alignItems: 'center',
    gap: 2,
  },
  heroTitle: {
    fontFamily: Fonts.sans,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 22,
    maxWidth: '88%',
    textAlign: 'center',
  },
  heroCountdown: {
    ...TabularType,
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 20,
    maxWidth: '84%',
    textAlign: 'center',
  },
  heroBody: {
    ...TabularType,
    fontSize: 15,
    lineHeight: 20,
    marginTop: -Spacing.xs,
    textAlign: 'center',
  },
  heroAction: {
    marginTop: Spacing.xs,
  },
  emptyCopyBlock: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingBottom: Spacing.sm,
  },
  emptyTitle: {
    ...TextPresets.title,
    textAlign: 'center',
  },
  emptyBody: {
    ...TextPresets.body,
    maxWidth: 310,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
  offerCard: {
    borderRadius: Radius.lg,
    gap: Spacing.lg,
    padding: Spacing.lg,
  },
  offerCopy: {
    gap: 4,
  },
  offerTitle: {
    ...TextPresets.label,
    fontSize: 17,
    lineHeight: 22,
  },
  offerBody: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 21,
  },
  offerActions: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  offerActionsStacked: {
    flexDirection: 'column',
  },
  offerAction: {
    flex: 1,
  },
  todaySection: {
    gap: Spacing.md,
  },
  sectionTitle: {
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  timelineList: {
    gap: 0,
  },
  rowShell: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    minHeight: 68,
  },
  row: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.lg,
    minHeight: 44,
    minWidth: 0,
    paddingVertical: Spacing.md,
  },
  rowStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  rowCopyStacked: {
    alignSelf: 'stretch',
    flex: 0,
  },
  rowPlot: {
    alignItems: 'center',
    width: 14,
  },
  rowCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  rowTime: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm - 2,
  },
  rowTitle: {
    fontFamily: Fonts.sans,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  rowDetail: {
    ...TabularType,
    fontSize: 14,
    lineHeight: 19,
  },
  rowCount: {
    ...TabularType,
    fontSize: 17,
    lineHeight: 22,
  },
  rowAction: {
    fontWeight: '600',
  },
  emptyCopy: {
    ...TextPresets.body,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.lg,
  },
  record: {
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: Spacing.lg,
    paddingTop: Spacing.lg,
  },
  recordHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  week: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  weekDay: {
    alignItems: 'center',
    gap: Spacing.sm,
    minWidth: 36,
  },
  weekMark: {
    alignItems: 'center',
    height: 26,
    justifyContent: 'center',
  },
  weekEmpty: {
    borderRadius: 2,
    height: 4,
    width: 4,
  },
  weekLabel: {
    fontFamily: Fonts.sans,
    fontSize: 13,
    lineHeight: 17,
  },
  recordFigures: {
    flexDirection: 'row',
    gap: Spacing.lg,
    paddingTop: Spacing.xs,
  },
  recordFigure: {
    flex: 1,
    gap: 2,
  },
  recordLabel: {
    ...TabularType,
    fontSize: 14,
    lineHeight: 19,
  },
});
