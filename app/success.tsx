import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassSurface } from '@/components/ui/glass-surface';
import { LoadingBlock } from '@/components/ui/loading-block';
import { checklistSpring, revealTiming, sealSpring } from '@/constants/motion';
import {
  ClockType,
  Fonts,
  Radius,
  Spacing,
  TextPresets,
  getAppColors,
  withAlpha,
} from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  getCountedMisses,
  getFailureOccurrenceTimestamp,
  getSuccessOccurrenceTimestamp,
  wasClearedEarly,
} from '@/lib/alarm-history';
import { formatAlarmRuntimeTime, formatScheduledFor, readAlarmStore } from '@/lib/alarms';
import { getPrimaryAlarm } from '@/lib/dashboard';
import { haptics } from '@/lib/haptics';
import { endCheckpointActivity } from '@/lib/live-activity';
import { getCheckpointStreaks } from '@/lib/checkpoint-streak';
import { ProgressBadge, getProgressSummary } from '@/lib/progress';
import { listMySocialCircles } from '@/lib/social/circles';
import { findCircleName, getOutcomeShareConfirmation } from '@/lib/social/settings';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm, FailureHistoryEntry, SuccessHistoryEntry } from '@/types/alarm';

type SuccessState = {
  alarm: Alarm | null;
  activeBadges: ProgressBadge[];
  completedToday: number;
  currentStreak: number;
  failuresToday: number;
  gracePassBanked: boolean;
  gracePassUnlocked: boolean;
  isFirstClear: boolean;
  nextAlarm: Alarm | null;
  successEntry: SuccessHistoryEntry | null;
  shareConfirmation: string;
  totalToday: number;
};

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

function getScheduledDateForToday(alarm: Alarm, day = new Date()) {
  if (alarm.scheduledFor) {
    return new Date(alarm.scheduledFor);
  }

  const scheduledDate = new Date(day);
  scheduledDate.setHours(alarm.hour, alarm.minute, 0, 0);
  return scheduledDate;
}

function getLatestSuccessForAlarm(successHistory: SuccessHistoryEntry[], alarmId?: string) {
  const entries = alarmId
    ? successHistory.filter((entry) => entry.alarmId === alarmId)
    : successHistory;

  return (
    [...entries].sort(
      (left, right) => new Date(right.confirmedAt).getTime() - new Date(left.confirmedAt).getTime()
    )[0] ?? null
  );
}

function getTodayProgress(
  alarms: Alarm[],
  successHistory: SuccessHistoryEntry[],
  failureHistory: FailureHistoryEntry[]
) {
  const successesToday = successHistory.filter((entry) =>
    isSameLocalDay(getSuccessOccurrenceTimestamp(entry))
  );
  const failuresToday = failureHistory.filter((entry) =>
    isSameLocalDay(getFailureOccurrenceTimestamp(entry))
  );
  const countedMissesToday = getCountedMisses(failuresToday).length;
  const resolvedAlarmIds = new Set([
    ...successesToday.map((entry) => entry.alarmId),
    ...failuresToday.map((entry) => entry.alarmId),
  ]);
  const pendingToday = alarms.filter((alarm) => {
    if (!alarm.isActive || resolvedAlarmIds.has(alarm.id)) {
      return false;
    }

    return isSameLocalDay(getScheduledDateForToday(alarm).toISOString());
  });

  return {
    completedToday: successesToday.length,
    failuresToday: countedMissesToday,
    totalToday: Math.max(1, successesToday.length + countedMissesToday + pendingToday.length),
  };
}

function formatTimestampLabel(timestamp: string) {
  const completedAt = new Date(timestamp);
  const prefix = isSameLocalDay(completedAt.toISOString())
    ? 'Today'
    : completedAt.toLocaleDateString([], { month: 'short', day: 'numeric' });
  const time = completedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return `${prefix}, ${time}`;
}

function formatCompletedAt(successEntry: SuccessHistoryEntry | null) {
  return formatTimestampLabel(successEntry?.confirmedAt ?? new Date().toISOString());
}

function getNextDueLabel(nextAlarm: Alarm | null) {
  if (!nextAlarm) {
    return 'No more checkpoints today';
  }

  if (nextAlarm.scheduledFor) {
    const scheduledDate = new Date(nextAlarm.scheduledFor);
    const time = scheduledDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    if (isSameLocalDay(nextAlarm.scheduledFor)) {
      return `Due around ${time}`;
    }

    // Right after clearing a daily checkpoint the next run is tomorrow at the same clock time;
    // a bare time would read as if it were due again now.
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return isSameLocalDay(nextAlarm.scheduledFor, tomorrow)
      ? `Due tomorrow around ${time}`
      : `Due ${formatScheduledFor(nextAlarm.scheduledFor)}`;
  }

  return `Due around ${formatAlarmRuntimeTime(nextAlarm)}`;
}

function getPracticeDeferredCopy(timestamp: string) {
  const scheduledFor = new Date(timestamp);

  if (Number.isNaN(scheduledFor.getTime())) {
    return null;
  }

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow =
    scheduledFor.getFullYear() === tomorrow.getFullYear() &&
    scheduledFor.getMonth() === tomorrow.getMonth() &&
    scheduledFor.getDate() === tomorrow.getDate();
  const dayLabel = isTomorrow
    ? 'tomorrow'
    : scheduledFor.toLocaleDateString([], { month: 'short', day: 'numeric' });
  const timeLabel = scheduledFor.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return `First reminder ${dayLabel} at ${timeLabel}. Today was skipped because you just completed practice.`;
}

function useAnimatedCountUp({
  delayMs,
  durationMs,
  enabled,
  minStart = 0,
  target,
}: {
  delayMs: number;
  durationMs: number;
  enabled: boolean;
  minStart?: number;
  target: number | null;
}) {
  const [displayValue, setDisplayValue] = useState<number | null>(target);

  useEffect(() => {
    if (target === null) {
      setDisplayValue(null);
      return;
    }

    if (!enabled || target <= minStart) {
      setDisplayValue(target);
      return;
    }

    const startValue = Math.max(minStart, target - 18);
    setDisplayValue(startValue);

    let rafId: number | null = null;
    const timeoutId = setTimeout(() => {
      const startedAt = Date.now();
      const tick = () => {
        const elapsed = Date.now() - startedAt;
        const t = Math.min(1, elapsed / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        const current = Math.round(startValue + (target - startValue) * eased);
        setDisplayValue(current);

        if (t < 1) {
          rafId = requestAnimationFrame(tick);
        }
      };

      rafId = requestAnimationFrame(tick);
    }, delayMs);

    return () => {
      clearTimeout(timeoutId);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [delayMs, durationMs, enabled, minStart, target]);

  return displayValue;
}

function StaggeredReveal({
  children,
  delayMs,
  distance = 12,
  scaleFrom = 1,
  style,
}: {
  children: ReactNode;
  delayMs: number;
  distance?: number;
  scaleFrom?: number;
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
    progress.set(withDelay(delayMs, withTiming(1, revealTiming)));
    return () => cancelAnimation(progress);
  }, [delayMs, progress, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => {
    const p = progress.get();
    return {
      opacity: p,
      transform: [
        { translateY: interpolate(p, [0, 1], [distance, 0]) },
        { scale: interpolate(p, [0, 1], [scaleFrom, 1]) },
      ],
    };
  });

  return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
}

function AnimatedBadgePill({
  borderColor,
  backgroundColor,
  delayMs,
  label,
  textColor,
}: {
  backgroundColor: string;
  borderColor: string;
  delayMs: number;
  label: string;
  textColor: string;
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
    progress.set(withDelay(delayMs, withSpring(1, checklistSpring)));
    return () => cancelAnimation(progress);
  }, [delayMs, progress, reduceMotion]);

  const pillStyle = useAnimatedStyle(() => {
    const p = progress.get();
    return {
      opacity: interpolate(p, [0, 0.45, 1], [0, 1, 1]),
      transform: [
        { translateY: interpolate(p, [0, 1], [8, 0]) },
        { scale: interpolate(p, [0, 1], [0.86, 1]) },
      ],
    };
  });

  return (
    <Animated.View style={[styles.badgePill, { backgroundColor, borderColor }, pillStyle]}>
      <Text style={[styles.badgePillLabel, { color: textColor }]}>{label}</Text>
    </Animated.View>
  );
}

export default function SuccessScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    alarmId?: string;
    confirmedAt?: string;
    label?: string;
    mode?: string;
    practiceDeferredUntil?: string;
    promptSecondCheckpoint?: string;
  }>();
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const { reduceMotion } = useMaterialPreferences();
  const [isLoading, setIsLoading] = useState(true);
  const [successState, setSuccessState] = useState<SuccessState | null>(null);

  // A cleared checkpoint should never linger on the Lock Screen.
  useEffect(() => {
    if (params.alarmId) {
      void endCheckpointActivity(params.alarmId);
    }
  }, [params.alarmId]);
  const isSetupComplete = params.mode === 'setup_complete';
  const shouldPromptSecondCheckpoint = params.promptSecondCheckpoint === '1';

  useEffect(() => {
    let active = true;
    const loadProgress = async () => {
      setIsLoading(true);

      try {
        const store = await readAlarmStore();
        const alarm = store.alarms.find((entry) => entry.id === params.alarmId) ?? null;
        const successEntry = isSetupComplete
          ? null
          : params.confirmedAt
            ? store.successHistory.find(
                (entry) =>
                  entry.alarmId === params.alarmId && entry.confirmedAt === params.confirmedAt
              ) ?? null
            : getLatestSuccessForAlarm(store.successHistory, params.alarmId);
        const todayProgress = getTodayProgress(
          store.alarms,
          store.successHistory,
          store.failureHistory
        );
        // This screen celebrates the checkpoint just cleared, so its streak and badges use
        // that checkpoint's own run, not the app-wide best.
        const checkpointStreak = params.alarmId
          ? getCheckpointStreaks(store, params.alarmId).current
          : store.currentStreak;
        const progressSummary = getProgressSummary({ ...store, currentStreak: checkpointStreak });
        if (!active) return;

        setSuccessState({
          alarm,
          activeBadges: isSetupComplete ? [] : progressSummary.activeBadges,
          completedToday: todayProgress.completedToday,
          currentStreak: checkpointStreak,
          failuresToday: todayProgress.failuresToday,
          gracePassBanked: !isSetupComplete && progressSummary.gracePass.banked > 0,
          gracePassUnlocked:
            !isSetupComplete &&
            progressSummary.gracePass.banked > 0 &&
            Boolean(successEntry) &&
            progressSummary.gracePass.earnedAt === successEntry?.confirmedAt,
          isFirstClear: !isSetupComplete && store.successHistory.length === 1,
          nextAlarm: getPrimaryAlarm(store.alarms),
          successEntry,
          shareConfirmation: getOutcomeShareConfirmation(alarm?.socialSettings, 'confirmed'),
          totalToday: todayProgress.totalToday,
        });
        setIsLoading(false);
        const circleId = alarm?.socialSettings?.circleId;
        if (circleId) {
          const circles = await listMySocialCircles().catch(() => []);
          const shareConfirmation = getOutcomeShareConfirmation(
            alarm.socialSettings,
            'confirmed',
            findCircleName(circles, circleId)
          );
          if (active) setSuccessState((current) => current && { ...current, shareConfirmation });
        }
      } catch {
        if (active) {
          setSuccessState(null);
          setIsLoading(false);
        }
      }
    };

    void loadProgress();
    return () => {
      active = false;
    };
  }, [isSetupComplete, params.alarmId, params.confirmedAt]);

  const progressRatio = useMemo(() => {
    if (!successState) {
      return 0.08;
    }

    return Math.max(0.08, Math.min(1, successState.completedToday / successState.totalToday));
  }, [successState]);

  const rawClearSpeedSeconds =
    !isSetupComplete && successState?.successEntry && !wasClearedEarly(successState.successEntry)
      ? successState.successEntry.timeToScanSeconds
      : null;
  const animatedClearSpeed = useAnimatedCountUp({
    delayMs: 260,
    durationMs: 420,
    enabled: !reduceMotion && !isLoading && Boolean(successState),
    target: rawClearSpeedSeconds,
  });

  const rawStreak = !isSetupComplete && successState ? successState.currentStreak : null;
  const animatedStreak = useAnimatedCountUp({
    delayMs: 320,
    durationMs: 460,
    enabled: !reduceMotion && !isLoading && Boolean(successState),
    minStart: 1,
    target: rawStreak,
  });

  if (isLoading) {
    return (
      <AppScreen>
        <LoadingBlock
          description={
            isSetupComplete
              ? 'Preparing your first real checkpoint.'
              : 'Loading your checkpoint progress.'
          }
          layout="hero"
          title={isSetupComplete ? 'Finishing setup' : 'Loading check-in'}
          tone={isSetupComplete ? 'primary' : 'success'}
        />
      </AppScreen>
    );
  }

  if (!successState || (isSetupComplete ? !successState.alarm : !successState.successEntry)) {
    return (
      <AppScreen contentStyle={styles.content}>
        <EmptyState
          actionLabel="Go to Today"
          description="This check-in receipt is no longer available, but your saved checkpoints are ready on Today."
          icon="checkmark-circle-outline"
          onAction={() => router.replace('/')}
          title="Check-in unavailable"
          tone="primary"
        />
      </AppScreen>
    );
  }

  const isFirstClear = successState.isFirstClear;
  const title = isSetupComplete
    ? 'Your checkpoint is ready.'
    : isFirstClear
      ? 'That’s your first clear.'
      : 'Checkpoint cleared.';
  const wasScanned =
    (successState.successEntry?.completionMethod ?? successState.alarm?.completionMethod) === 'scan';
  const checkpointName =
    successState.successEntry?.label ?? successState.alarm?.label ?? 'this checkpoint';
  const subtitle = isSetupComplete
    ? wasScanned
      ? 'The reminder and proof code are set.'
      : 'The reminder is set.'
    : isFirstClear
      ? wasScanned
        ? `You reached ${successState.alarm?.label ?? 'the checkpoint'} and matched the exact code.`
        : `You checked in for ${checkpointName}.`
      : wasScanned
        ? `Code scanned for ${checkpointName}.`
        : `Confirmed by you for ${checkpointName}.`;
  const completionLabel = isSetupComplete
    ? successState.alarm?.scheduledFor
      ? `Scheduled ${formatTimestampLabel(successState.alarm.scheduledFor)}`
      : 'Saved just now'
    : formatCompletedAt(successState.successEntry);
  const displayedStreak = animatedStreak ?? successState.currentStreak;
  const streakValue = displayedStreak === 1 ? '1 clear' : `${displayedStreak} clears`;
  const clearSpeedValue =
    animatedClearSpeed !== null ? `${animatedClearSpeed}s` : null;
  const progressCopy = `${successState.completedToday} of ${successState.totalToday} checkpoints`;
  const nextTitle = shouldPromptSecondCheckpoint
    ? 'Add another checkpoint'
    : successState.nextAlarm?.label ?? 'You’re done for today';
  const practiceDeferredCopy = params.practiceDeferredUntil
    ? getPracticeDeferredCopy(params.practiceDeferredUntil)
    : null;
  const nextSubtitle = shouldPromptSecondCheckpoint
    ? 'Protect one more routine while setup is fresh.'
    : practiceDeferredCopy ?? getNextDueLabel(successState.nextAlarm);
  const primaryLabel = shouldPromptSecondCheckpoint ? 'Add another checkpoint' : 'Go to Today';
  const primaryTarget = shouldPromptSecondCheckpoint ? '/create' : '/';
  const showAccountabilityAction = isFirstClear && !shouldPromptSecondCheckpoint;
  const hasBadges = !isSetupComplete && successState.activeBadges.length > 0;
  const nextRevealDelay = hasBadges ? 545 : 465;
  const streakLabel = `${successState.currentStreak}-clear streak`;

  return (
    <AppScreen
      contentStyle={styles.content}
      scrollProps={{ contentInsetAdjustmentBehavior: 'never' }}>
      <View style={styles.shell}>
        <GlassSurface tone="primary" style={styles.hero}>
          <OutcomeMedal
            celebrate={!isSetupComplete && Boolean(successState.successEntry)}
            colors={colors}
            isSetupComplete={isSetupComplete}
          />

          <StaggeredReveal delayMs={100} distance={10} style={styles.heroCopyReveal}>
            <View
              style={[
                styles.heroEyebrow,
                { backgroundColor: isSetupComplete ? colors.primarySurface : colors.successSurface },
              ]}>
              <Text
                style={[
                  styles.heroEyebrowText,
                  { color: isSetupComplete ? colors.primary : colors.success },
                ]}>
                {isSetupComplete
                  ? 'SETUP COMPLETE'
                  : isFirstClear
                    ? 'FIRST CHECKPOINT CLEARED'
                    : 'CHECKED IN'}
              </Text>
            </View>

            <View style={styles.titleBlock}>
              <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
              <Text style={[styles.subtitle, { color: colors.textSoft }]}>{subtitle}</Text>
            </View>
          </StaggeredReveal>
        </GlassSurface>

        <View style={styles.metricGrid}>
          <StaggeredReveal delayMs={190} distance={14} scaleFrom={0.96} style={styles.metricReveal}>
            <SummaryMetric
              colors={colors}
              icon="checkmark-circle-outline"
              label={isSetupComplete ? 'Scheduled' : 'Completed'}
              value={completionLabel}
            />
          </StaggeredReveal>
          {!isSetupComplete && clearSpeedValue ? (
            <StaggeredReveal
              delayMs={255}
              distance={14}
              scaleFrom={0.96}
              style={styles.metricReveal}>
              <SummaryMetric
                colors={colors}
                icon="flash-outline"
                label="Clear speed"
                value={clearSpeedValue}
              />
            </StaggeredReveal>
          ) : null}
          <StaggeredReveal
            delayMs={!isSetupComplete && clearSpeedValue ? 320 : 255}
            distance={14}
            scaleFrom={0.96}
            style={styles.metricReveal}>
            <SummaryMetric
              colors={colors}
              icon="flame-outline"
              label="Streak"
              value={isSetupComplete ? 'Starts after first clear' : streakValue}
            />
          </StaggeredReveal>
        </View>

        <StaggeredReveal delayMs={385} distance={12}>
          <GlassSurface style={styles.progressCard}>
            <View style={styles.progressHeader}>
              <View>
                <Text style={[styles.progressEyebrow, { color: colors.textSoft }]}>TODAY</Text>
                <Text style={[styles.progressTitle, { color: colors.text }]}>Your progress</Text>
              </View>
              <Text style={[styles.progressValue, { color: colors.primary }]}>{progressCopy}</Text>
            </View>
            <AnimatedProgressFill
              colors={colors}
              delayMs={450}
              progress={progressRatio}
              trackColor={colors.panelMuted}
            />
            {successState.failuresToday > 0 ? (
              <Text style={[styles.progressNote, { color: colors.warning }]}>
                {successState.failuresToday} missed checkpoint still needs a reset.
              </Text>
            ) : null}
          </GlassSurface>
        </StaggeredReveal>

        {successState.gracePassBanked ? (
          <StaggeredReveal delayMs={430} distance={10}>
            <View
              accessibilityLabel={
                successState.gracePassUnlocked
                  ? `${streakLabel} unlocked a Grace Pass`
                  : 'Grace Pass banked. It can protect your streak from one miss.'
              }
              accessible
              style={[
                styles.gracePassRow,
                successState.gracePassUnlocked && {
                  backgroundColor: colors.warningSurface,
                  borderColor: withAlpha(colors.warning, '45'),
                },
              ]}>
              <Ionicons
                color={successState.gracePassUnlocked ? colors.warning : colors.muted}
                name="ticket-outline"
                size={14}
              />
              <Text
                style={[
                  styles.gracePassText,
                  { color: successState.gracePassUnlocked ? colors.warning : colors.textSoft },
                ]}>
                {successState.gracePassUnlocked
                  ? `${streakLabel} unlocked a Grace Pass`
                  : 'Grace Pass banked · covers one future miss'}
              </Text>
            </View>
          </StaggeredReveal>
        ) : null}

        {hasBadges ? (
          <StaggeredReveal delayMs={465} distance={12}>
            <GlassSurface tone="primary" style={styles.badgesCard}>
              <View style={styles.badgesHeader}>
                <Ionicons color={colors.primary} name="ribbon-outline" size={16} />
                <Text style={[styles.badgesEyebrow, { color: colors.primary }]}>MOMENTUM EARNED</Text>
              </View>
              <View style={styles.badgesRow}>
                {successState.activeBadges.slice(0, 3).map((badge, index) => (
                  <AnimatedBadgePill
                    backgroundColor={colors.elevated}
                    borderColor={colors.ring}
                    delayMs={510 + index * 55}
                    key={badge.id}
                    label={badge.label}
                    textColor={colors.text}
                  />
                ))}
              </View>
            </GlassSurface>
          </StaggeredReveal>
        ) : null}

        <StaggeredReveal delayMs={nextRevealDelay} distance={10} style={styles.footerGroup}>
          <GlassSurface style={styles.nextCard}>
            <View style={[styles.nextIcon, { backgroundColor: colors.primarySurface }]}>
              <Ionicons
                color={colors.primary}
                name={
                  shouldPromptSecondCheckpoint
                    ? 'add'
                    : successState.nextAlarm
                      ? 'notifications-outline'
                      : 'checkmark-done'
                }
                size={21}
              />
            </View>
            <View style={styles.nextCopy}>
              <Text style={[styles.nextEyebrow, { color: colors.textSoft }]}>
                {shouldPromptSecondCheckpoint
                  ? 'NEXT STEP'
                  : successState.nextAlarm
                    ? 'NEXT REMINDER'
                    : 'TODAY'}
              </Text>
              <Text style={[styles.nextTitle, { color: colors.text }]}>{nextTitle}</Text>
              <Text style={[styles.nextSubtitle, { color: colors.textSoft }]}>{nextSubtitle}</Text>
            </View>
          </GlassSurface>

          {!isSetupComplete ? (
            <View style={styles.privacyRow}>
              <Ionicons color={colors.muted} name="lock-closed-outline" size={14} />
              <Text style={[styles.privacyText, { color: colors.textSoft }]}>
                {successState.shareConfirmation}
              </Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            <AppButton
              icon={shouldPromptSecondCheckpoint ? 'add' : 'arrow-forward'}
              label={primaryLabel}
              onPress={() => {
                router.replace(primaryTarget);
              }}
              style={styles.primaryButton}
            />
            {showAccountabilityAction ? (
              <AppButton
                icon="people-outline"
                label="Add accountability (optional)"
                onPress={() => {
                  router.replace('/circles');
                }}
                style={styles.secondaryButton}
                variant="secondary"
              />
            ) : null}
          </View>
        </StaggeredReveal>
      </View>
    </AppScreen>
  );
}

function OutcomeMedal({
  celebrate,
  colors,
  isSetupComplete,
}: {
  celebrate: boolean;
  colors: ReturnType<typeof getAppColors>;
  isSetupComplete: boolean;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const hasFiredHapticRef = useRef(false);
  const sealProgress = useSharedValue(reduceMotion ? 1 : 0);
  const rippleProgress = useSharedValue(0);

  useEffect(() => {
    if (celebrate && !hasFiredHapticRef.current) {
      hasFiredHapticRef.current = true;
      haptics.success();
    }
  }, [celebrate]);

  useEffect(() => {
    cancelAnimation(sealProgress);
    cancelAnimation(rippleProgress);

    if (reduceMotion) {
      sealProgress.set(1);
      rippleProgress.set(0);
      return;
    }

    sealProgress.set(0);
    sealProgress.set(withSpring(1, sealSpring));
    rippleProgress.set(0);
    rippleProgress.set(
      withDelay(60, withTiming(1, { duration: 680, easing: Easing.out(Easing.cubic) }))
    );

    return () => {
      cancelAnimation(sealProgress);
      cancelAnimation(rippleProgress);
    };
  }, [reduceMotion, rippleProgress, sealProgress]);

  const sealStyle = useAnimatedStyle(() => {
    const p = sealProgress.get();
    return {
      opacity: interpolate(p, [0, 0.35, 1], [0, 1, 1]),
      transform: [
        { translateY: interpolate(p, [0, 1], [12, 0]) },
        { scale: interpolate(p, [0, 1], [0.54, 1]) },
      ],
    };
  });

  const outerRippleStyle = useAnimatedStyle(() => {
    const p = rippleProgress.get();
    return {
      opacity: !reduceMotion ? interpolate(p, [0, 0.22, 1], [0, 0.5, 0]) : 0,
      transform: [{ scale: interpolate(p, [0, 1], [0.88, 1.72]) }],
    };
  });

  const innerRippleStyle = useAnimatedStyle(() => {
    const p = rippleProgress.get();
    return {
      opacity: !reduceMotion ? interpolate(p, [0, 0.28, 1], [0, 0.35, 0]) : 0,
      transform: [{ scale: interpolate(p, [0, 1], [0.84, 1.38]) }],
    };
  });

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.medalStage}>
      <View
        pointerEvents="none"
        style={[styles.medalAmbientGlow, { backgroundColor: withAlpha(colors.primary, '1C') }]}
      />
      {!reduceMotion ? (
        <>
          <Animated.View
            pointerEvents="none"
            style={[styles.medalRipple, { borderColor: colors.primary }, outerRippleStyle]}
          />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.medalRipple,
              { borderColor: withAlpha(colors.glow, 'CC') },
              innerRippleStyle,
            ]}
          />
        </>
      ) : null}
      <Animated.View
        style={[
          styles.medalOuter,
          {
            borderColor: withAlpha(colors.primaryText, '45'),
            shadowColor: colors.primaryStrong,
          },
          sealStyle,
        ]}>
        <LinearGradient
          colors={[colors.primary, colors.primaryStrong]}
          end={{ x: 0.9, y: 1 }}
          start={{ x: 0.1, y: 0 }}
          style={styles.medalGradient}>
          <View
            style={[
              styles.medalInnerRing,
              { borderColor: withAlpha(colors.primaryText, '30') },
            ]}>
            <Ionicons
              color={colors.primaryText}
              name={isSetupComplete ? 'alarm-outline' : 'checkmark'}
              size={40}
            />
          </View>
        </LinearGradient>
      </Animated.View>
    </View>
  );
}

function AnimatedProgressFill({
  colors,
  delayMs = 0,
  progress,
  trackColor,
}: {
  colors: ReturnType<typeof getAppColors>;
  delayMs?: number;
  progress: number;
  trackColor: string;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const clampedTarget = Math.max(0.08, Math.min(1, progress));
  const fill = useSharedValue(reduceMotion ? clampedTarget : 0.04);

  useEffect(() => {
    cancelAnimation(fill);
    if (reduceMotion) {
      fill.set(clampedTarget);
      return;
    }

    fill.set(0.04);
    fill.set(
      withDelay(
        delayMs,
        withTiming(clampedTarget, { duration: 560, easing: Easing.out(Easing.cubic) })
      )
    );
    return () => cancelAnimation(fill);
  }, [clampedTarget, delayMs, fill, reduceMotion]);

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(0.04, Math.min(1, fill.get())) }],
  }));

  return (
    <View style={[styles.progressTrack, { backgroundColor: trackColor }]}>
      <Animated.View
        style={[
          styles.progressFill,
          {
            transformOrigin: I18nManager.isRTL ? 'right center' : 'left center',
          },
          fillStyle,
        ]}>
        <LinearGradient
          colors={[colors.primary, colors.primaryStrong]}
          end={{ x: 1, y: 0.5 }}
          start={{ x: 0, y: 0.5 }}
          style={StyleSheet.absoluteFillObject}
        />
      </Animated.View>
    </View>
  );
}

function SummaryMetric({
  colors,
  icon,
  label,
  value,
}: {
  colors: ReturnType<typeof getAppColors>;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
}) {
  return (
    <GlassSurface style={styles.metricCard}>
      <View style={[styles.metricIcon, { backgroundColor: colors.primarySurface }]}>
        <Ionicons color={colors.primary} name={icon} size={18} />
      </View>
      <Text style={[styles.metricLabel, { color: colors.textSoft }]}>{label}</Text>
      <Text numberOfLines={2} style={[styles.metricValue, { color: colors.text }]}>
        {value}
      </Text>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  gracePassRow: {
    alignItems: 'center',
    alignSelf: 'center',
    borderColor: 'transparent',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  gracePassText: {
    ...TextPresets.label,
    fontSize: 12,
    lineHeight: 16,
  },
  content: {
    flexGrow: 1,
    gap: 0,
    paddingBottom: Spacing.xl,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
  },
  shell: {
    gap: 14,
  },
  hero: {
    alignItems: 'center',
    borderRadius: Radius.xl,
    gap: Spacing.md,
    overflow: 'hidden',
    paddingBottom: Spacing.xl,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xl,
  },
  heroCopyReveal: {
    alignItems: 'center',
    gap: Spacing.sm,
    width: '100%',
  },
  heroEyebrow: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: Radius.pill,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  heroEyebrowText: {
    ...TextPresets.eyebrow,
    fontSize: 11,
    lineHeight: 14,
  },
  medalStage: {
    alignItems: 'center',
    height: 96,
    justifyContent: 'center',
    width: 96,
  },
  medalAmbientGlow: {
    borderRadius: Radius.pill,
    height: 118,
    position: 'absolute',
    width: 118,
  },
  medalRipple: {
    borderRadius: Radius.pill,
    borderWidth: 2,
    height: 86,
    position: 'absolute',
    width: 86,
  },
  // Exact radii: clipping to the oversized pill radius cuts the circle's sides flat.
  medalOuter: {
    borderRadius: 43,
    borderWidth: 3,
    height: 86,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.28,
    shadowRadius: 18,
    width: 86,
  },
  medalGradient: {
    alignItems: 'center',
    borderRadius: 40,
    flex: 1,
    justifyContent: 'center',
    overflow: 'hidden',
    padding: 5,
  },
  medalInnerRing: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1.5,
    flex: 1,
    justifyContent: 'center',
    width: '100%',
  },
  titleBlock: {
    alignItems: 'center',
    gap: Spacing.xs,
    maxWidth: 310,
  },
  title: {
    fontFamily: Fonts.rounded,
    fontSize: 29,
    fontWeight: '800',
    letterSpacing: -0.7,
    lineHeight: 35,
    textAlign: 'center',
  },
  subtitle: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  metricGrid: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  metricReveal: {
    flex: 1,
    minWidth: 0,
  },
  metricCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    flex: 1,
    gap: 3,
    minHeight: 108,
    minWidth: 0,
    padding: Spacing.md,
  },
  metricIcon: {
    alignItems: 'center',
    borderRadius: 10,
    height: 34,
    justifyContent: 'center',
    marginBottom: 3,
    width: 34,
  },
  metricLabel: {
    ...TextPresets.eyebrow,
    fontSize: 10,
    lineHeight: 13,
  },
  metricValue: {
    ...ClockType,
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 18,
  },
  badgesCard: {
    borderRadius: Radius.md,
    gap: Spacing.sm,
    padding: 14,
  },
  badgesHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  badgesEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 11,
    lineHeight: 14,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  badgePill: {
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  badgePillLabel: {
    ...TextPresets.label,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
  },
  progressCard: {
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: 10,
    padding: 14,
  },
  progressHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  progressEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 11,
    lineHeight: 14,
  },
  progressTitle: {
    fontFamily: Fonts.rounded,
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 20,
  },
  progressValue: {
    ...ClockType,
    fontSize: 12,
    fontWeight: '800',
    lineHeight: 16,
  },
  progressTrack: {
    borderRadius: Radius.pill,
    height: 8,
    overflow: 'hidden',
  },
  progressFill: {
    borderRadius: Radius.pill,
    height: '100%',
    overflow: 'hidden',
    width: '100%',
  },
  progressNote: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 17,
  },
  footerGroup: {
    gap: 14,
  },
  nextCard: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 78,
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
  },
  nextIcon: {
    alignItems: 'center',
    borderRadius: Radius.sm,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  nextCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  nextEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 9,
    lineHeight: 12,
  },
  nextTitle: {
    fontFamily: Fonts.rounded,
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 20,
  },
  nextSubtitle: {
    ...TextPresets.body,
    fontSize: 13,
    lineHeight: 18,
  },
  privacyRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    minHeight: 20,
  },
  privacyText: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  actions: {
    gap: Spacing.sm,
    paddingTop: 2,
  },
  primaryButton: {
    borderRadius: Radius.md,
  },
  secondaryButton: {
    borderRadius: Radius.md,
  },
});
