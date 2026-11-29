import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';

import { AlarmCard } from '@/components/alarm-card';
import { AppCard } from '@/components/ui/app-card';
import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import { FlowTopBar } from '@/components/ui/flow-primitives';
import { GlassMaterial } from '@/components/ui/glass-surface';
import { LoadingBlock } from '@/components/ui/loading-block';
import { settleTiming } from '@/constants/motion';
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
import { useSavedCheckpoint } from '@/hooks/use-saved-checkpoint';
import { trackAnalyticsEvent } from '@/lib/analytics';
import {
  ALARM_RUNTIME_CACHE_MAX_AGE_MS,
  deleteAlarm,
  formatAlarmRuntimeTime,
  getAlarmPhase,
  hydrateAlarmRuntimeForCurrentUser,
  rescheduleAlarm,
} from '@/lib/alarms';
import { getPrimaryAlarm } from '@/lib/dashboard';
import { haptics } from '@/lib/haptics';
import { getProgressSummary, ProgressSummary } from '@/lib/progress';
import { SOCIAL_CIRCLES_CACHE_MAX_AGE_MS, listMySocialCircles } from '@/lib/social/circles';
import { isCheckpointShared } from '@/lib/social/settings';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm } from '@/types/alarm';

type CheckpointFilter = 'all' | 'active' | 'shared' | 'attention';

type AlarmScreenState = {
  alarms: Alarm[];
  circleNamesById: Record<string, string>;
  progressSummary: ProgressSummary | null;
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

function getEmptyFilterDescription(filter: CheckpointFilter) {
  switch (filter) {
    case 'active':
      return 'None of your saved checkpoints are actively scheduled right now.';
    case 'shared':
      return 'None of your checkpoints are shared with a circle yet.';
    case 'attention':
      return 'Nothing is ringing, missed, or waiting to be scheduled right now.';
    default:
      return 'Try switching back to all checkpoints.';
  }
}

export default function AlarmsScreen() {
  const router = useRouter();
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
    circleNamesById: {},
    progressSummary: null,
  });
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

  const loadData = useCallback(async () => {
    const requestId = loadAlarmsRequestRef.current + 1;
    loadAlarmsRequestRef.current = requestId;

    if (!hasLoadedAlarmsRef.current) {
      setIsLoading(true);
    }

    try {
      const store = await hydrateAlarmRuntimeForCurrentUser({ maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS });
      const hasSharedCheckpoints = store.alarms.some((alarm) => alarm.socialSettings?.circleId);
      const circles = hasSharedCheckpoints
        ? await listMySocialCircles({ maxAgeMs: SOCIAL_CIRCLES_CACHE_MAX_AGE_MS }).catch(() => [])
        : [];

      if (loadAlarmsRequestRef.current === requestId) {
        setLoadError('');
        setState({
          alarms: store.alarms,
          circleNamesById: Object.fromEntries(circles.map((circle) => [circle.id, circle.name])),
          progressSummary: getProgressSummary(store),
        });
      }
    } catch (error) {
      if (loadAlarmsRequestRef.current === requestId) {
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
        checkpointId: alarm.id,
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
    const scheduleWindow = alarm.repeatSchedule === 'once' ? 'next available time' : 'next repeat window';
    const shouldReschedule = await confirm({
      confirmLabel: 'Reschedule',
      description: `${alarm.label} will keep its current setup and be scheduled for its ${scheduleWindow}.`,
      icon: 'calendar-outline',
      title: 'Schedule another attempt?',
    });

    if (!shouldReschedule) {
      return;
    }

    try {
      await rescheduleAlarm(alarm);
      if (alarm.lastOutcome === 'missed') {
        await trackAnalyticsEvent('miss_recovery_action', {
          checkpointId: alarm.id,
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
        title: 'Unable to reschedule',
        tone: 'warning',
      });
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

  const showFilterRibbon = state.alarms.length >= FILTER_MIN_CHECKPOINTS;
  const effectiveFilter: CheckpointFilter = showFilterRibbon ? activeFilter : 'all';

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

  const filterOptions = useMemo(
    () => [
      { id: 'all' as const, label: 'All', count: filterCounts.all },
      { id: 'active' as const, label: 'Active', count: filterCounts.active },
      { id: 'shared' as const, label: 'Shared', count: filterCounts.shared },
      { id: 'attention' as const, label: 'Needs attention', count: filterCounts.attention },
    ],
    [filterCounts]
  );

  const filteredAlarms = useMemo(
    () => state.alarms.filter((alarm) => matchesCheckpointFilter(alarm, effectiveFilter)),
    [effectiveFilter, state.alarms]
  );

  const handleSelectFilter = useCallback((nextFilter: CheckpointFilter) => {
    haptics.selection();
    setOpenSwipeAlarmId(null);
    setActiveFilter(nextFilter);
  }, []);

  const handleShowAllFilter = useCallback(() => {
    haptics.selection();
    setOpenSwipeAlarmId(null);
    setActiveFilter('all');
  }, []);

  const primaryAlarm = useMemo(() => getPrimaryAlarm(state.alarms), [state.alarms]);
  const weeklyCompletionRate = state.progressSummary?.weeklyStats.attempts
    ? `${state.progressSummary.weeklyStats.completionRate}%`
    : '—';
  const weeklyCompletionHelper = state.progressSummary?.weeklyStats.attempts
    ? state.progressSummary.weeklyStats.averageTimeToClearSeconds === null
      ? `${state.progressSummary.weeklyStats.successes}/${state.progressSummary.weeklyStats.attempts} cleared`
      : `Avg clear ${state.progressSummary.weeklyStats.averageTimeToClearSeconds}s`
    : 'No attempts yet';

  const showTopCreateAction = !isLoading && !loadError && state.alarms.length > 0;
  const swipeDisabled = reduceMotion || isScreenReaderEnabled;
  const scrollProps = useMemo(
    () => ({
      onScrollBeginDrag: handleCloseOpenSwipe,
    }),
    [handleCloseOpenSwipe]
  );

  return (
    <AppScreen hasDock contentStyle={styles.screenContent} scrollProps={scrollProps}>
      <FlowTopBar
        onRightPress={showTopCreateAction ? handleCreateAlarmPress : undefined}
        rightAccessibilityLabel={showTopCreateAction ? 'Create checkpoint' : undefined}
        rightIcon={showTopCreateAction ? 'add' : undefined}
        rightTone="primary"
        subtitle={`${state.alarms.length} saved`}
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
          icon="alert-circle-outline"
          onAction={() => void loadData()}
          style={styles.emptyCard}
          title="Checkpoints could not be loaded"
          tone="danger"
        />
      ) : state.alarms.length === 0 ? (
        <EmptyState
          actionLabel="Create checkpoint"
          description="Set up a checkpoint once, then reuse it whenever that routine needs accountability."
          icon="albums-outline"
          onAction={handleCreateAlarmPress}
          style={styles.emptyCard}
          title="No saved checkpoints"
        />
      ) : (
        <>
          <AppCard tone="muted" style={styles.overviewCard}>
            <View style={styles.overviewItem}>
              <Text style={[styles.overviewLabel, { color: colors.textSoft }]}>THIS WEEK</Text>
              <Text style={[styles.overviewValue, { color: colors.primary }]}>{weeklyCompletionRate}</Text>
              <Text numberOfLines={1} style={[styles.overviewHelper, { color: colors.textSoft }]}>
                {weeklyCompletionHelper}
              </Text>
            </View>
            <View style={[styles.overviewDivider, { backgroundColor: colors.line }]} />
            <View style={styles.overviewItem}>
              <Text style={[styles.overviewLabel, { color: colors.textSoft }]}>NEXT UP</Text>
              <Text style={[styles.overviewValue, { color: colors.text }]}>
                {primaryAlarm ? formatAlarmRuntimeTime(primaryAlarm) : '—'}
              </Text>
              <Text numberOfLines={1} style={[styles.overviewHelper, { color: colors.textSoft }]}>
                {primaryAlarm ? primaryAlarm.label : 'Nothing scheduled'}
              </Text>
            </View>
          </AppCard>

          {showFilterRibbon ? (
            <ScrollView
              accessibilityRole="tablist"
              contentContainerStyle={styles.filterRibbonContent}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.filterRibbon}>
              {filterOptions.map((option) => {
                const isSelected = effectiveFilter === option.id;
                const highlightAttention = option.id === 'attention' && option.count > 0 && !isSelected;

                return (
                  <Pressable
                    accessibilityLabel={`${option.label}, ${option.count}`}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: isSelected }}
                    key={option.id}
                    onPress={() => handleSelectFilter(option.id)}
                    style={({ pressed }) => [
                      styles.filterPill,
                      isSelected && {
                        backgroundColor: colors.primary,
                        borderColor: colors.primaryStrong,
                      },
                      pressed && styles.filterPillPressed,
                    ]}>
                    {!isSelected ? (
                      <GlassMaterial
                        material="control"
                        radius={Radius.pill}
                        tone={highlightAttention ? 'warning' : 'default'}
                      />
                    ) : null}
                    <Text
                      style={[
                        styles.filterLabel,
                        {
                          color: isSelected
                            ? colors.primaryText
                            : highlightAttention
                              ? colors.warning
                              : colors.text,
                        },
                      ]}>
                      {option.label}
                    </Text>
                    <View
                      style={[
                        styles.filterCountBadge,
                        {
                          backgroundColor: isSelected
                            ? withAlpha(colors.primaryText, '24')
                            : highlightAttention
                              ? withAlpha(colors.warning, '22')
                              : colors.panelMuted,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.filterCountText,
                          {
                            color: isSelected
                              ? colors.primaryText
                              : highlightAttention
                                ? colors.warning
                                : colors.textSoft,
                          },
                        ]}>
                        {option.count}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          <View style={styles.listHeader}>
            <Text style={[styles.listTitle, { color: colors.text }]}>
              {effectiveFilter === 'all'
                ? 'Saved checkpoints'
                : filterOptions.find((item) => item.id === effectiveFilter)?.label ?? 'Saved checkpoints'}
            </Text>
            <Text style={[styles.listCount, { backgroundColor: colors.panelMuted, color: colors.textSoft }]}>
              {filteredAlarms.length}
            </Text>
          </View>

          {filteredAlarms.length === 0 ? (
            <Animated.View
              entering={reduceMotion ? undefined : listItemEnter}
              exiting={reduceMotion ? undefined : listItemExit}>
              <EmptyState
                actionLabel="Show all"
                description={getEmptyFilterDescription(effectiveFilter)}
                icon={effectiveFilter === 'attention' ? 'checkmark-done-circle-outline' : 'funnel-outline'}
                onAction={handleShowAllFilter}
                style={styles.emptyFilterCard}
                title="No checkpoints in this view"
                tone={effectiveFilter === 'attention' ? 'success' : 'muted'}
              />
            </Animated.View>
          ) : (
            <View style={styles.alarmList}>
              {filteredAlarms.map((alarm) => (
                <Animated.View
                  entering={reduceMotion ? undefined : listItemEnter}
                  exiting={reduceMotion ? undefined : listItemExit}
                  key={alarm.id}
                  layout={reduceMotion ? undefined : listItemLayout}>
                  <AlarmCard
                    alarm={alarm}
                    circleName={
                      alarm.socialSettings?.circleId
                        ? state.circleNamesById[alarm.socialSettings.circleId]
                        : undefined
                    }
                    isSwipeOpen={openSwipeAlarmId === alarm.id}
                    justSaved={savedCheckpoint?.id === alarm.id}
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
          )}
        </>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.lg,
    paddingBottom: Spacing.lg,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xs,
  },
  loadingBlock: {
    minHeight: 180,
  },
  emptyCard: {
    minHeight: 192,
  },
  emptyFilterCard: {
    minHeight: 168,
  },
  overviewCard: {
    alignItems: 'stretch',
    borderRadius: Radius.md,
    flexDirection: 'row',
    gap: Spacing.lg,
    padding: Spacing.lg,
  },
  overviewItem: {
    flex: 1,
    gap: 3,
    minWidth: 0,
  },
  overviewDivider: {
    width: 1,
  },
  overviewLabel: {
    ...TextPresets.eyebrow,
    fontSize: 10,
    lineHeight: 14,
  },
  overviewValue: {
    ...ClockType,
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.5,
    lineHeight: 29,
  },
  overviewHelper: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  filterRibbon: {
    marginHorizontal: -Spacing.lg,
  },
  filterRibbonContent: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 2,
  },
  filterPill: {
    alignItems: 'center',
    borderColor: 'transparent',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    minHeight: 38,
    paddingLeft: 14,
    paddingRight: 9,
    paddingVertical: 6,
  },
  filterPillPressed: {
    opacity: 0.84,
    transform: [{ scale: 0.97 }],
  },
  filterLabel: {
    ...TextPresets.label,
    fontSize: 13,
    lineHeight: 17,
  },
  filterCountBadge: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    justifyContent: 'center',
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  filterCountText: {
    ...ClockType,
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 14,
    textAlign: 'center',
  },
  listHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xs,
  },
  listTitle: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
  },
  listCount: {
    ...ClockType,
    borderRadius: Radius.pill,
    fontFamily: Fonts.rounded,
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 22,
    minWidth: 22,
    overflow: 'hidden',
    paddingHorizontal: 7,
    textAlign: 'center',
  },
  alarmList: {
    gap: Spacing.md,
  },
});
