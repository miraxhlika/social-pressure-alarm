import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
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

import { MissReasonCard } from '@/components/miss-reason-card';
import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import {
  FlowIconBadge,
  FlowSectionLabel,
  FlowTopBar,
} from '@/components/ui/flow-primitives';
import { GlassSurface } from '@/components/ui/glass-surface';
import { LoadingBlock } from '@/components/ui/loading-block';
import { checklistSpring, dockSpring, revealTiming } from '@/constants/motion';
import { Fonts, Radius, Spacing, TextPresets, getAppColors, withAlpha } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  formatScheduledFor,
  getAlarmById,
  hydrateAlarmRuntimeForCurrentUser,
  readAlarmStore,
  rescheduleAlarm,
  restartAlarmNow,
  spendGracePassForMissedCheckpoint,
} from '@/lib/alarms';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { rememberComebackOfferForMiss } from '@/lib/comeback';
import { getComebackOfferKey } from '@/lib/comeback-plan';
import { getCheckpointRoutineCopy } from '@/lib/checkpoint-templates';
import { haptics } from '@/lib/haptics';
import { endCheckpointActivity } from '@/lib/live-activity';
import {
  GracePassRecovery,
  getGracePassRecovery,
  getProgressSummary,
  ProgressSummary,
} from '@/lib/progress';
import { listMySocialCircles } from '@/lib/social/circles';
import { findCircleName, getOutcomeShareConfirmation } from '@/lib/social/settings';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm, FailureHistoryEntry } from '@/types/alarm';
import { useGoBack } from '@/hooks/use-go-back';

type MissedScreenState = {
  alarm: Alarm | null;
  graceRecovery: GracePassRecovery | null;
  latestFailure: FailureHistoryEntry | null;
  progressSummary: ProgressSummary | null;
  shareConfirmation: string;
};

type RecoveryAction = 'restart' | 'adjust' | 'tomorrow';
type GracePassPhase = 'idle' | 'spending' | 'spent';

const CONFIRMATION_BEAT_MS = 420;
const CONFIRMATION_BEAT_REDUCED_MS = 180;

const ANALYTICS_ACTION_BY_RECOVERY_ACTION: Record<RecoveryAction, 'retry' | 'reschedule' | 'edit'> = {
  adjust: 'edit',
  restart: 'retry',
  tomorrow: 'reschedule',
};

const RECOVERY_CONFIRMATION_COPY: Record<RecoveryAction, { title: string; detail: string }> = {
  restart: {
    title: 'Fresh window ready',
    detail: 'Opening live checkpoint…',
  },
  adjust: {
    title: 'Opening checkpoint',
    detail: 'Adjust your time, window, or proof setup…',
  },
  tomorrow: {
    title: 'Rescheduled for tomorrow',
    detail: "Reminder set — you're back on track.",
  },
};

function getTomorrowRetryDate(alarm: Alarm) {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(alarm.hour, alarm.minute, 0, 0);
  return tomorrow;
}

function GentleReveal({
  children,
  delayMs = 0,
  distance = 10,
  style,
}: {
  children: ReactNode;
  delayMs?: number;
  distance?: number;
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
      transform: [{ translateY: interpolate(p, [0, 1], [distance, 0]) }],
    };
  });

  return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
}

function RecoveryConfirmationBanner({
  action,
  reduceMotion,
}: {
  action: RecoveryAction;
  reduceMotion: boolean;
}) {
  const colors = getAppColors(useColorScheme());
  const copy = RECOVERY_CONFIRMATION_COPY[action];
  const progress = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    cancelAnimation(progress);

    if (reduceMotion) {
      progress.set(1);
      return;
    }

    progress.set(0);
    progress.set(withSpring(1, checklistSpring));

    return () => cancelAnimation(progress);
  }, [action, progress, reduceMotion]);

  const bannerStyle = useAnimatedStyle(() => {
    const p = progress.get();
    return {
      opacity: interpolate(p, [0, 0.4, 1], [0, 1, 1]),
      transform: [
        { translateY: interpolate(p, [0, 1], [6, 0]) },
        { scale: interpolate(p, [0, 1], [0.96, 1]) },
      ],
    };
  });

  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      style={[
        styles.confirmationBanner,
        {
          backgroundColor: colors.successSurface,
          borderColor: withAlpha(colors.success, '38'),
        },
        bannerStyle,
      ]}>
      <View style={[styles.confirmationIconWrap, { backgroundColor: withAlpha(colors.success, '20') }]}>
        <Ionicons color={colors.success} name="checkmark-circle" size={18} />
      </View>
      <View style={styles.confirmationCopy}>
        <Text style={[styles.confirmationTitle, { color: colors.success }]}>{copy.title}</Text>
        <Text style={[styles.confirmationDetail, { color: colors.textSoft }]}>{copy.detail}</Text>
      </View>
    </Animated.View>
  );
}

export default function MissedScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const { alert } = useAppDialog();
  const params = useLocalSearchParams<{ alarmId?: string }>();
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const isDark = colorScheme === 'dark';

  // A missed checkpoint's countdown ends the moment the miss is shown.
  useEffect(() => {
    if (params.alarmId) {
      void endCheckpointActivity(params.alarmId);
    }
  }, [params.alarmId]);
  const { reduceMotion } = useMaterialPreferences();
  const loadedMissedAlarmIdRef = useRef<string | null>(null);
  const loadMissedRequestRef = useRef(0);
  const isMountedRef = useRef(true);
  const navigationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [processingAction, setProcessingAction] = useState<RecoveryAction | null>(null);
  const [confirmedAction, setConfirmedAction] = useState<RecoveryAction | null>(null);
  const [gracePhase, setGracePhase] = useState<GracePassPhase>('idle');
  const [state, setState] = useState<MissedScreenState>({
    alarm: null,
    graceRecovery: null,
    latestFailure: null,
    progressSummary: null,
    shareConfirmation: 'Private. Not shared.',
  });

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (navigationTimerRef.current) {
        clearTimeout(navigationTimerRef.current);
      }
    };
  }, []);

  const waitForConfirmationBeat = useCallback(
    () =>
      new Promise<void>((resolve) => {
        if (navigationTimerRef.current) {
          clearTimeout(navigationTimerRef.current);
        }
        navigationTimerRef.current = setTimeout(() => {
          navigationTimerRef.current = null;
          resolve();
        }, reduceMotion ? CONFIRMATION_BEAT_REDUCED_MS : CONFIRMATION_BEAT_MS);
      }),
    [reduceMotion]
  );

  const loadScreen = useCallback(async () => {
    const requestId = loadMissedRequestRef.current + 1;
    loadMissedRequestRef.current = requestId;

    const alarmId = params.alarmId;

    if (!alarmId) {
      loadedMissedAlarmIdRef.current = null;
      setState({ alarm: null, graceRecovery: null, latestFailure: null, progressSummary: null, shareConfirmation: 'Private. Not shared.' });
      setIsLoading(false);
      return;
    }

    if (loadedMissedAlarmIdRef.current !== alarmId) {
      setIsLoading(true);
    }

    try {
      await hydrateAlarmRuntimeForCurrentUser().catch(() => null);
      const [store, alarm] = await Promise.all([readAlarmStore(), getAlarmById(alarmId)]);
      const latestFailure = store.failureHistory.find((entry) => entry.alarmId === alarmId) ?? null;
      const circles = alarm?.socialSettings?.circleId ? await listMySocialCircles().catch(() => []) : [];
      const circleName = findCircleName(circles, alarm?.socialSettings?.circleId);

      const graceRecovery = alarm ? getGracePassRecovery(store, alarm.id) : null;

      if (loadMissedRequestRef.current === requestId) {
        // This screen makes the Grace Pass offer, so Today shouldn't repeat it.
        if (graceRecovery?.eligible && graceRecovery.failure) {
          void rememberComebackOfferForMiss(graceRecovery.failure).catch(() => null);
        }

        setState({
          alarm,
          graceRecovery,
          latestFailure,
          progressSummary: getProgressSummary(store),
          shareConfirmation: getOutcomeShareConfirmation(alarm?.socialSettings, 'missed', circleName),
        });
      }
    } finally {
      if (loadMissedRequestRef.current === requestId) {
        loadedMissedAlarmIdRef.current = alarmId;
        setIsLoading(false);
      }
    }
  }, [params.alarmId]);

  useFocusEffect(
    useCallback(() => {
      setConfirmedAction(null);
      setGracePhase('idle');
      void loadScreen();
    }, [loadScreen])
  );

  const missedAtLabel = state.latestFailure
    ? state.latestFailure.scheduledFor
      ? formatScheduledFor(state.latestFailure.scheduledFor)
      : new Date(state.latestFailure.failedAt).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })
    : 'recently';
  const routineCopy = useMemo(() => getCheckpointRoutineCopy(state.alarm?.useCaseType), [state.alarm?.useCaseType]);

  const handleRecoveryAction = useCallback(
    async (
      action: RecoveryAction,
      runAction: () => Promise<void>,
      navigateAfterConfirm: () => void,
      options?: { resetConfirmationAfterNavigate?: boolean }
    ) => {
      if (!state.alarm || processingAction || confirmedAction) {
        return;
      }

      setProcessingAction(action);

      try {
        await runAction();
        if (!isMountedRef.current) {
          return;
        }
        haptics.success();
        setProcessingAction(null);
        setConfirmedAction(action);
        await waitForConfirmationBeat();
        if (!isMountedRef.current) {
          return;
        }
        navigateAfterConfirm();
        if (options?.resetConfirmationAfterNavigate) {
          setConfirmedAction(null);
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'The recovery action could not be completed right now.';
        void alert({ title: 'Unable to update checkpoint', description: message, tone: 'warning' });
      } finally {
        if (isMountedRef.current) {
          setProcessingAction(null);
        }
      }
    },
    [alert, confirmedAction, processingAction, state.alarm, waitForConfirmationBeat]
  );

  const trackRecovery = useCallback(
    async (action: RecoveryAction) => {
      if (!state.alarm) {
        return;
      }

      await trackAnalyticsEvent('miss_recovery_action', {
        checkpointId: state.alarm.id,
        useCaseType: state.alarm.useCaseType,
        repeatSchedule: state.alarm.repeatSchedule,
        gracePeriodSeconds: state.alarm.gracePeriodSeconds,
        action: ANALYTICS_ACTION_BY_RECOVERY_ACTION[action],
      });
    },
    [state.alarm]
  );

  const handleRestartNow = useCallback(() => {
    const alarm = state.alarm;
    if (!alarm) {
      return;
    }

    void handleRecoveryAction(
      'restart',
      async () => {
        await restartAlarmNow(alarm);
        await trackRecovery('restart');
      },
      () => {
        router.replace(`/ringing?alarmId=${alarm.id}`);
      }
    );
  }, [handleRecoveryAction, router, state.alarm, trackRecovery]);

  const handleAdjustCheckpoint = useCallback(() => {
    const alarm = state.alarm;
    if (!alarm) {
      return;
    }

    void handleRecoveryAction(
      'adjust',
      async () => {
        await trackRecovery('adjust');
      },
      () => {
        router.push({
          pathname: '/create',
          params: {
            alarmId: alarm.id,
            mode: 'edit',
            returnTo: `/missed?alarmId=${alarm.id}`,
          },
        });
      },
      { resetConfirmationAfterNavigate: true }
    );
  }, [handleRecoveryAction, router, state.alarm, trackRecovery]);

  const handleTryTomorrow = useCallback(() => {
    const alarm = state.alarm;
    if (!alarm) {
      return;
    }

    void handleRecoveryAction(
      'tomorrow',
      async () => {
        await rescheduleAlarm(alarm, { scheduledFor: getTomorrowRetryDate(alarm).toISOString() });
        await trackRecovery('tomorrow');
      },
      () => {
        router.replace('/');
      }
    );
  }, [handleRecoveryAction, router, state.alarm, trackRecovery]);

  const handleUseGracePass = useCallback(async () => {
    const alarm = state.alarm;

    if (!alarm || gracePhase !== 'idle' || !state.graceRecovery?.eligible) {
      return;
    }

    setGracePhase('spending');

    try {
      await spendGracePassForMissedCheckpoint(alarm.id);
      if (!isMountedRef.current) {
        return;
      }
      haptics.success();
      setGracePhase('spent');
      void trackAnalyticsEvent('miss_recovery_action', {
        checkpointId: alarm.id,
        useCaseType: alarm.useCaseType,
        repeatSchedule: alarm.repeatSchedule,
        gracePeriodSeconds: alarm.gracePeriodSeconds,
        action: 'grace_pass',
      }).catch(() => null);
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      haptics.error();
      setGracePhase('idle');
      const message = error instanceof Error ? error.message : 'The Grace Pass could not be used right now.';
      void alert({ title: 'Unable to use Grace Pass', description: message, tone: 'warning' });
    }
  }, [alert, gracePhase, state.alarm, state.graceRecovery?.eligible]);

  const missKey = state.latestFailure ? getComebackOfferKey(state.latestFailure) : null;
  const isBusy = processingAction !== null || confirmedAction !== null || gracePhase === 'spending';

  if (isLoading) {
    return (
      <AppScreen contentStyle={styles.screenContent}>
        <LoadingBlock
          description="Loading the missed checkpoint and recovery options."
          layout="detail"
          style={styles.loadingBlock}
          title="Preparing recovery"
          tone="canvas"
        />
      </AppScreen>
    );
  }

  if (!state.alarm) {
    return (
      <AppScreen contentStyle={styles.screenContent}>
        <FlowTopBar
          leftAccessibilityLabel="Go back"
          leftIcon="chevron-back"
          onLeftPress={goBack}
          title="Missed checkpoint"
        />
        <EmptyState
          actionLabel="Back to today"
          description="The missed run was recorded, but the checkpoint itself is no longer available."
          onAction={() => router.replace('/')}
          title="Checkpoint not found"
          tone="danger"
        />
      </AppScreen>
    );
  }

  return (
    <AppScreen contentStyle={styles.screenContent}>
      <FlowTopBar
        leftAccessibilityLabel="Back to today"
        leftIcon="chevron-back"
        onLeftPress={() => router.replace('/')}
        title="Missed checkpoint"
      />

      <GlassSurface tone="warning" style={styles.outcomePanel}>
        <LinearGradient
          colors={[
            withAlpha(colors.warning, isDark ? '1C' : '1E'),
            withAlpha(colors.glow, isDark ? '1A' : '22'),
            'transparent',
          ]}
          end={{ x: 0.5, y: 1 }}
          pointerEvents="none"
          start={{ x: 0.5, y: 0 }}
          style={StyleSheet.absoluteFillObject}
        />
        <GentleReveal delayMs={0} distance={10} style={styles.heroCopy}>
          <Text style={[styles.title, { color: colors.text }]}>{state.alarm.label}</Text>
          <Text style={[styles.subtitle, { color: colors.textSoft }]}>Missed {missedAtLabel}.</Text>
        </GentleReveal>
        <GentleReveal delayMs={60} distance={8}>
          <MissedLandscape isDark={isDark} reduceMotion={reduceMotion} />
        </GentleReveal>
      </GlassSurface>

      {state.graceRecovery?.eligible ? (
        <GentleReveal delayMs={95} distance={10}>
          <GracePassCard
            onUse={() => {
              void handleUseGracePass();
            }}
            phase={gracePhase}
            preservedStreak={state.graceRecovery.preservedStreak}
            reduceMotion={reduceMotion}
          />
        </GentleReveal>
      ) : null}

      <GentleReveal delayMs={125} distance={10}>
        <GlassSurface style={styles.actionGroup}>
          <FlowSectionLabel>WHAT WOULD YOU LIKE TO DO?</FlowSectionLabel>
          {confirmedAction ? (
            <RecoveryConfirmationBanner action={confirmedAction} reduceMotion={reduceMotion} />
          ) : null}
          <GentleReveal delayMs={175} distance={10}>
            <RecoveryRow
              description={
                confirmedAction === 'restart'
                  ? RECOVERY_CONFIRMATION_COPY.restart.detail
                  : processingAction === 'restart'
                    ? 'Starting checkpoint...'
                    : 'Start a fresh timed attempt immediately'
              }
              disabled={isBusy}
              icon="refresh"
              isConfirmed={confirmedAction === 'restart'}
              isPrimary
              onPress={handleRestartNow}
              reduceMotion={reduceMotion}
              title="Restart now"
            />
          </GentleReveal>
          <GentleReveal delayMs={235} distance={10}>
            <RecoveryRow
              description={
                confirmedAction === 'adjust'
                  ? RECOVERY_CONFIRMATION_COPY.adjust.detail
                  : processingAction === 'adjust'
                    ? 'Opening checkpoint...'
                    : state.alarm.completionMethod === 'scan'
                      ? 'Change time, schedule, or code location'
                      : 'Change time, schedule, or how you finish'
              }
              disabled={isBusy}
              icon="options-outline"
              isConfirmed={confirmedAction === 'adjust'}
              onPress={handleAdjustCheckpoint}
              reduceMotion={reduceMotion}
              title="Adjust checkpoint"
            />
          </GentleReveal>
          <GentleReveal delayMs={295} distance={10}>
            <RecoveryRow
              description={
                confirmedAction === 'tomorrow'
                  ? RECOVERY_CONFIRMATION_COPY.tomorrow.detail
                  : processingAction === 'tomorrow'
                    ? 'Scheduling tomorrow...'
                    : "We'll remind you then"
              }
              disabled={isBusy}
              icon="partly-sunny-outline"
              isConfirmed={confirmedAction === 'tomorrow'}
              onPress={handleTryTomorrow}
              reduceMotion={reduceMotion}
              title="Try again tomorrow"
            />
          </GentleReveal>
        </GlassSurface>
      </GentleReveal>

      {missKey && state.alarm.isActive && state.alarm.repeatSchedule !== 'once' ? (
        <MissReasonCard
          alarm={state.alarm}
          disabled={isBusy}
          key={missKey}
          missKey={missKey}
          onAlarmChange={(alarm) => setState((current) => ({ ...current, alarm }))}
        />
      ) : null}

      <GentleReveal delayMs={350} distance={8} style={styles.bottomCopy}>
        <View style={styles.recoveryFootnote}>
          <Ionicons color={colors.muted} name="heart-outline" size={15} />
          <Text style={[styles.footnoteText, { color: colors.textSoft }]}>
            Small resets lead to big consistency.
          </Text>
        </View>

        <Text style={[styles.contextCopy, { color: colors.muted }]}>
          One slip doesn&apos;t erase your rhythm. Protect the next {routineCopy}.
        </Text>
        <View style={styles.shareConfirmationRow}>
          <Ionicons color={colors.muted} name="people-outline" size={15} />
          <Text style={[styles.footnoteText, { color: colors.textSoft }]}>{state.shareConfirmation}</Text>
        </View>
      </GentleReveal>
    </AppScreen>
  );
}

function GracePassCard({
  onUse,
  phase,
  preservedStreak,
  reduceMotion,
}: {
  onUse: () => void;
  phase: GracePassPhase;
  preservedStreak: number;
  reduceMotion: boolean;
}) {
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const isDark = colorScheme === 'dark';
  const pressScale = useSharedValue(1);
  const seal = useSharedValue(phase === 'spent' ? 1 : 0);
  const isSpent = phase === 'spent';
  const streakLabel = `${preservedStreak}-clear streak`;

  useEffect(() => {
    cancelAnimation(seal);

    if (!isSpent) {
      seal.set(0);
      return;
    }

    if (reduceMotion) {
      seal.set(1);
      return;
    }

    seal.set(withSpring(1, checklistSpring));
    return () => cancelAnimation(seal);
  }, [isSpent, reduceMotion, seal]);

  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.get() * interpolate(seal.get(), [0, 0.5, 1], [1, 1.025, 1]) }],
  }));

  const sealStyle = useAnimatedStyle(() => ({
    opacity: seal.get(),
    transform: [{ scale: interpolate(seal.get(), [0, 1], [0.6, 1]) }],
  }));

  const gold = colors.warning;

  return (
    <Animated.View style={cardStyle}>
      <Pressable
        accessibilityLabel={
          isSpent
            ? `Grace Pass used. Your ${streakLabel} is safe.`
            : `Use Grace Pass to keep your ${streakLabel}`
        }
        accessibilityRole="button"
        accessibilityState={{ disabled: phase !== 'idle' }}
        disabled={phase !== 'idle'}
        onPress={() => {
          haptics.tap();
          onUse();
        }}
        onPressIn={() => {
          if (!reduceMotion && phase === 'idle') {
            pressScale.set(withTiming(0.98, { duration: 75 }));
          }
        }}
        onPressOut={() => {
          if (!reduceMotion) {
            pressScale.set(withSpring(1, dockSpring));
          }
        }}
        style={[
          styles.graceCard,
          {
            backgroundColor: colors.warningSurface,
            borderColor: withAlpha(gold, isSpent ? '66' : '4D'),
          },
        ]}>
        <LinearGradient
          colors={[withAlpha(gold, isDark ? '2A' : '24'), withAlpha(colors.glow, isDark ? '22' : '2E'), 'transparent']}
          end={{ x: 1, y: 1 }}
          pointerEvents="none"
          start={{ x: 0, y: 0 }}
          style={StyleSheet.absoluteFillObject}
        />
        <View style={[styles.graceIcon, { backgroundColor: withAlpha(gold, '26') }]}>
          <Ionicons color={gold} name={isSpent ? 'shield-checkmark' : 'ticket'} size={20} />
          <Animated.View pointerEvents="none" style={[styles.graceSeal, { borderColor: gold }, sealStyle]} />
        </View>
        <View style={styles.graceCopy}>
          <Text style={[styles.graceEyebrow, { color: gold }]}>
            {isSpent ? 'STREAK PROTECTED' : 'GRACE PASS READY'}
          </Text>
          <Text style={[styles.graceTitle, { color: colors.text }]}>
            {isSpent ? `Your ${streakLabel} is safe` : `Use Grace Pass to keep your ${streakLabel}`}
          </Text>
          <Text style={[styles.graceBody, { color: colors.textSoft }]}>
            {isSpent
              ? 'This miss is forgiven. Earn another with 7 clears in a row.'
              : phase === 'spending'
                ? 'Using your pass…'
                : 'Your 7-clear streak earned this. One tap and this slip doesn’t count.'}
          </Text>
        </View>
        {!isSpent ? <Ionicons color={gold} name="chevron-forward" size={17} /> : null}
      </Pressable>
    </Animated.View>
  );
}

function RecoveryCheckIcon({
  color,
  reduceMotion,
}: {
  color: string;
  reduceMotion: boolean;
}) {
  const scale = useSharedValue(reduceMotion ? 1 : 0.5);

  useEffect(() => {
    cancelAnimation(scale);
    if (reduceMotion) {
      scale.set(1);
      return;
    }

    scale.set(0.5);
    scale.set(withSpring(1, checklistSpring));
    return () => cancelAnimation(scale);
  }, [reduceMotion, scale]);

  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  return (
    <Animated.View style={iconStyle}>
      <Ionicons color={color} name="checkmark-circle" size={19} />
    </Animated.View>
  );
}

function RecoveryRow({
  description,
  disabled,
  icon,
  isConfirmed,
  isPrimary,
  onPress,
  reduceMotion,
  title,
}: {
  description: string;
  disabled?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  isConfirmed?: boolean;
  isPrimary?: boolean;
  onPress: () => void;
  reduceMotion: boolean;
  title: string;
}) {
  const colors = getAppColors(useColorScheme());

  if (!isPrimary) {
    return (
      <Pressable
        accessibilityLabel={`${title}. ${description}.`}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => {
          haptics.selection();
          onPress();
        }}
        style={({ pressed }) => [
          styles.recoveryRow,
          isConfirmed && {
            backgroundColor: withAlpha(colors.successSurface, 'B8'),
            paddingHorizontal: 8,
          },
          disabled && !isConfirmed && styles.disabledRow,
          pressed && styles.pressed,
        ]}>
        <FlowIconBadge icon={isConfirmed ? 'checkmark' : icon} size="small" tone={isConfirmed ? 'success' : 'muted'} />
        <View style={styles.recoveryCopy}>
          <Text style={[styles.recoveryTitle, { color: colors.text }]}>{title}</Text>
          <Text style={[styles.recoveryDescription, { color: isConfirmed ? colors.success : colors.textSoft }]}>
            {description}
          </Text>
        </View>
        {isConfirmed ? (
          <RecoveryCheckIcon color={colors.success} reduceMotion={reduceMotion} />
        ) : (
          <Ionicons color={colors.muted} name="chevron-forward" size={17} />
        )}
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityLabel={`${title}. ${description}.`}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.primaryRecoveryRow,
        { backgroundColor: colors.primary, borderColor: colors.primaryStrong },
        disabled && !isConfirmed && styles.disabledRow,
        pressed && styles.pressed,
      ]}>
      <View style={[styles.primaryIcon, { backgroundColor: withAlpha(colors.primaryText, '18') }]}>
        <Ionicons color={colors.primaryText} name={isConfirmed ? 'checkmark' : icon} size={18} />
      </View>
      <View style={styles.primaryRecoveryCopy}>
        <Text style={[styles.primaryRecoveryTitle, { color: colors.primaryText }]}>{title}</Text>
        <Text style={[styles.primaryRecoveryDescription, { color: withAlpha(colors.primaryText, 'C4') }]}>
          {description}
        </Text>
      </View>
      {isConfirmed ? (
        <RecoveryCheckIcon color={colors.primaryText} reduceMotion={reduceMotion} />
      ) : (
        <Ionicons color={colors.primaryText} name="chevron-forward" size={17} />
      )}
    </Pressable>
  );
}

function MissedLandscape({
  isDark,
  reduceMotion,
}: {
  isDark: boolean;
  reduceMotion: boolean;
}) {
  const colors = getAppColors(useColorScheme());
  const pinSettle = useSharedValue(reduceMotion ? 1 : 0);
  const sunGlowBreath = useSharedValue(reduceMotion ? 0.5 : 0);

  useEffect(() => {
    cancelAnimation(pinSettle);
    cancelAnimation(sunGlowBreath);

    if (reduceMotion) {
      pinSettle.set(1);
      sunGlowBreath.set(0.5);
      return;
    }

    pinSettle.set(0);
    pinSettle.set(withDelay(150, withSpring(1, dockSpring)));

    sunGlowBreath.set(0);
    sunGlowBreath.set(
      withRepeat(
        withSequence(
          withTiming(1, { duration: 3000, easing: Easing.inOut(Easing.sin) }),
          withTiming(0, { duration: 3000, easing: Easing.inOut(Easing.sin) })
        ),
        -1,
        false
      )
    );

    return () => {
      cancelAnimation(pinSettle);
      cancelAnimation(sunGlowBreath);
    };
  }, [pinSettle, reduceMotion, sunGlowBreath]);

  const pinWrapStyle = useAnimatedStyle(() => {
    const p = pinSettle.get();
    return {
      opacity: interpolate(p, [0, 0.35, 1], [0, 1, 1]),
      transform: [
        { translateY: interpolate(p, [0, 1], [-12, 0]) },
        { scale: interpolate(p, [0, 1], [0.88, 1]) },
      ],
    };
  });

  const shadowStyle = useAnimatedStyle(() => {
    const p = pinSettle.get();
    return {
      opacity: interpolate(p, [0, 1], [0.3, 1]),
      transform: [{ scale: interpolate(p, [0, 1], [0.7, 1]) }],
    };
  });

  const sunGlowStyle = useAnimatedStyle(() => {
    if (reduceMotion) {
      return { opacity: 0.82, transform: [{ scale: 1 }] };
    }

    const b = sunGlowBreath.get();
    return {
      opacity: interpolate(b, [0, 1], [0.64, 0.96]),
      transform: [{ scale: interpolate(b, [0, 1], [0.94, 1.07]) }],
    };
  });

  const sunriseColors: readonly [string, string, string] = isDark
    ? [withAlpha(colors.warning, '2C'), withAlpha(colors.glow, '36'), colors.panelMuted]
    : [withAlpha(colors.warning, '30'), withAlpha(colors.glow, '38'), colors.panelMuted];

  return (
    <View style={[styles.landscape, { backgroundColor: colors.panelMuted }]}>
      <LinearGradient
        colors={sunriseColors}
        end={{ x: 0.5, y: 1 }}
        locations={[0, 0.46, 1]}
        pointerEvents="none"
        start={{ x: 0.5, y: 0 }}
        style={StyleSheet.absoluteFillObject}
      />
      <View style={[styles.mountainBack, { backgroundColor: withAlpha(colors.borderStrong, '38') }]} />
      <View style={[styles.mountainFront, { backgroundColor: withAlpha(colors.borderStrong, '24') }]} />
      <View style={styles.landscapeCenter}>
        <Animated.View
          style={[
            styles.sunGlow,
            { backgroundColor: withAlpha(colors.warning, isDark ? '2E' : '2A') },
            sunGlowStyle,
          ]}
        />
        <View style={[styles.pathShadow, { backgroundColor: withAlpha(colors.primary, '16') }]} />
        <View style={[styles.path, { backgroundColor: withAlpha(colors.elevated, 'B8') }]} />
        <Animated.View
          style={[
            styles.markerShadow,
            { backgroundColor: withAlpha(colors.primaryStrong, '20') },
            shadowStyle,
          ]}
        />
        <Animated.View style={[styles.markerPinAnchor, pinWrapStyle]}>
          <View
            style={[
              styles.markerPin,
              { backgroundColor: colors.warningSurface, borderColor: withAlpha(colors.warning, '45') },
            ]}>
            <Text style={[styles.markerText, { color: colors.warning }]}>!</Text>
          </View>
        </Animated.View>
      </View>
      <View style={[styles.plantLeft, { backgroundColor: withAlpha(colors.success, '28') }]} />
      <View style={[styles.plantLeftTwo, { backgroundColor: withAlpha(colors.success, '22') }]} />
      <View style={[styles.plantRight, { backgroundColor: withAlpha(colors.success, '24') }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    flexGrow: 1,
    gap: 10,
    paddingBottom: 32,
    paddingHorizontal: Spacing.lg,
    paddingTop: 2,
  },
  loadingBlock: {
    minHeight: 220,
  },
  heroCopy: {
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.sm,
  },
  title: {
    fontFamily: Fonts.serif,
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.4,
    lineHeight: 29,
    textAlign: 'center',
  },
  subtitle: {
    ...TextPresets.body,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  landscape: {
    alignItems: 'center',
    borderRadius: 22,
    height: 154,
    justifyContent: 'center',
    marginTop: 8,
    overflow: 'hidden',
    width: '100%',
  },
  landscapeCenter: {
    alignItems: 'center',
    height: 154,
    justifyContent: 'center',
    position: 'relative',
    width: 180,
  },
  sunGlow: {
    borderRadius: Radius.pill,
    height: 82,
    position: 'absolute',
    top: 19,
    width: 82,
  },
  mountainBack: {
    borderRadius: 120,
    height: 120,
    left: '-10%',
    position: 'absolute',
    top: 46,
    transform: [{ rotate: '12deg' }],
    width: '62%',
  },
  mountainFront: {
    borderRadius: 120,
    height: 126,
    position: 'absolute',
    right: '-12%',
    top: 56,
    transform: [{ rotate: '-13deg' }],
    width: '66%',
  },
  path: {
    borderRadius: 65,
    bottom: -14,
    height: 146,
    position: 'absolute',
    transform: [{ rotate: '10deg' }],
    width: 74,
  },
  pathShadow: {
    borderRadius: 65,
    bottom: -18,
    height: 152,
    position: 'absolute',
    transform: [{ rotate: '9deg' }],
    width: 94,
  },
  markerShadow: {
    borderRadius: Radius.pill,
    height: 30,
    position: 'absolute',
    top: 90,
    width: 54,
  },
  markerPinAnchor: {
    alignItems: 'center',
    height: 50,
    justifyContent: 'center',
    position: 'absolute',
    top: 32,
    width: 50,
  },
  markerPin: {
    alignItems: 'center',
    borderRadius: 24,
    borderWidth: 2,
    height: 50,
    justifyContent: 'center',
    transform: [{ rotate: '45deg' }],
    width: 50,
  },
  markerText: {
    fontFamily: Fonts.rounded,
    fontSize: 31,
    fontWeight: '800',
    lineHeight: 34,
    transform: [{ rotate: '-45deg' }],
  },
  plantLeft: {
    borderRadius: 14,
    bottom: -10,
    height: 72,
    left: 14,
    position: 'absolute',
    transform: [{ rotate: '-20deg' }],
    width: 18,
  },
  plantLeftTwo: {
    borderRadius: 14,
    bottom: -12,
    height: 58,
    left: 33,
    position: 'absolute',
    transform: [{ rotate: '18deg' }],
    width: 15,
  },
  plantRight: {
    borderRadius: 16,
    bottom: -12,
    height: 68,
    position: 'absolute',
    right: 22,
    transform: [{ rotate: '17deg' }],
    width: 18,
  },
  outcomePanel: {
    gap: Spacing.md,
    overflow: 'hidden',
    padding: Spacing.lg,
  },
  graceCard: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    overflow: 'hidden',
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  graceIcon: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  graceSeal: {
    borderRadius: Radius.pill,
    borderWidth: 2,
    bottom: -3,
    left: -3,
    position: 'absolute',
    right: -3,
    top: -3,
  },
  graceCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  graceEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 10,
    lineHeight: 13,
  },
  graceTitle: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
  },
  graceBody: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  actionGroup: {
    padding: Spacing.lg,
    gap: 7,
    marginTop: 2,
  },
  confirmationBanner: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    marginBottom: 2,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  confirmationIconWrap: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  confirmationCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  confirmationTitle: {
    ...TextPresets.label,
    fontSize: 13,
    lineHeight: 17,
  },
  confirmationDetail: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  recoveryRow: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 2,
    paddingVertical: 8,
  },
  recoveryCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  recoveryTitle: {
    ...TextPresets.label,
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 18,
  },
  recoveryDescription: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 12,
    lineHeight: 16,
  },
  primaryRecoveryRow: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    minHeight: 62,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  primaryIcon: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  primaryRecoveryCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  primaryRecoveryTitle: {
    ...TextPresets.label,
    fontSize: 14,
    lineHeight: 18,
  },
  primaryRecoveryDescription: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  disabledRow: {
    opacity: 0.56,
  },
  pressed: {
    opacity: 0.86,
    transform: [{ scale: 0.99 }],
  },
  bottomCopy: {
    gap: 7,
    marginTop: 'auto',
    paddingTop: Spacing.md,
  },
  recoveryFootnote: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    paddingTop: 6,
  },
  shareConfirmationRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
  },
  footnoteText: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  contextCopy: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
  },
});
