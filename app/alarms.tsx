import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';

import { AlarmCard } from '@/components/alarm-card';
import { readReachWarning, ReachWarningRow } from '@/components/reach-warning';
import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import { FlowTopBar } from '@/components/ui/flow-primitives';
import { LoadingBlock } from '@/components/ui/loading-block';
import { settleTiming } from '@/constants/motion';
import { Gutter, Spacing, TabularType, getAppColors } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useGoBack } from '@/hooks/use-go-back';
import { useReturnToApp } from '@/hooks/use-return-to-app';
import { useSavedCheckpoint } from '@/hooks/use-saved-checkpoint';
import { trackAnalyticsEvent } from '@/lib/analytics';
import {
  ALARM_RUNTIME_CACHE_MAX_AGE_MS,
  createNextAlarmDateForSchedule,
  deleteAlarm,
  formatScheduledFor,
  getAlarmPhase,
  hydrateAlarmRuntimeForCurrentUser,
  readLocalAlarmStore,
  rescheduleAlarm,
} from '@/lib/alarms';
import { endDayOff, skipNextRun } from '@/lib/day-off';
import { getDayOff, planSkipNextRun } from '@/lib/day-off-plan';
import { getRepeatRule } from '@/lib/alarm-schedule';
import { getPrimaryAlarm } from '@/lib/dashboard';
import { haptics } from '@/lib/haptics';
import { getNotificationPermissionState, isNotificationPermissionEnabled } from '@/lib/notifications';
import { SOCIAL_CIRCLES_CACHE_MAX_AGE_MS, listMySocialCircles } from '@/lib/social/circles';
import { isCheckpointShared } from '@/lib/social/settings';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm, AlarmStore } from '@/types/alarm';

type CheckpointFilter = 'all' | 'active' | 'shared' | 'attention';

type AlarmScreenState = {
  alarms: Alarm[];
  daysOff: Set<string>;
  circleNamesById: Record<string, string>;
  notificationsEnabled: boolean;
};

const FILTER_MIN_CHECKPOINTS = 3;

const listItemLayout = LinearTransition.duration(220).easing(settleTiming.easing);
const listItemEnter = FadeIn.duration(settleTiming.duration).easing(settleTiming.easing);
const listItemExit = FadeOut.duration(140);

function matchesCheckpointFilter(alarm: Alarm, filter: CheckpointFilter) {
  if (filter === 'all') {
    return true;
  }

  const phase = getAlarmPhase(alarm);

  if (filter === 'active') {
    return phase === 'scheduled' || phase === 'ringing';
  }

  if (filter === 'shared') {
    return isCheckpointShared(alarm.socialSettings);
  }

  return phase === 'ringing' || phase === 'missed' || phase === 'unscheduled';
}

function getDaysOff(store: AlarmStore) {
  return new Set(store.alarms.filter((alarm) => getDayOff(alarm, store)).map((alarm) => alarm.id));
}

/** "today at 13:35", "tomorrow at 06:30", then the date. */
function formatNextRun(scheduledFor: string) {
  const due = new Date(scheduledFor);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const day =
    due.toDateString() === new Date().toDateString()
      ? 'today'
      : due.toDateString() === tomorrow.toDateString()
        ? 'tomorrow'
        : null;

  return day
    ? `${day} at ${due.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : formatScheduledFor(scheduledFor);
}

export default function AlarmsScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const { alert, confirm } = useAppDialog();
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const hasLoadedAlarmsRef = useRef(false);
  const loadAlarmsRequestRef = useRef(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [activeFilter, setActiveFilter] = useState<CheckpointFilter>('all');
  const [openSwipeAlarmId, setOpenSwipeAlarmId] = useState<string | null>(null);
  const [isScreenReaderEnabled, setIsScreenReaderEnabled] = useState(false);
  const [state, setState] = useState<AlarmScreenState>({
    alarms: [],
    daysOff: new Set(),
    circleNamesById: {},
    notificationsEnabled: true,
  });
  const { getShown } = useAlarmAttention();
  const savedCheckpoint = useSavedCheckpoint(state.alarms);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isScreenReaderEnabled()
      .then((enabled) => {
        if (mounted) {
          setIsScreenReaderEnabled(enabled);
        }
      })
      .catch(() => null);

    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', (enabled) => {
      setIsScreenReaderEnabled(enabled);
    });

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  const loadData = useCallback(async ({ isReturn = false } = {}) => {
    const requestId = loadAlarmsRequestRef.current + 1;
    loadAlarmsRequestRef.current = requestId;

    if (!hasLoadedAlarmsRef.current) {
      setIsLoading(true);
    }

    try {
      if (isReturn) {
        // A Done on the Lock Screen is usually saved by now, so it can show before the account is read.
        const savedStore = await readLocalAlarmStore();

        if (loadAlarmsRequestRef.current === requestId) {
          setState((current) => ({ ...current, alarms: savedStore.alarms, daysOff: getDaysOff(savedStore) }));
        }
      }

      const store = await hydrateAlarmRuntimeForCurrentUser(
        isReturn ? {} : { maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS }
      );
      const hasSharedCheckpoints = store.alarms.some((alarm) => alarm.socialSettings?.circleId);
      const circles = hasSharedCheckpoints
        ? await listMySocialCircles({ maxAgeMs: SOCIAL_CIRCLES_CACHE_MAX_AGE_MS }).catch(() => [])
        : [];
      const notificationsEnabled = isNotificationPermissionEnabled(await getNotificationPermissionState());

      if (loadAlarmsRequestRef.current === requestId) {
        setLoadError('');
        setState({
          alarms: store.alarms,
          daysOff: getDaysOff(store),
          circleNamesById: Object.fromEntries(circles.map((circle) => [circle.id, circle.name])),
          notificationsEnabled,
        });
      }
    } catch (error) {
      // What is on screen is still right when only the refresh failed.
      if (loadAlarmsRequestRef.current === requestId && !(isReturn && hasLoadedAlarmsRef.current)) {
        setLoadError(error instanceof Error ? error.message : 'Checkpoints could not be loaded right now.');
      }
    } finally {
      if (loadAlarmsRequestRef.current === requestId) {
        hasLoadedAlarmsRef.current = true;
        setIsLoading(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadData();
      return () => {
        setOpenSwipeAlarmId(null);
      };
    }, [loadData])
  );

  useReturnToApp(useCallback(() => void loadData({ isReturn: true }), [loadData]));

  const handleCloseOpenSwipe = useCallback(() => {
    setOpenSwipeAlarmId(null);
  }, []);

  const handleSwipeOpenChange = useCallback((alarmId: string, isOpen: boolean) => {
    setOpenSwipeAlarmId((currentId) => {
      if (isOpen) {
        return alarmId;
      }
      return currentId === alarmId ? null : currentId;
    });
  }, []);

  const handleCreateAlarmPress = useCallback(() => {
    setOpenSwipeAlarmId(null);
    router.push({ pathname: '/create', params: { returnTo: '/alarms' } });
  }, [router]);

  const handleDeleteAlarm = useCallback(async (alarm: Alarm) => {
    setOpenSwipeAlarmId(null);
    const shouldDelete = await confirm({
      confirmLabel: 'Delete checkpoint',
      description: `Remove ${alarm.label} from your saved checkpoints? Past results will stay in your history.`,
      icon: 'trash-outline',
      title: 'Delete checkpoint?',
      tone: 'danger',
    });

    if (!shouldDelete) {
      return;
    }

    await deleteAlarm(alarm.id);
    await loadData();
  }, [confirm, loadData]);

  const handleEditAlarm = useCallback((alarm: Alarm) => {
    setOpenSwipeAlarmId(null);
    if (alarm.lastOutcome === 'missed') {
      void trackAnalyticsEvent('miss_recovery_action', {
        useCaseType: alarm.useCaseType,
        repeatSchedule: alarm.repeatSchedule,
        gracePeriodSeconds: alarm.gracePeriodSeconds,
        action: 'edit',
      });
    }

    router.push({
      pathname: '/create',
      params: {
        alarmId: alarm.id,
        mode: 'edit',
        returnTo: '/alarms',
      },
    });
  }, [router]);

  const handleReuseAlarm = useCallback((alarm: Alarm) => {
    setOpenSwipeAlarmId(null);
    router.push({
      pathname: '/create',
      params: {
        alarmId: alarm.id,
        mode: 'reuse',
        returnTo: '/alarms',
      },
    });
  }, [router]);

  const handleRescheduleAlarm = useCallback(async (alarm: Alarm) => {
    setOpenSwipeAlarmId(null);
    const next = createNextAlarmDateForSchedule(alarm.hour, alarm.minute, getRepeatRule(alarm));
    const scheduleWindow = next.toLocaleString([], {
      weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
    });
    const shouldReschedule = await confirm({
      confirmLabel: 'Reschedule',
      description: `${alarm.label} will keep its current setup and be scheduled for ${scheduleWindow}.`,
      icon: 'calendar-outline',
      title: 'Schedule another attempt?',
    });

    if (!shouldReschedule) {
      return;
    }

    try {
      await rescheduleAlarm(alarm, { scheduledFor: next.toISOString() });
      if (alarm.lastOutcome === 'missed') {
        await trackAnalyticsEvent('miss_recovery_action', {
          useCaseType: alarm.useCaseType,
          repeatSchedule: alarm.repeatSchedule,
          gracePeriodSeconds: alarm.gracePeriodSeconds,
          action: 'reschedule',
        });
      }
      await loadData();
    } catch (error) {
      await alert({
        description: error instanceof Error ? error.message : 'The reminder could not be scheduled right now.',
        icon: 'cloud-offline-outline',
        title: 'Couldn’t reschedule',
        tone: 'warning',
      });
    }
  }, [alert, confirm, loadData]);

  const handleNextRun = useCallback(async (alarm: Alarm, enabled: boolean) => {
    const plan = planSkipNextRun(alarm);
    if (!enabled && !plan) return;
    const approved = await confirm({
      title: enabled ? 'End this break?' : 'Skip the next run?',
      description: enabled
        ? `${alarm.label} will return to its regular schedule.`
        : `${alarm.label} will resume ${plan?.resumesAt.toLocaleString()}. This uses your weekly skip for this checkpoint.`,
      confirmLabel: enabled ? 'Resume' : 'Skip next run',
      icon: enabled ? 'play-outline' : 'pause-outline',
    });
    if (!approved) return;
    try {
      await (enabled ? endDayOff(alarm.id) : skipNextRun(alarm.id));
      await loadData();
    } catch (error) {
      await alert({ title: 'Could not change the next run', description: error instanceof Error ? error.message : 'Try again.' });
    }
  }, [alert, confirm, loadData]);

  const handleOpenAlarm = useCallback((alarm: Alarm) => {
    setOpenSwipeAlarmId(null);
    router.push(`/ringing?alarmId=${alarm.id}`);
  }, [router]);

  const handleOpenDetails = useCallback((alarm: Alarm) => {
    setOpenSwipeAlarmId(null);
    router.push(`/checkpoint/${alarm.id}`);
  }, [router]);


  const filterCounts = useMemo(() => {
    let active = 0;
    let shared = 0;
    let attention = 0;

    for (const alarm of state.alarms) {
      const phase = getAlarmPhase(alarm);
      if (phase === 'scheduled' || phase === 'ringing') {
        active += 1;
      }
      if (isCheckpointShared(alarm.socialSettings)) {
        shared += 1;
      }
      if (phase === 'ringing' || phase === 'missed' || phase === 'unscheduled') {
        attention += 1;
      }
    }

    return {
      all: state.alarms.length,
      active,
      shared,
      attention,
    };
  }, [state.alarms]);

  // A filter is offered only when it narrows the list: one that matches nothing, or everything, is noise.
  const filterOptions = useMemo(
    () =>
      [
        { id: 'all' as const, label: 'All', count: filterCounts.all },
        { id: 'active' as const, label: 'Active', count: filterCounts.active },
        { id: 'shared' as const, label: 'Shared', count: filterCounts.shared },
        { id: 'attention' as const, label: 'Needs attention', count: filterCounts.attention },
      ].filter((option) => option.id === 'all' || (option.count > 0 && option.count < filterCounts.all)),
    [filterCounts]
  );
  const showFilterRibbon = state.alarms.length >= FILTER_MIN_CHECKPOINTS && filterOptions.length > 1;
  const effectiveFilter: CheckpointFilter =
    showFilterRibbon && filterOptions.some((option) => option.id === activeFilter) ? activeFilter : 'all';

  const filteredAlarms = useMemo(
    () =>
      state.alarms
        .filter((alarm) => matchesCheckpointFilter(alarm, effectiveFilter))
        // Anything open right now leads. The rest reads in the order of the day.
        .sort(
          (a, b) =>
            Number(getAlarmPhase(b) === 'ringing') - Number(getAlarmPhase(a) === 'ringing') ||
            a.hour * 60 + a.minute - (b.hour * 60 + b.minute)
        ),
    [effectiveFilter, state.alarms]
  );

  const handleSelectFilter = useCallback((nextFilter: CheckpointFilter) => {
    haptics.selection();
    setOpenSwipeAlarmId(null);
    setActiveFilter(nextFilter);
  }, []);

  const nextAlarm = useMemo(
    () => getPrimaryAlarm(state.alarms.filter((alarm) => getAlarmPhase(alarm) === 'scheduled')),
    [state.alarms]
  );
  const subtitle = isLoading || loadError || state.alarms.length === 0
    ? undefined
    : nextAlarm?.scheduledFor
      ? `Next ${formatNextRun(nextAlarm.scheduledFor)}`
      : 'Nothing scheduled';

  const reachWarning = readReachWarning(state.alarms, state.notificationsEnabled, getShown);
  const showTopCreateAction = !isLoading && !loadError && state.alarms.length > 0;
  const swipeDisabled = reduceMotion || isScreenReaderEnabled;
  const scrollProps = useMemo(
    () => ({
      onScrollBeginDrag: handleCloseOpenSwipe,
    }),
    [handleCloseOpenSwipe]
  );

  return (
    <AppScreen contentStyle={styles.screenContent} scrollProps={scrollProps}>
      <FlowTopBar
        leftAccessibilityLabel="Go back"
        leftIcon="chevron-back"
        onLeftPress={goBack}
        onRightPress={showTopCreateAction ? handleCreateAlarmPress : undefined}
        rightAccessibilityLabel={showTopCreateAction ? 'Create checkpoint' : undefined}
        rightIcon={showTopCreateAction ? 'add' : undefined}
        rightTone="primary"
        subtitle={subtitle}
        statusMessage={savedCheckpoint ? `Saved · ${savedCheckpoint.label}` : undefined}
        title="Checkpoints"
      />

      {isLoading ? (
        <LoadingBlock
          description="Loading your saved checkpoints."
          layout="list"
          style={styles.loadingBlock}
          title="Loading checkpoints"
        />
      ) : loadError ? (
        <EmptyState
          actionLabel="Try again"
          description={loadError}
          fill
          icon="alert-circle-outline"
          onAction={() => void loadData()}
          title="Couldn’t load your checkpoints"
        />
      ) : state.alarms.length === 0 ? (
        <EmptyState
          actionLabel="Create checkpoint"
          description="Add something you want to do at a set time. You get a reminder, then a few minutes to check in."
          fill
          icon="time-outline"
          onAction={handleCreateAlarmPress}
          title="No checkpoints yet"
        />
      ) : (
        <>
          {/* Today is the one that says notifications are off. */}
          {reachWarning && reachWarning.kind !== 'reminders-off' ? (
            <ReachWarningRow onAllowed={() => void loadData({ isReturn: true })} warning={reachWarning} />
          ) : null}

          {showFilterRibbon ? (
            <ScrollView
              accessibilityRole="tablist"
              contentContainerStyle={styles.filterRibbonContent}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.filterRibbon}>
              {filterOptions.map((option) => {
                const isSelected = effectiveFilter === option.id;
                return (
                  <Pressable
                    accessibilityLabel={`${option.label}, ${option.count}`}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: isSelected }}
                    key={option.id}
                    onPress={() => handleSelectFilter(option.id)}
                    style={({ pressed }) => [styles.filter, pressed && styles.filterPressed]}>
                    <Text
                      maxFontSizeMultiplier={1.6}
                      style={[
                        styles.filterLabel,
                        { color: isSelected ? colors.text : colors.textSoft, fontWeight: isSelected ? '600' : '500' },
                      ]}>
                      {option.label}
                      {option.count > 0 ? (
                        <Text
                          style={{
                            color: option.id === 'attention' ? colors.warning : colors.muted,
                            fontWeight: '500',
                          }}>
                          {`  ${option.count}`}
                        </Text>
                      ) : null}
                    </Text>
                    <View
                      style={[styles.filterIndex, { backgroundColor: isSelected ? colors.accent : 'transparent' }]}
                    />
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

            <View style={showFilterRibbon ? styles.alarmListUnderFilters : undefined}>
              {filteredAlarms.map((alarm) => (
                <Animated.View
                  entering={reduceMotion ? undefined : listItemEnter}
                  exiting={reduceMotion ? undefined : listItemExit}
                  key={alarm.id}
                  layout={reduceMotion ? undefined : listItemLayout}>
                  <AlarmCard
                    alarm={alarm}
                    attention={getShown(alarm)}
                    notificationsEnabled={state.notificationsEnabled}
                    circleName={
                      alarm.socialSettings?.circleId
                        ? state.circleNamesById[alarm.socialSettings.circleId]
                        : undefined
                    }
                    isSwipeOpen={openSwipeAlarmId === alarm.id}
                    justSaved={savedCheckpoint?.id === alarm.id}
                    onNextRun={handleNextRun}
                    isOnBreak={state.daysOff.has(alarm.id)}
                    onDelete={handleDeleteAlarm}
                    onDetails={handleOpenDetails}
                    onEdit={handleEditAlarm}
                    onOpen={handleOpenAlarm}
                    onReschedule={handleRescheduleAlarm}
                    onReuse={handleReuseAlarm}
                    onSwipeOpenChange={handleSwipeOpenChange}
                    swipeDisabled={swipeDisabled}
                  />
                </Animated.View>
              ))}
            </View>
        </>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.lg,
    paddingBottom: Spacing.xxl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  loadingBlock: {
    minHeight: 180,
  },
  filterRibbon: {
    flexGrow: 0,
    marginHorizontal: -Gutter,
  },
  filterRibbonContent: {
    gap: Spacing.xl,
    paddingHorizontal: Gutter,
  },
  filter: {
    justifyContent: 'center',
    minHeight: 44,
  },
  filterPressed: {
    opacity: 0.6,
  },
  filterLabel: {
    ...TabularType,
    fontSize: 16,
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  filterIndex: {
    borderRadius: 1,
    bottom: 2,
    height: 3,
    left: 0,
    position: 'absolute',
    width: 14,
  },
  alarmListUnderFilters: {
    marginTop: -Spacing.lg,
  },
});
