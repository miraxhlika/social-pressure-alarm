import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View, type ViewInstance } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';

import { allowReminders, useAllowAlarms } from '@/components/reach-warning';
import { AppScreen } from '@/components/ui/app-screen';
import { AppButton } from '@/components/ui/app-button';
import { ClockText } from '@/components/ui/clock-text';
import { DateTimeSheet } from '@/components/ui/date-time-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import {
  FlowTopBar,
} from '@/components/ui/flow-primitives';
import { LoadingBlock } from '@/components/ui/loading-block';
import { Plot } from '@/components/ui/plot';
import { ReadingRow } from '@/components/ui/reading-row';
import { StatusPill } from '@/components/ui/status-pill';
import { Radius, Spacing, TabularType, TextPresets, getAppColors, Gutter } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useStepAccess } from '@/hooks/use-step-access';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useReturnToApp } from '@/hooks/use-return-to-app';
import { useCanAskStillUp } from '@/hooks/use-still-up';
import {
  ALARM_RUNTIME_CACHE_MAX_AGE_MS,
  createNextAlarmDateForSchedule,
  deleteAlarm,
  formatAlarmRuntimeTime,
  formatRepeatSchedule,
  formatScheduledFor,
  getAlarmPhase,
  getCachedHydratedAlarmStoreForScope,
  hydrateAlarmRuntimeForCurrentUser,
  rescheduleAlarm,
  updateAlarm,
} from '@/lib/alarms';
import {
  getCountedMisses,
  getFailureOccurrenceTimestamp,
  getSuccessOccurrenceTimestamp,
  wasClearedEarly,
} from '@/lib/alarm-history';
import { getProof, getProofCodeType } from '@/lib/checkpoint-completion';
import { STEPS_TO_WALK, getWalkFallbackNote } from '@/lib/checkpoint-steps-plan';
import { isTagReaderAvailable } from '@/lib/checkpoint-tag';
import { TAG_FALLBACK_NOTE } from '@/lib/checkpoint-tag-plan';
import { getCheckpointStreaks } from '@/lib/checkpoint-streak';
import {
  describeFallback,
  getNextFallback,
  getRingingCheckpoints,
  type ShownAttention,
} from '@/lib/attention-choice-plan';
import { formatGracePeriodLabel, getEnteredPlace, getUseCaseLabel } from '@/lib/checkpoint-templates';
import { endDayOff, pauseUntil, readNextSkipDate, skipNextRun } from '@/lib/day-off';
import { getRepeatRule } from '@/lib/alarm-schedule';
import { DayOff, getDayOff, MAX_PAUSE_DAYS, planPauseUntil, planSkipNextRun } from '@/lib/day-off-plan';
import { canCheckInEarly } from '@/lib/early-check-in';
import { haptics } from '@/lib/haptics';
import { getNotificationPermissionState, isNotificationPermissionEnabled } from '@/lib/notifications';
import { getProgressSummary, ProgressSummary } from '@/lib/progress';
import { findCrowdingAlarm } from '@/lib/ring-spacing-plan';
import { getCheckpointSocialDescription } from '@/lib/social/settings';
import { getStillUpSetting } from '@/lib/still-up-plan';
import { GUEST_STORAGE_SCOPE } from '@/lib/storage';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useSocialSession } from '@/providers/social-session-provider';
import { Alarm, AlarmStore, FailureHistoryEntry, SuccessHistoryEntry } from '@/types/alarm';
import { useGoBack } from '@/hooks/use-go-back';

type CheckpointDetailsState = {
  alarm: Alarm | null;
  /** All of them, to name the one in the way of an alarm. */
  alarms: Alarm[];
  dayOff: DayOff | null;
  progressSummary: ProgressSummary | null;
  successes: SuccessHistoryEntry[];
  failures: FailureHistoryEntry[];
  currentStreak: number;
  longestStreak: number;
};

function createEmptyCheckpointDetailsState(): CheckpointDetailsState {
  return {
    alarm: null,
    alarms: [],
    dayOff: null,
    progressSummary: null,
    successes: [],
    failures: [],
    currentStreak: 0,
    longestStreak: 0,
  };
}

function getCheckpointDetailsKey(storageScope: string, checkpointId: string) {
  return `${storageScope}:${checkpointId}`;
}

function getCheckpointDetailsState(store: AlarmStore, checkpointId: string): CheckpointDetailsState {
  const alarm = store.alarms.find((candidate) => candidate.id === checkpointId) ?? null;

  return {
    alarm,
    alarms: store.alarms,
    dayOff: alarm ? getDayOff(alarm, store) : null,
    progressSummary: getProgressSummary(store),
    successes: store.successHistory.filter((entry) => entry.alarmId === checkpointId),
    failures: getCountedMisses(store.failureHistory).filter((entry) => entry.alarmId === checkpointId),
    ...getCheckpointStreakState(store, checkpointId),
  };
}

function getCheckpointStreakState(store: AlarmStore, checkpointId: string) {
  const streaks = getCheckpointStreaks(store, checkpointId);

  return { currentStreak: streaks.current, longestStreak: streaks.longest };
}

function getCachedCheckpointDetailsState(checkpointId: string, storageScope: string) {
  const cachedStore = getCachedHydratedAlarmStoreForScope(storageScope);

  return cachedStore ? getCheckpointDetailsState(cachedStore, checkpointId) : null;
}

function getPhaseCopy(alarm: Alarm | null) {
  if (!alarm) {
    return { label: 'Unavailable', tone: 'warning' as const };
  }

  const phase = getAlarmPhase(alarm);

  switch (phase) {
    case 'ringing':
      return {
        label: alarm.completionMethod === 'scan' ? 'Scan now' : 'Check in now',
        tone: 'warning' as const,
      };
    case 'missed':
      return { label: 'Missed', tone: 'danger' as const };
    case 'inactive':
      return alarm.lastOutcome === 'confirmed'
        ? { label: 'Cleared', tone: 'success' as const }
        : { label: 'Paused', tone: 'default' as const };
    case 'scheduled':
      return { label: 'Scheduled', tone: 'primary' as const };
    default:
      return { label: 'Draft', tone: 'default' as const };
  }
}

// The hero already shows the clock time in large type, so this line names only the cadence.
function formatScheduleLine(alarm: Alarm) {
  if (alarm.repeatSchedule !== 'once') {
    return formatRepeatSchedule(alarm);
  }

  return alarm.isActive && alarm.scheduledFor
    ? formatScheduledForCompact(alarm.scheduledFor)
    : 'One-time';
}

// The hero shows only a clock time, so name the day: right after a daily run clears,
// "NEXT RUN 00:23" would otherwise read as if it were due again now.
function getRunDayLabel(scheduledFor?: string, now = new Date()) {
  const date = scheduledFor ? new Date(scheduledFor) : null;

  if (!date || Number.isNaN(date.getTime())) {
    return null;
  }

  const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const dayOffset = Math.round((startOfDay(date) - startOfDay(now)) / (24 * 60 * 60 * 1000));

  if (dayOffset === 0) {
    return 'Today';
  }

  if (dayOffset === 1) {
    return 'Tomorrow';
  }

  return date
    .toLocaleDateString([], dayOffset > 1 && dayOffset < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' });
}

function getHeroCategory(phase: ReturnType<typeof getAlarmPhase>, scheduledFor?: string) {
  switch (phase) {
    case 'ringing':
      return 'Live now';
    case 'missed':
      return 'Missed run';
    case 'scheduled': {
      const day = getRunDayLabel(scheduledFor);
      return day ? `Next run · ${day}` : 'Next run';
    }
    default:
      return 'Saved time';
  }
}

/** Such as "Wed 16 Dec", in the order the phone's language uses. */
function formatRunDay(date: Date) {
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatDayOffSummary(dayOff: DayOff) {
  return dayOff.skippedCount === 1
    ? `Skipping ${formatRunDay(dayOff.skippedRun)}. Your streak is safe.`
    : `Paused until ${formatRunDay(dayOff.resumesAt)}. Your streak is safe.`;
}

/** The first day worth pausing until: the one after the next run. */
function getFirstResumeDay(alarm: Alarm) {
  const day = new Date(alarm.scheduledFor ?? Date.now());
  day.setHours(12, 0, 0, 0);
  day.setDate(day.getDate() + 1);
  return day;
}

function formatScheduledForCompact(timestamp: string) {
  const date = new Date(timestamp).toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  return `One-time · ${date}`;
}

export default function CheckpointDetailsScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const { alert, confirm } = useAppDialog();
  const params = useLocalSearchParams<{ id?: string }>();
  const colors = getAppColors(useColorScheme());
  const { isLoading: isSocialSessionLoading, user } = useSocialSession();
  const checkpointId = typeof params.id === 'string' ? params.id : undefined;
  const storageScope = isSocialSessionLoading ? null : user?.id ?? GUEST_STORAGE_SCOPE;
  const initialDetailsState =
    checkpointId && storageScope ? getCachedCheckpointDetailsState(checkpointId, storageScope) : null;
  const initialDetailsKey =
    checkpointId && storageScope && initialDetailsState ? getCheckpointDetailsKey(storageScope, checkpointId) : null;
  const loadedDetailsKeyRef = useRef<string | null>(initialDetailsKey);
  const loadDetailsRequestRef = useRef(0);
  const [isLoading, setIsLoading] = useState(!initialDetailsState);
  const [loadError, setLoadError] = useState('');
  const [state, setState] = useState<CheckpointDetailsState>(
    initialDetailsState ?? createEmptyCheckpointDetailsState
  );

  const [notificationsOn, setNotificationsOn] = useState<boolean | null>(null);
  const [nextSkipDate, setNextSkipDate] = useState<Date | null>(null);
  const pauseButton = useRef<ViewInstance>(null);
  const [isPauseSheetVisible, setIsPauseSheetVisible] = useState(false);
  const [isChangingDayOff, setIsChangingDayOff] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // Keeps "Check in early" and the live state right while the screen stays open.
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(interval);
  }, []);

  const loadDetails = useCallback(async () => {
    const requestId = loadDetailsRequestRef.current + 1;
    loadDetailsRequestRef.current = requestId;

    if (!checkpointId) {
      loadedDetailsKeyRef.current = null;
      setLoadError('');
      setState(createEmptyCheckpointDetailsState());
      setIsLoading(false);
      return;
    }

    if (!storageScope) {
      setIsLoading(true);
      return;
    }

    const detailsKey = getCheckpointDetailsKey(storageScope, checkpointId);
    const cachedDetailsState = getCachedCheckpointDetailsState(checkpointId, storageScope);
    const hasLoadedDetails = loadedDetailsKeyRef.current === detailsKey;

    if (cachedDetailsState && !hasLoadedDetails) {
      loadedDetailsKeyRef.current = detailsKey;
      setLoadError('');
      setState(cachedDetailsState);
    }

    if (!cachedDetailsState && !hasLoadedDetails) {
      setState(createEmptyCheckpointDetailsState());
      setIsLoading(true);
    } else {
      setIsLoading(false);
    }

    try {
      const [store, skipDate, notifications] = await Promise.all([
        hydrateAlarmRuntimeForCurrentUser({ maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS }),
        readNextSkipDate(checkpointId),
        getNotificationPermissionState().then(isNotificationPermissionEnabled).catch(() => null),
      ]);

      if (loadDetailsRequestRef.current === requestId) {
        setLoadError('');
        setNextSkipDate(skipDate);
        setNotificationsOn(notifications);
        setState(getCheckpointDetailsState(store, checkpointId));
      }
    } catch (error) {
      if (loadDetailsRequestRef.current === requestId) {
        setLoadError(error instanceof Error ? error.message : 'Checkpoint details could not be loaded right now.');
      }
    } finally {
      if (loadDetailsRequestRef.current === requestId) {
        loadedDetailsKeyRef.current = detailsKey;
        setIsLoading(false);
      }
    }
  }, [checkpointId, storageScope]);

  useFocusEffect(
    useCallback(() => {
      void loadDetails();
    }, [loadDetails])
  );

  const alarm = state.alarm;
  // Setting the rings needs the checkpoints read again, not only shown again.
  const refreshRings = useCallback(() => {
    void hydrateAlarmRuntimeForCurrentUser()
      .then(() => loadDetails())
      .catch(() => null);
  }, [loadDetails]);
  const { allowAlarms, canAsk } = useAllowAlarms(refreshRings);
  // Alarms may have been allowed in Settings.
  useReturnToApp(refreshRings);
  const { access, canChoose, getShown } = useAlarmAttention();
  const canAskStillUp = useCanAskStillUp();
  const attention = alarm ? getShown(alarm) : 'reminder';
  const crowdingAlarm =
    alarm && (attention === 'fell-back' || attention === 'not-set')
      ? findCrowdingAlarm(alarm, getRingingCheckpoints(state.alarms, access))
      : null;
  const fallback = alarm?.isActive && attention === 'alarm' && notificationsOn !== null
    ? getNextFallback(alarm.notificationRegistrations, notificationsOn, now)
    : null;
  const remindersOff = Boolean(alarm?.isActive && notificationsOn === false);
  const noun = fallback || attention === 'not-set' || (remindersOff && attention !== 'alarm')
    ? 'alert'
    : attention === 'alarm' ? 'alarm' : 'reminder';
  const phase = useMemo(() => getPhaseCopy(alarm), [alarm]);
  const proofCodeType = alarm ? getProofCodeType(alarm) : 'qr';
  const proofCodeLabel = proofCodeType === 'barcode' ? 'Barcode' : 'QR Code';
  const attemptCount = state.successes.length + state.failures.length;
  const clearRateValue = attemptCount === 0 ? 0 : Math.round((state.successes.length / attemptCount) * 100);
  const averageClearSeconds = useMemo(() => {
    const timedClears = state.successes.filter((entry) => !wasClearedEarly(entry));

    if (timedClears.length === 0) {
      return null;
    }

    const totalSeconds = timedClears.reduce((sum, entry) => sum + entry.timeToScanSeconds, 0);
    return Math.round(totalSeconds / timedClears.length);
  }, [state.successes]);
  const recentRuns = useMemo(
    () =>
      [
        ...state.successes.map((entry) => ({
          at: new Date(getSuccessOccurrenceTimestamp(entry)).getTime(),
          status: 'cleared' as const,
        })),
        ...state.failures.map((entry) => ({
          at: new Date(getFailureOccurrenceTimestamp(entry)).getTime(),
          status: 'missed' as const,
          isDoneLate: Boolean(entry.doneLateAt),
        })),
      ]
        .sort((left, right) => left.at - right.at)
        .slice(-14),
    [state.failures, state.successes]
  );
  const alarmPhase = alarm ? getAlarmPhase(alarm, now) : 'unscheduled';
  const canStartEarly = alarm ? canCheckInEarly(alarm, now) : false;
  const { dayOff } = state;
  const canTakeDayOff =
    alarm !== null && alarm.repeatSchedule !== 'once' && alarmPhase === 'scheduled' && dayOff === null;

  const changeDayOff = useCallback(
    async (change: () => Promise<void>) => {
      setIsChangingDayOff(true);

      try {
        await change();
        haptics.success();
        await loadDetails();
      } catch (error) {
        await alert({
          description: error instanceof Error ? error.message : 'The day off could not be saved right now.',
          icon: 'calendar-outline',
          title: 'Day off not changed',
          tone: 'warning',
        });
      } finally {
        setIsChangingDayOff(false);
      }
    },
    [alert, loadDetails]
  );

  const handleSkipNextRun = useCallback(async () => {
    if (!alarm?.scheduledFor) {
      return;
    }

    if (nextSkipDate) {
      await alert({
        description: `Each checkpoint can skip one run a week. You can skip again from ${formatRunDay(nextSkipDate)}, or pause until a date for a longer break.`,
        icon: 'calendar-outline',
        title: 'This week’s skip is used',
        tone: 'primary',
      });
      return;
    }

    const plan = planSkipNextRun(alarm);
    if (!plan) return;
    const shouldSkip = await confirm({
      confirmLabel: 'Skip this run',
      description: `No ${noun} on ${formatRunDay(new Date(alarm.scheduledFor))} at ${formatAlarmRuntimeTime(alarm)}, and it won’t count as missed. Next ${noun} ${formatRunDay(plan.resumesAt)} at ${formatAlarmRuntimeTime(alarm)}.`,
      icon: 'cafe-outline',
      title: 'Take the next run off?',
    });

    if (shouldSkip) {
      await changeDayOff(() => skipNextRun(alarm.id));
    }
  }, [alarm, alert, changeDayOff, confirm, nextSkipDate, noun]);

  const confirmPauseDate = useCallback(async (day: Date) => {
    if (!alarm) return;
    const plan = planPauseUntil(alarm, day);
    if (!plan) {
      await alert({ title: 'Choose a later date', description: 'Choose a day after the next run.' });
      return;
    }
    if (await confirm({
      title: `Pause ${noun}s?`,
      description: `Skip ${plan.skippedCount} ${plan.skippedCount === 1 ? 'run' : 'runs'}. Next ${noun} ${formatRunDay(plan.resumesAt)} at ${formatAlarmRuntimeTime(alarm)}.`,
      confirmLabel: 'Pause',
    })) await changeDayOff(() => pauseUntil(alarm.id, day));
  }, [alarm, alert, changeDayOff, confirm, noun]);

  const handlePauseUntil = useCallback(() => {
    if (!alarm) {
      return;
    }

    if (Platform.OS === 'android') {
      const firstDay = getFirstResumeDay(alarm);
      DateTimePickerAndroid.open({
        maximumDate: new Date(firstDay.getTime() + MAX_PAUSE_DAYS * 24 * 60 * 60 * 1000),
        minimumDate: firstDay,
        mode: 'date',
        onChange: (event, day) => {
          if (event.type === 'set' && day) {
            void confirmPauseDate(day);
          }
        },
        value: firstDay,
      });
      return;
    }

    setIsPauseSheetVisible(true);
  }, [alarm, confirmPauseDate]);

  const handlePause = useCallback(async () => {
    if (!alarm) {
      return;
    }

    const shouldPause = await confirm({
      confirmLabel: 'Pause checkpoint',
      description: `${alarm.label} will stay saved with its history, but future ${noun}s will stop.`,
      icon: 'pause-outline',
      title: 'Pause checkpoint?',
      tone: 'warning',
    });

    if (!shouldPause) {
      return;
    }

    await updateAlarm({
      ...alarm,
      isActive: false,
      notificationIds: undefined,
      notificationRegistrations: undefined,
      notificationStrategyKey: undefined,
      scheduledFor: undefined,
    });
    haptics.success();
    await loadDetails();
  }, [alarm, confirm, loadDetails, noun]);

  const handleDelete = useCallback(async () => {
    if (!alarm) {
      return;
    }

    const shouldDelete = await confirm({
      confirmLabel: 'Delete checkpoint',
      description: `Remove ${alarm.label} from your saved checkpoints? Past results will remain in your history.`,
      icon: 'trash-outline',
      title: 'Delete checkpoint?',
      tone: 'danger',
    });

    if (!shouldDelete) {
      return;
    }

    haptics.warning();
    await deleteAlarm(alarm.id);
    router.replace('/(tabs)/alarms');
  }, [alarm, confirm, router]);

  const handleEdit = useCallback(
    (recoveryFocus?: 'time' | 'code') => {
      if (!alarm) {
        return;
      }

      haptics.selection();
      router.push({
        pathname: '/create',
        params: {
          alarmId: alarm.id,
          mode: 'edit',
          recoveryFocus,
          returnTo: `/checkpoint/${alarm.id}`,
        },
      });
    },
    [alarm, router]
  );

  const handleReschedule = useCallback(async () => {
    if (!alarm) {
      return;
    }

    haptics.tap();

    try {
      const next = createNextAlarmDateForSchedule(alarm.hour, alarm.minute, getRepeatRule(alarm));
      if (!await confirm({
        title: 'Schedule another attempt?',
        description: `${alarm.label} will run on ${formatRunDay(next)} at ${formatAlarmRuntimeTime(alarm)}.`,
        confirmLabel: 'Reschedule',
      })) return;
      await rescheduleAlarm(alarm, { scheduledFor: next.toISOString() });
      haptics.success();
      await loadDetails();
    } catch (error) {
      await alert({
        description: error instanceof Error ? error.message : 'It could not be scheduled right now.',
        icon: 'cloud-offline-outline',
        title: 'Couldn’t reschedule',
        tone: 'warning',
      });
    }
  }, [alarm, alert, confirm, loadDetails]);

  if (isLoading && !alarm) {
    return (
      <AppScreen contentStyle={styles.screenContent}>
        <LoadingBlock
          description="Fetching schedule, setup, and history."
          layout="detail"
          title="Loading checkpoint"
        />
      </AppScreen>
    );
  }

  if (loadError) {
    return (
      <AppScreen contentStyle={styles.screenContent}>
        <FlowTopBar
          leftAccessibilityLabel="Go back"
          leftIcon="chevron-back"
          onLeftPress={goBack}
          title="Checkpoint"
        />
        <EmptyState
          actionLabel="Try again"
          description={loadError}
          fill
          icon="alert-circle-outline"
          onAction={() => void loadDetails()}
          title="Couldn’t load this checkpoint"
        />
      </AppScreen>
    );
  }

  if (!alarm) {
    return (
      <AppScreen contentStyle={styles.screenContent}>
        <FlowTopBar
          leftAccessibilityLabel="Go back"
          leftIcon="chevron-back"
          onLeftPress={goBack}
          title="Checkpoint"
        />
        <EmptyState
          actionLabel="Back to checkpoints"
          description="It’s no longer saved on this device."
          fill
          icon="time-outline"
          onAction={() => router.replace('/(tabs)/alarms')}
          title="This checkpoint is gone"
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
        onRightPress={() => handleEdit()}
        rightAccessibilityLabel="Edit checkpoint"
        rightHaptic="none"
        rightIcon="create-outline"
        subtitle={getUseCaseLabel(alarm.useCaseType) === alarm.label ? undefined : getUseCaseLabel(alarm.useCaseType)}
        title={alarm.label}
      />

      <View style={styles.hero}>
        <View style={styles.heroHeader}>
          <Text style={[styles.heroCategory, { color: colors.textSoft }]}>{getHeroCategory(alarmPhase, alarm.scheduledFor)}</Text>
          {dayOff || alarmPhase !== 'scheduled' ? (
            <StatusPill label={dayOff ? 'Day off' : phase.label} tone={dayOff ? 'default' : phase.tone} />
          ) : null}
        </View>
        <ClockText
          adjustsFontSizeToFit
          color={colors.text}
          maxFontSizeMultiplier={1.2}
          numberOfLines={1}
          size={112}
          weight="light">
          {formatAlarmRuntimeTime(alarm)}
        </ClockText>
        <Text style={[styles.heroSchedule, { color: colors.textSoft }]}>
          {formatScheduleLine(alarm)}. Finish within {formatGracePeriodLabel(alarm.gracePeriodSeconds)}.
        </Text>
        {recentRuns.length > 0 ? <RunStrip runs={recentRuns} /> : null}
        {dayOff ? (
          <View style={[styles.dayOffRow, { backgroundColor: colors.card }]}>
            <Text style={[styles.dayOffText, { color: colors.text }]}>{formatDayOffSummary(dayOff)}</Text>
            <AppButton
              disabled={isChangingDayOff}
              label="Undo"
              onPress={() => void changeDayOff(() => endDayOff(alarm.id))}
              size="compact"
              variant="secondary"
            />
          </View>
        ) : null}
        {canStartEarly || alarmPhase === 'ringing' || alarmPhase === 'missed' || alarmPhase === 'inactive' ? (
          <AppButton
            label={canStartEarly ? 'Check in early' : alarmPhase === 'ringing' ? 'Check in' : alarmPhase === 'missed' ? 'Reschedule' : 'Resume checkpoint'}
            onPress={
              canStartEarly || alarmPhase === 'ringing'
                ? () => router.push(`/ringing?alarmId=${alarm.id}`)
                : () => void handleReschedule()
            }
            style={styles.heroAction}
            variant={alarmPhase === 'ringing' ? 'signal' : 'primary'}
          />
        ) : null}
      </View>

      {alarm.isActive ? (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Take a break</Text>
          <View>
          {canTakeDayOff ? (
            <>
              <DetailActionRow
                accessibilityHint="Skips one run without breaking the streak"
                description={
                  nextSkipDate
                    ? `This week’s skip is used. Available again ${formatRunDay(nextSkipDate)}.`
                    : 'Take one run off without breaking your streak.'
                }
                disabled={isChangingDayOff}
                label="Skip next run"
                onPress={() => void handleSkipNextRun()}
              />
              <DetailActionRow
                accessibilityHint="Opens a calendar"
                description="It starts again by itself on the day you pick."
                disabled={isChangingDayOff}
                buttonRef={pauseButton}
                label="Pause until a date"
                onPress={handlePauseUntil}
              />
            </>
          ) : null}
          {alarm.isActive ? (
            <DetailActionRow
              accessibilityHint="Stops scheduled runs until resumed"
              description={`No ${noun}s until you resume it yourself.`}
              label="Pause checkpoint"
              onPress={handlePause}
            />
          ) : null}
          </View>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Setup</Text>
        <View>
          {canChoose ? (
            <AttentionRow
              attention={attention}
              canAsk={canAsk}
              crowding={
                crowdingAlarm ? { label: crowdingAlarm.label, time: formatAlarmRuntimeTime(crowdingAlarm) } : null
              }
              fallback={fallback}
              remindersOff={remindersOff}
              onAllow={() => void allowAlarms()}
              onAllowReminders={() => void allowReminders(refreshRings)}
              onChangeTime={() => handleEdit('time')}
            />
          ) : null}
          {canAskStillUp && attention === 'alarm' && alarm.stillUpMinutes ? (
            <SetupRow label="After you check in" value={getStillUpSetting(alarm.stillUpMinutes)} />
          ) : null}
          {alarm.completionMethod === 'scan' ? (
            <SetupRow
              label="Finish by"
              value={`${proofCodeLabel}${alarm.placeObject && alarm.placeObject !== alarm.label ? ` · ${alarm.placeObject}` : ''}`}
            />
          ) : (
            <UnscannedProofRow alarm={alarm} />
          )}
          {alarm.checklistItems?.length ? (
            <SetupRow
              label="Checklist"
              value={alarm.checklistItems.map((item) => item.label).join('\n')}
            />
          ) : null}
          <SetupRow
            label="Accountability"
            value={getCheckpointSocialDescription(alarm.socialSettings)}
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Results</Text>
        {attemptCount < 5 ? (
          <Text style={[styles.progressHelper, { color: colors.textSoft }]}>
            {attemptCount === 0 ? 'Nothing yet. They show up here after the first run.' :
              formatResultCounts(
                state.successes.length,
                state.failures.length,
                state.failures.filter((entry) => entry.doneLateAt).length
              )}
          </Text>
        ) : (
          <View style={[styles.rows, { borderBottomColor: colors.line }]}>
            <ReadingRow
              helper={`${state.successes.length} of ${attemptCount} cleared`}
              label="Reliability"
              value={`${clearRateValue}%`}
            />
            <ReadingRow helper={`Best ${state.longestStreak}`} label="Streak" value={`${state.currentStreak}`} />
            {averageClearSeconds !== null ? (
              <ReadingRow helper={`From ${noun} to check-in`} label="Average time" value={`${averageClearSeconds}s`} />
            ) : null}
          </View>
        )}
      </View>

      {alarm.notes ? (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Notes</Text>
          <Text style={[styles.notesText, { color: colors.textSoft }]}>{alarm.notes}</Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <DetailActionRow
          accessibilityHint="Asks you to confirm first"
          description="Your past results stay in Progress."
          destructive
          label="Delete checkpoint"
          onPress={handleDelete}
        />
      </View>
      {canTakeDayOff && Platform.OS === 'ios' ? (
        <DateTimeSheet
          returnFocusRef={pauseButton}
          confirmLabel="Pause"
          description={(day) => {
            const plan = planPauseUntil(alarm, day);
            return plan
              ? `Skip ${plan.skippedCount} ${plan.skippedCount === 1 ? 'run' : 'runs'}. Next ${noun} ${formatRunDay(plan.resumesAt)} at ${formatAlarmRuntimeTime(alarm)}.`
              : 'Choose a day after the next run.';
          }}
          maximumDate={new Date(getFirstResumeDay(alarm).getTime() + MAX_PAUSE_DAYS * 24 * 60 * 60 * 1000)}
          minimumDate={getFirstResumeDay(alarm)}
          mode="date"
          onClose={() => setIsPauseSheetVisible(false)}
          onConfirm={(day) => {
            setIsPauseSheetVisible(false);
            if (planPauseUntil(alarm, day)) void changeDayOff(() => pauseUntil(alarm.id, day));
          }}
          title="Start again on"
          value={getFirstResumeDay(alarm)}
          visible={isPauseSheetVisible}
        />
      ) : null}
    </AppScreen>
  );
}

/** Runs done late are some of the missed ones, so they come last and only when there are any. */
function formatResultCounts(cleared: number, missed: number, doneLate: number) {
  return `${cleared} cleared, ${missed} missed${doneLate > 0 ? `, ${doneLate} done late` : ''}`;
}

/** The last two weeks of runs, oldest first, in the marks they left on the dial. */
function RunStrip({ runs }: { runs: { at: number; status: 'cleared' | 'missed'; isDoneLate?: boolean }[] }) {
  const missed = runs.filter((run) => run.status === 'missed').length;
  const doneLate = runs.filter((run) => run.isDoneLate).length;

  return (
    <View
      accessible
      accessibilityLabel={`Last ${runs.length} runs. ${formatResultCounts(runs.length - missed, missed, doneLate)}.`}
      style={styles.runStrip}>
      {runs.map((run) => (
        <Plot key={`${run.at}-${run.status}`} size={18} status={run.status} />
      ))}
    </View>
  );
}

function SetupRow({ label, value }: { label: string; value: string }) {
  const colors = getAppColors(useColorScheme());

  return (
    <View accessible style={[styles.row, { borderTopColor: colors.line }]}>
      <Text style={[styles.rowDescription, { color: colors.textSoft }]}>{label}</Text>
      <Text style={[styles.rowLabel, { color: colors.text }]}>{value}</Text>
    </View>
  );
}

/** How a checkpoint without a code is finished, and what happens on a phone that can't do that. */
function UnscannedProofRow({ alarm }: { alarm: Alarm }) {
  const colors = getAppColors(useColorScheme());
  const { access, request } = useStepAccess();
  const proof = getProof(alarm);

  if (proof !== 'walk' && proof !== 'tag') {
    return <SetupRow label="Finish by" value="Confirming in the app" />;
  }

  const place = getEnteredPlace(alarm);
  const value = proof === 'walk' ? `Walking ${STEPS_TO_WALK} steps` : `Tapping your tag${place ? ` · ${place}` : ''}`;
  const canAsk = proof === 'walk' && access === 'undetermined';
  const note =
    proof === 'tag'
      ? isTagReaderAvailable()
        ? null
        : TAG_FALLBACK_NOTE
      : canAsk
        ? 'This phone hasn’t been allowed to count your steps yet.'
        : getWalkFallbackNote(access);

  if (!note) {
    return <SetupRow label="Finish by" value={value} />;
  }

  return (
    <View style={[styles.row, { borderTopColor: colors.line }]}>
      <View accessible>
        <Text style={[styles.rowDescription, { color: colors.textSoft }]}>Finish by</Text>
        <Text style={[styles.rowLabel, { color: colors.text }]}>{value}</Text>
        <Text style={[styles.rowDescription, { color: colors.warning }]}>{note}</Text>
      </View>
      {canAsk || (proof === 'walk' && access === 'denied') ? (
        <AppButton
          haptic={false}
          label={canAsk ? 'Allow step counting' : 'Open Settings'}
          onPress={() => void (canAsk ? request() : Linking.openSettings().catch(() => null))}
          size="compact"
          style={styles.rowButton}
          variant="secondary"
        />
      ) : null}
    </View>
  );
}

function AttentionRow({
  attention,
  canAsk,
  crowding,
  fallback,
  remindersOff,
  onAllow,
  onAllowReminders,
  onChangeTime,
}: {
  attention: ShownAttention;
  fallback: ReturnType<typeof getNextFallback>;
  remindersOff: boolean;
  onAllowReminders: () => void;
  onChangeTime: () => void;
  /** iOS hasn't asked about alarms yet, so there is no need for Settings. */
  canAsk: boolean;
  /** The alarm that keeps this one from ringing. */
  crowding: { label: string; time: string } | null;
  onAllow: () => void;
}) {
  const colors = getAppColors(useColorScheme());

  const value = attention === 'alarm' ? 'An alarm, even on silent' : 'A reminder';
  if (!fallback && (attention === 'alarm' || (attention === 'reminder' && !remindersOff))) {
    return <SetupRow label="Gets your attention with" value={value} />;
  }

  const noAlert = fallback ? !fallback.hasReminder : remindersOff || attention === 'not-set';
  const description = () => {
    if (fallback) {
      const when = formatScheduledFor(fallback.date);
      return fallback.hasReminder ? `Reminder only on ${when}.` : `No alarm or reminder is set for ${when}.`;
    }
    if (attention === 'needs-access') {
      return remindersOff
        ? 'Alarms and notifications are both off.'
        : `You chose an alarm, but alarms aren’t allowed on this phone${canAsk ? ' yet' : ''}.`;
    }
    if (attention === 'reminder') return 'Notifications are off.';
    if (attention === 'fell-back' || attention === 'not-set') {
      return describeFallback(remindersOff ? 'not-set' : attention, crowding);
    }
  };
  const allowAlarm = attention === 'needs-access';
  const label = allowAlarm
    ? canAsk ? 'Allow alarms' : 'Open Settings'
    : remindersOff ? 'Allow notifications' : 'Change time';

  return (
    <View style={[styles.row, { borderTopColor: colors.line }]}>
      <View accessible>
        <Text style={[styles.rowDescription, { color: colors.textSoft }]}>Gets your attention with</Text>
        <Text style={[styles.rowLabel, { color: colors.text }]}>
          {fallback ? value : noAlert ? 'No alert set' : 'A reminder for now'}
        </Text>
        <Text style={[styles.rowDescription, { color: noAlert ? colors.danger : colors.warning }]}>
          {description()}
        </Text>
      </View>
      <AppButton
        haptic={false}
        label={label}
        onPress={allowAlarm ? onAllow : remindersOff ? onAllowReminders : onChangeTime}
        size="compact"
        style={styles.rowButton}
        variant="secondary"
      />
    </View>
  );
}

function DetailActionRow({
  buttonRef,
  accessibilityHint,
  description,
  destructive,
  disabled,
  label,
  onPress,
}: {
  buttonRef?: React.RefObject<ViewInstance | null>;
  accessibilityHint?: string;
  description: string;
  destructive?: boolean;
  disabled?: boolean;
  label: string;
  onPress: () => void;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <Pressable
      ref={buttonRef}
      accessibilityHint={accessibilityHint}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.row,
        { borderTopColor: colors.line },
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.rowLabel, { color: destructive ? colors.danger : colors.text }]}>{label}</Text>
      <Text style={[styles.rowDescription, { color: colors.textSoft }]}>{description}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.xxl,
    paddingBottom: Spacing.xxl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  hero: {
    gap: Spacing.xs,
  },
  heroHeader: {
    alignItems: 'center',
    columnGap: Spacing.sm,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: Spacing.xs,
  },
  heroCategory: {
    ...TabularType,
    flexShrink: 1,
    fontSize: 16,
    fontWeight: '500',
    lineHeight: 22,
  },
  heroSchedule: {
    ...TabularType,
    fontSize: 17,
    lineHeight: 24,
  },
  heroAction: {
    marginTop: Spacing.lg,
  },
  runStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: Spacing.lg,
  },
  dayOffRow: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    flexDirection: 'row',
    gap: Spacing.md,
    marginTop: Spacing.lg,
    padding: Spacing.lg,
  },
  dayOffText: {
    ...TabularType,
    flex: 1,
    fontSize: 16,
    fontWeight: '500',
    lineHeight: 22,
  },
  section: {
    gap: Spacing.md,
  },
  sectionTitle: {
    ...TextPresets.title,
    fontSize: 20,
    lineHeight: 26,
  },
  rows: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  row: {
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 1,
    justifyContent: 'center',
    minHeight: 68,
    paddingVertical: Spacing.md,
  },
  rowLabel: {
    ...TextPresets.label,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  rowButton: {
    alignSelf: 'flex-start',
    marginTop: Spacing.md,
  },
  rowDescription: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  disabled: {
    opacity: 0.5,
  },
  progressHelper: {
    ...TabularType,
    fontSize: 16,
    lineHeight: 22,
  },
  notesText: {
    ...TextPresets.body,
    fontSize: 16,
    lineHeight: 23,
  },
  pressed: {
    opacity: 0.6,
  },
});
