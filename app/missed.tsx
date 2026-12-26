import { Ionicons } from '@expo/vector-icons';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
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
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { MissReasonCard } from '@/components/miss-reason-card';
import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { DateTimeSheet } from '@/components/ui/date-time-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { DayDial, DayDialEvent } from '@/components/ui/day-dial';
import { FlowTopBar } from '@/components/ui/flow-primitives';
import { Plot } from '@/components/ui/plot';
import { LoadingBlock } from '@/components/ui/loading-block';
import { Spinner } from '@/components/ui/spinner';
import { checklistSpring, dockSpring, revealTiming } from '@/constants/motion';
import { Gutter, Radius, Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  formatAlarmRuntimeTime,
  formatScheduledFor,
  getAlarmById,
  hydrateAlarmRuntimeForCurrentUser,
  logMissLate,
  readAlarmStore,
  rescheduleAlarm,
  restartAlarmNow,
  spendGracePassForMissedCheckpoint,
} from '@/lib/alarms';
import { describeEmergencyStop, getFailureOccurrenceTimestamp } from '@/lib/alarm-history';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { formatGracePeriodLabel } from '@/lib/checkpoint-templates';
import { rememberComebackOfferForMiss } from '@/lib/comeback';
import { getComebackOfferKey } from '@/lib/comeback-plan';
import { haptics } from '@/lib/haptics';
import {
  applyLateLogs,
  canChangeLateLog,
  formatDoneLate,
  getWindowClosedAt,
  resolveLateTime,
  wasClosedByStop,
} from '@/lib/late-log-plan';
import { endCheckpointActivity } from '@/lib/live-activity';
import {
  GracePassRecovery,
  getGracePassRecovery,
  getProgressSummary,
  ProgressSummary,
} from '@/lib/progress';
import { listMySocialCircles } from '@/lib/social/circles';
import { waitAtMost } from '@/lib/social/connection-plan';
import { findCircleName, getOutcomeShareConfirmation, isOutcomeShared } from '@/lib/social/settings';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm, FailureHistoryEntry } from '@/types/alarm';
import { useGoBack } from '@/hooks/use-go-back';

type MissedScreenState = {
  alarm: Alarm | null;
  /** Within a day of the miss, and not tried again since. */
  canLogLate: boolean;
  graceRecovery: GracePassRecovery | null;
  latestFailure: FailureHistoryEntry | null;
  progressSummary: ProgressSummary | null;
  shareConfirmation: string;
};

type RecoveryAction = 'restart' | 'adjust' | 'tomorrow';
type GracePassPhase = 'idle' | 'spending' | 'spent';

const CONFIRMATION_BEAT_MS = 420;
const CONFIRMATION_BEAT_REDUCED_MS = 180;
/** The circle's name is a detail, so the way to recover does not wait for it any longer. */
const CIRCLE_NAME_WAIT_MS = 1_500;

const ANALYTICS_ACTION_BY_RECOVERY_ACTION: Record<RecoveryAction, 'retry' | 'reschedule' | 'edit'> = {
  adjust: 'edit',
  restart: 'retry',
  tomorrow: 'reschedule',
};

const RECOVERY_CONFIRMATION_COPY: Record<RecoveryAction, { title: string; detail: string }> = {
  restart: {
    title: 'Starting again',
    detail: 'Opening the check-in.',
  },
  adjust: {
    title: 'Opening checkpoint',
    detail: 'Opening the editor.',
  },
  tomorrow: {
    title: 'Set for tomorrow',
    detail: 'Your checkpoint is set.',
  },
};

function formatClockTime(date: Date) {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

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
        { scale: interpolate(p, [0, 1], [0.985, 1]) },
      ],
    };
  });

  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      style={[styles.confirmationBanner, { backgroundColor: colors.successSurface }, bannerStyle]}>
      <Plot size={22} status="cleared" />
      <View style={styles.confirmationCopy}>
        <Text style={[styles.confirmationTitle, { color: colors.text }]}>{copy.title}</Text>
        <Text style={[styles.confirmationDetail, { color: colors.textSoft }]}>{copy.detail}</Text>
      </View>
    </Animated.View>
  );
}

export default function MissedScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const { alert } = useAppDialog();
  const { getShown } = useAlarmAttention();
  const params = useLocalSearchParams<{ alarmId?: string }>();
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);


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
  const [isSavingLateTime, setIsSavingLateTime] = useState(false);
  const [isLateTimeSheetVisible, setIsLateTimeSheetVisible] = useState(false);
  const lateCardRef = useRef<ViewInstance>(null);
  const [state, setState] = useState<MissedScreenState>({
    alarm: null,
    canLogLate: false,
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
      setState({ alarm: null, canLogLate: false, graceRecovery: null, latestFailure: null, progressSummary: null, shareConfirmation: 'Private. Not shared.' });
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
      const circles = alarm?.socialSettings?.circleId
        ? await waitAtMost(listMySocialCircles(), CIRCLE_NAME_WAIT_MS).catch(() => [])
        : [];
      const circleName = findCircleName(circles, alarm?.socialSettings?.circleId);

      const graceRecovery = alarm ? getGracePassRecovery(store, alarm.id) : null;

      if (loadMissedRequestRef.current === requestId) {
        // This screen makes the Grace Pass offer, so Today shouldn't repeat it.
        if (graceRecovery?.eligible && graceRecovery.failure) {
          void rememberComebackOfferForMiss(graceRecovery.failure).catch(() => null);
        }

        setState((current) => ({
          alarm,
          canLogLate: latestFailure !== null && canChangeLateLog(latestFailure),
          graceRecovery,
          // A late time saved while this was loading is newer than what was read.
          latestFailure:
            latestFailure && current.latestFailure
              ? applyLateLogs([latestFailure], [current.latestFailure])[0]
              : latestFailure,
          progressSummary: getProgressSummary(store),
          shareConfirmation: getOutcomeShareConfirmation(alarm?.socialSettings, 'missed', circleName),
        }));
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
  const stopSentence = state.latestFailure ? describeEmergencyStop(state.latestFailure) : null;
  const isAlarm = state.alarm !== null && getShown(state.alarm) === 'alarm';
  const largeText = useWindowDimensions().fontScale >= 1.4;
  const missedEvents = useMemo<DayDialEvent[]>(() => {
    if (!state.latestFailure) return [];
    const missedRun = new Date(getFailureOccurrenceTimestamp(state.latestFailure));
    return [
      { id: 'miss', alarmId: 'miss', minutesOfDay: missedRun.getHours() * 60 + missedRun.getMinutes(), status: 'missed' },
    ];
  }, [state.latestFailure]);
  const nextRunLabel =
    state.alarm?.isActive && state.alarm.scheduledFor && new Date(state.alarm.scheduledFor).getTime() > Date.now()
      ? formatScheduledFor(state.alarm.scheduledFor)
      : null;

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
        haptics.error();
        const message =
          error instanceof Error ? error.message : 'The recovery action could not be completed right now.';
        void alert({ title: 'Couldn’t update checkpoint', description: message, tone: 'warning' });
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
        await restartAlarmNow(alarm, state.latestFailure ?? undefined);
        await trackRecovery('restart');
      },
      () => {
        router.replace(`/ringing?alarmId=${alarm.id}`);
      }
    );
  }, [handleRecoveryAction, router, state.alarm, state.latestFailure, trackRecovery]);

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
        router.dismissTo('/');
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
      void alert({ title: 'Couldn’t use the Grace Pass', description: message, tone: 'warning' });
    }
  }, [alert, gracePhase, state.alarm, state.graceRecovery?.eligible]);

  const doneLateAt = state.latestFailure?.doneLateAt;
  const canOfferLateLog = state.canLogLate && !doneLateAt;
  const lateNote = [
    state.latestFailure?.gracedAt || gracePhase === 'spent'
      ? 'Your Grace Pass covers this miss.'
      : 'It still counts as missed.',
    isOutcomeShared(state.alarm?.socialSettings, 'missed') ? 'Your circle can see the time.' : null,
  ]
    .filter(Boolean)
    .join(' ');

  const saveLateTime = async (time: Date | null) => {
    const { alarm, latestFailure } = state;

    if (!alarm || !latestFailure || isSavingLateTime) {
      return;
    }

    const isFirstTime = !latestFailure.doneLateAt;
    setIsSavingLateTime(true);

    try {
      const savedFailure = await logMissLate(latestFailure, time);
      if (isFirstTime) {
        void trackAnalyticsEvent('miss_recovery_action', {
          useCaseType: alarm.useCaseType,
          repeatSchedule: alarm.repeatSchedule,
          gracePeriodSeconds: alarm.gracePeriodSeconds,
          action: 'log_late',
        }).catch(() => null);
      }
      if (!isMountedRef.current) {
        return;
      }
      setState((current) => ({ ...current, latestFailure: savedFailure }));
      if (savedFailure.doneLateAt) {
        haptics.success();
      }
      // After a change the sheet hands focus back to the card, which reads out the new time.
      if (isFirstTime || !savedFailure.doneLateAt) {
        AccessibilityInfo.announceForAccessibilityWithOptions(
          savedFailure.doneLateAt
            ? `${formatDoneLate(savedFailure.doneLateAt)}. ${lateNote}`
            : 'Late time removed.',
          { queue: true }
        );
      }
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      haptics.error();
      void alert({
        title: 'Couldn’t save the time',
        description: error instanceof Error ? error.message : 'Try again in a moment.',
        tone: 'warning',
      });
    } finally {
      if (isMountedRef.current) {
        setIsSavingLateTime(false);
      }
    }
  };

  const windowClosedAt =
    state.alarm && state.latestFailure
      ? getWindowClosedAt(state.latestFailure, state.alarm.gracePeriodSeconds)
      : null;
  const windowClosedLabel = windowClosedAt ? formatClockTime(windowClosedAt) : '';
  const windowClosedBy =
    windowClosedAt && state.latestFailure && wasClosedByStop(state.latestFailure, windowClosedAt)
      ? 'when you stopped the alarm'
      : 'when the window closed';
  const pickLateTime = (picked: Date) =>
    windowClosedAt && resolveLateTime(picked.getHours(), picked.getMinutes(), windowClosedAt, new Date());
  const getLateTimeProblem = (picked: Date) =>
    `${formatClockTime(picked)} doesn’t fit. Choose between ${windowClosedLabel}, ${windowClosedBy}, and now.`;

  const handleChangeLateTime = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        mode: 'time',
        onChange: (event, picked) => {
          if (event.type !== 'set' || !picked) {
            return;
          }
          const pickedTime = pickLateTime(picked);
          if (pickedTime) {
            void saveLateTime(pickedTime);
          } else {
            void alert({ title: 'When did you do it?', description: getLateTimeProblem(picked) });
          }
        },
        value: new Date(state.latestFailure?.doneLateAt ?? Date.now()),
      });
      return;
    }

    setIsLateTimeSheetVisible(true);
  };

  const handleConfirmLateTime = (picked: Date) => {
    const pickedTime = pickLateTime(picked);

    if (!pickedTime) {
      // The sheet stays open, and its description already says what fits.
      haptics.error();
      AccessibilityInfo.announceForAccessibility(getLateTimeProblem(picked));
      return;
    }

    setIsLateTimeSheetVisible(false);
    void saveLateTime(pickedTime);
  };

  const missKey = state.latestFailure ? getComebackOfferKey(state.latestFailure) : null;
  const isBusy =
    processingAction !== null || confirmedAction !== null || gracePhase === 'spending' || isSavingLateTime;

  if (isLoading) {
    return (
      <AppScreen contentStyle={styles.screenContent}>
        <LoadingBlock
          description="Getting the missed run."
          layout="detail"
          style={styles.loadingBlock}
          title="Loading checkpoint"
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
          actionLabel="Go to Today"
          description="The miss is in your history, but the checkpoint itself has been deleted."
          fill
          icon="time-outline"
          onAction={() => router.dismissTo('/')}
          title="This checkpoint was deleted"
        />
      </AppScreen>
    );
  }

  return (
    <AppScreen contentStyle={styles.screenContent}>
      <FlowTopBar
        leftAccessibilityLabel="Back to today"
        leftIcon="chevron-back"
        onLeftPress={() => router.dismissTo('/')}
        title="Missed checkpoint"
      />

      <GentleReveal delayMs={0} distance={10} style={[styles.hero, largeText && styles.heroStacked]}>
        <View style={styles.heroCopy}>
          <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={[styles.title, { color: colors.text }]}>{state.alarm.label}</Text>
          {stopSentence ? (
            <Text style={[styles.subtitle, { color: colors.textSoft }]}>{stopSentence}</Text>
          ) : null}
          <Text style={[styles.subtitle, { color: colors.textSoft }]}>
            {stopSentence ? 'It was due' : 'Missed'} {missedAtLabel}.
          </Text>
          {nextRunLabel ? (
            <Text style={[styles.subtitle, { color: colors.textSoft }]}>Next run {nextRunLabel}.</Text>
          ) : null}
        </View>
        <DayDial events={missedEvents} focusId="miss" size={144} style={styles.heroDial} />
      </GentleReveal>

      {state.graceRecovery?.eligible ? (
        <GentleReveal delayMs={0} distance={10}>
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

      <GentleReveal delayMs={0} distance={10}>
        <View style={styles.actionGroup}>
          {confirmedAction ? (
            <RecoveryConfirmationBanner action={confirmedAction} reduceMotion={reduceMotion} />
          ) : null}
          {doneLateAt ? (
            <LateLogCard
              canChange={state.canLogLate}
              copyRef={lateCardRef}
              disabled={isBusy}
              doneLateAt={doneLateAt}
              note={lateNote}
              onChangeTime={handleChangeLateTime}
              onUndo={() => void saveLateTime(null)}
            />
          ) : (
            <RecoveryRow
              description={
                confirmedAction === 'restart'
                  ? RECOVERY_CONFIRMATION_COPY.restart.detail
                  : `Opens a new ${formatGracePeriodLabel(state.alarm.gracePeriodSeconds)} window${isAlarm ? '. The alarm can ring again' : ''}`
              }
              disabled={isBusy}
              busyLabel={processingAction === 'restart' ? 'Starting' : undefined}
              isConfirmed={confirmedAction === 'restart'}
              isPrimary
              onPress={handleRestartNow}
              reduceMotion={reduceMotion}
              title="Try again now"
            />
          )}
          {canOfferLateLog ? (
            <RecoveryRow
              busyLabel={isSavingLateTime ? 'Saving' : undefined}
              description="Adds the time. It still counts as missed."
              disabled={isBusy}
              isFirst
              onPress={() => void saveLateTime(new Date())}
              reduceMotion={reduceMotion}
              title="I did it late"
            />
          ) : null}
          <RecoveryRow
            description={
              confirmedAction === 'adjust'
                ? RECOVERY_CONFIRMATION_COPY.adjust.detail
                : state.alarm.completionMethod === 'scan'
                  ? 'Change the time, schedule or code'
                  : 'Change the time, schedule or how you finish'
            }
            busyLabel={processingAction === 'adjust' ? 'Opening' : undefined}
            disabled={isBusy}
            isConfirmed={confirmedAction === 'adjust'}
            isFirst={!canOfferLateLog}
            onPress={handleAdjustCheckpoint}
            reduceMotion={reduceMotion}
            title="Adjust checkpoint"
          />
          <RecoveryRow
            description={
              confirmedAction === 'tomorrow'
                ? RECOVERY_CONFIRMATION_COPY.tomorrow.detail
                : `${isAlarm ? 'Rings' : 'Reminds you'} at ${formatAlarmRuntimeTime(state.alarm)}`
            }
            busyLabel={processingAction === 'tomorrow' ? 'Scheduling' : undefined}
            disabled={isBusy}
            isConfirmed={confirmedAction === 'tomorrow'}
            onPress={handleTryTomorrow}
            reduceMotion={reduceMotion}
            title="Try again tomorrow"
          />
        </View>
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

      <Text style={[styles.footnoteText, { color: colors.textSoft }]}>{state.shareConfirmation}</Text>

      {doneLateAt && Platform.OS !== 'android' ? (
        <DateTimeSheet
          confirmLabel="Save time"
          description={(picked) =>
            pickLateTime(picked)
              ? `Between ${windowClosedLabel}, ${windowClosedBy}, and now.`
              : getLateTimeProblem(picked)
          }
          mode="time"
          onClose={() => setIsLateTimeSheetVisible(false)}
          onConfirm={handleConfirmLateTime}
          returnFocusRef={lateCardRef}
          title="When did you do it?"
          value={new Date(doneLateAt)}
          visible={isLateTimeSheetVisible}
        />
      ) : null}
    </AppScreen>
  );
}

/** Takes the place of the button and the row above it, at about their height, so the rest holds still. */
function LateLogCard({
  canChange,
  copyRef,
  disabled,
  doneLateAt,
  note,
  onChangeTime,
  onUndo,
}: {
  canChange: boolean;
  copyRef: React.RefObject<ViewInstance | null>;
  disabled: boolean;
  doneLateAt: string;
  note: string;
  onChangeTime: () => void;
  onUndo: () => void;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <GentleReveal distance={0} style={[styles.lateCard, { backgroundColor: colors.card }]}>
      <View accessible ref={copyRef} style={styles.lateCopy}>
        <Text style={[styles.recoveryTitle, { color: colors.text }]}>{formatDoneLate(doneLateAt)}</Text>
        <Text style={[styles.recoveryDescription, { color: colors.textSoft }]}>{note}</Text>
      </View>
      {canChange ? (
        <View style={styles.lateActions}>
          <AppButton
            accessibilityLabel={`Change the time, now ${formatClockTime(new Date(doneLateAt))}`}
            disabled={disabled}
            label="Change time"
            onPress={onChangeTime}
            size="compact"
            variant="tonal"
          />
          <AppButton
            accessibilityLabel="Undo, remove the late time"
            disabled={disabled}
            label="Undo"
            onPress={onUndo}
            size="compact"
            variant="ghost"
          />
        </View>
      ) : null}
    </GentleReveal>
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

  const pressScale = useSharedValue(1);
  const pressOpacity = useSharedValue(1);
  const seal = useSharedValue(phase === 'spent' ? 1 : 0);
  const isSpent = phase === 'spent';
  const streakLabel = `streak of ${preservedStreak}`;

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
    opacity: pressOpacity.get(),
    transform: [{ scale: pressScale.get() * interpolate(seal.get(), [0, 0.5, 1], [1, 1.012, 1]) }],
  }));

  return (
    <Animated.View style={cardStyle}>
      <Pressable
        accessibilityLabel={
          isSpent
            ? `Grace Pass used. Your ${streakLabel} is safe.`
            : phase === 'spending'
              ? 'Using your Grace Pass'
              : `Use Grace Pass to keep your ${streakLabel}`
        }
        accessibilityRole="button"
        accessibilityState={{ busy: phase === 'spending', disabled: phase !== 'idle' }}
        disabled={phase !== 'idle'}
        onPress={() => {
          haptics.tap();
          onUse();
        }}
        onPressIn={() => {
          if (reduceMotion) {
            pressOpacity.set(0.7);
          } else if (phase === 'idle') {
            pressScale.set(withTiming(0.98, { duration: 75 }));
          }
        }}
        onPressOut={() => {
          pressOpacity.set(1);
          if (!reduceMotion) {
            pressScale.set(withSpring(1, dockSpring));
          }
        }}
        style={[styles.graceCard, { backgroundColor: isSpent ? colors.successSurface : colors.card }]}>
        {/* A spare index: hollow while it is banked, filled once it covers the miss. */}
        <Plot size={32} status={isSpent ? 'cleared' : 'upcoming'} />
        <View style={styles.graceCopy}>
          <Text style={[styles.graceTitle, { color: colors.text }]}>
            {isSpent ? `Your ${streakLabel} is safe` : `Keep your ${streakLabel}`}
          </Text>
          <Text style={[styles.graceBody, { color: colors.textSoft }]}>
            {isSpent
              ? 'This miss doesn’t count. 7 clears in a row earn another pass.'
              : 'Use your Grace Pass and this miss won’t count.'}
          </Text>
        </View>
        {phase === 'spending' ? (
          <Spinner size={18} />
        ) : !isSpent ? (
          <Ionicons color={colors.muted} name="chevron-forward" size={17} />
        ) : null}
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
  busyLabel,
  description,
  disabled,
  isConfirmed,
  isFirst,
  isPrimary,
  onPress,
  reduceMotion,
  title,
}: {
  /** Set while this row's action is under way. A spinner stands in for the arrow and a screen reader says this. */
  busyLabel?: string;
  description: string;
  disabled?: boolean;
  isConfirmed?: boolean;
  /** Right under the button, which separates it already. */
  isFirst?: boolean;
  isPrimary?: boolean;
  onPress: () => void;
  reduceMotion: boolean;
  title: string;
}) {
  const colors = getAppColors(useColorScheme());
  const isBusy = Boolean(busyLabel) && !isConfirmed;
  const accessibilityLabel = `${title}. ${((isBusy && busyLabel) || description).replace(/\.$/, '')}.`;

  if (!isPrimary) {
    return (
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ busy: isBusy, disabled }}
        disabled={disabled}
        onPress={() => {
          haptics.selection();
          onPress();
        }}
        style={({ pressed }) => [
          styles.recoveryRow,
          { borderTopColor: isFirst ? 'transparent' : colors.line },
          disabled && !isConfirmed && !isBusy && styles.disabledRow,
          pressed && styles.pressed,
        ]}>
        <View style={styles.recoveryCopy}>
          <Text style={[styles.recoveryTitle, { color: colors.text }]}>{title}</Text>
          <Text style={[styles.recoveryDescription, { color: isConfirmed ? colors.success : colors.textSoft }]}>
            {description}
          </Text>
        </View>
        {isConfirmed ? (
          <RecoveryCheckIcon color={colors.success} reduceMotion={reduceMotion} />
        ) : isBusy ? (
          <Spinner size={18} />
        ) : (
          <Ionicons color={colors.muted} name="chevron-forward" size={17} />
        )}
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ busy: isBusy, disabled }}
      disabled={disabled}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.primaryRecoveryRow,
        { backgroundColor: colors.primary },
        disabled && !isConfirmed && !isBusy && styles.disabledRow,
        pressed && styles.pressed,
      ]}>
      <View style={styles.primaryRecoveryCopy}>
        <Text style={[styles.primaryRecoveryTitle, { color: colors.primaryText }]}>{title}</Text>
        <Text style={[styles.primaryRecoveryDescription, { color: colors.primaryText, opacity: 0.8 }]}>
          {description}
        </Text>
      </View>
      {isConfirmed ? (
        <RecoveryCheckIcon color={colors.primaryText} reduceMotion={reduceMotion} />
      ) : isBusy ? (
        <Spinner color={colors.primaryText} size={18} />
      ) : (
        <Ionicons color={colors.primaryText} name="chevron-forward" size={17} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    flexGrow: 1,
    gap: Spacing.xl,
    paddingBottom: Spacing.xxl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.sm,
  },
  loadingBlock: {
    minHeight: 220,
  },
  hero: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.lg,
    paddingVertical: Spacing.sm,
  },
  heroStacked: {
    alignItems: 'flex-start',
    flexDirection: 'column',
  },
  heroCopy: {
    flex: 1,
    gap: Spacing.xs,
  },
  heroDial: {
    alignSelf: 'auto',
    marginRight: -Spacing.sm,
  },
  title: {
    ...TextPresets.titleLg,
  },
  subtitle: {
    ...TabularType,
    fontSize: 16,
    lineHeight: 22,
  },
  graceCard: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    flexDirection: 'row',
    gap: Spacing.lg,
    padding: Spacing.lg,
  },
  graceCopy: {
    flex: 1,
    gap: 3,
    minWidth: 0,
  },
  graceTitle: {
    ...TextPresets.label,
    fontSize: 17,
    lineHeight: 22,
  },
  graceBody: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  actionGroup: {
    gap: 0,
  },
  lateCard: {
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    gap: Spacing.md,
    marginVertical: Spacing.md,
    padding: Spacing.lg,
  },
  lateCopy: {
    gap: 3,
  },
  lateActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  confirmationBanner: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    flexDirection: 'row',
    gap: Spacing.md,
    marginTop: Spacing.md,
    padding: Spacing.md,
  },
  confirmationCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  confirmationTitle: {
    ...TextPresets.label,
    fontSize: 15,
  },
  confirmationDetail: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
  recoveryRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 68,
    paddingVertical: Spacing.md,
  },
  recoveryCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  recoveryTitle: {
    ...TextPresets.label,
    flexShrink: 1,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  recoveryDescription: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  primaryRecoveryRow: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    flexDirection: 'row',
    gap: Spacing.md,
    marginBottom: Spacing.md,
    marginTop: Spacing.md,
    minHeight: 72,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  primaryRecoveryCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  primaryRecoveryTitle: {
    ...TextPresets.label,
    fontSize: 17,
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  primaryRecoveryDescription: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  disabledRow: {
    opacity: 0.5,
  },
  pressed: {
    opacity: 0.7,
  },
  footnoteText: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    marginTop: 'auto',
  },
});
