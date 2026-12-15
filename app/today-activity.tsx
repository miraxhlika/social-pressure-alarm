import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import {
  FlowIconBadge,
  FlowListRow,
  FlowPanel,
  FlowSectionLabel,
  FlowTopBar,
} from '@/components/ui/flow-primitives';
import { GlassSurface } from '@/components/ui/glass-surface';
import { LoadingBlock } from '@/components/ui/loading-block';
import { homeRevealTiming } from '@/constants/motion';
import { ClockType, Fonts, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  getFailureOccurrenceTimestamp,
  getSuccessOccurrenceTimestamp,
  wasClearedEarly,
} from '@/lib/alarm-history';
import { ALARM_RUNTIME_CACHE_MAX_AGE_MS, hydrateAlarmRuntimeForCurrentUser, readAlarmStore } from '@/lib/alarms';
import { getCompletionMethodLabel } from '@/lib/checkpoint-completion';
import { haptics } from '@/lib/haptics';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { AlarmStore } from '@/types/alarm';
import { useGoBack } from '@/hooks/use-go-back';

type TodayActivityEvent = {
  id: string;
  alarmId: string;
  description: string;
  occurredAt: string;
  statusLabel: string;
  statusTone: 'success' | 'danger' | 'warning';
  title: string;
  type: 'cleared' | 'missed';
};

function isSameLocalDay(timestamp: string, day = new Date()) {
  const date = new Date(timestamp);

  return (
    date.getFullYear() === day.getFullYear() &&
    date.getMonth() === day.getMonth() &&
    date.getDate() === day.getDate()
  );
}

function formatEventTime(timestamp: string) {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getTodayActivityEvents(store: AlarmStore): TodayActivityEvent[] {
  const clears = store.successHistory
    .filter((entry) => isSameLocalDay(getSuccessOccurrenceTimestamp(entry)))
    .map<TodayActivityEvent>((entry) => ({
      alarmId: entry.alarmId,
      description: wasClearedEarly(entry)
        ? `${getCompletionMethodLabel(entry.completionMethod)}, ahead of time`
        : `${getCompletionMethodLabel(entry.completionMethod)} in ${entry.timeToScanSeconds}s`,
      id: `clear-${entry.alarmId}-${entry.confirmedAt}`,
      occurredAt: getSuccessOccurrenceTimestamp(entry),
      statusLabel: 'Cleared',
      statusTone: 'success',
      title: entry.label,
      type: 'cleared',
    }));
  const misses = store.failureHistory
    .filter((entry) => isSameLocalDay(getFailureOccurrenceTimestamp(entry)))
    .map<TodayActivityEvent>((entry) => ({
      alarmId: entry.alarmId,
      description: entry.gracedAt ? 'Missed, then a Grace Pass was used' : 'No check-in received in time',
      id: `miss-${entry.alarmId}-${entry.failedAt}`,
      occurredAt: getFailureOccurrenceTimestamp(entry),
      statusLabel: entry.gracedAt ? 'Forgiven' : 'Missed',
      statusTone: entry.gracedAt ? 'warning' : 'danger',
      title: entry.label,
      type: 'missed',
    }));

  return [...clears, ...misses].sort(
    (left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime()
  );
}

export default function TodayActivityScreen() {
  const router = useRouter();
  const goBack = useGoBack();
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const hasLoadedActivityRef = useRef(false);
  const loadActivityRequestRef = useRef(0);
  const [isLoading, setIsLoading] = useState(true);
  const [store, setStore] = useState<AlarmStore | null>(null);
  const listEntrance = useSharedValue(reduceMotion ? 1 : 0);

  const loadActivity = useCallback(async () => {
    const requestId = loadActivityRequestRef.current + 1;
    loadActivityRequestRef.current = requestId;

    if (!hasLoadedActivityRef.current) {
      setIsLoading(true);
    }

    try {
      const nextStore = await hydrateAlarmRuntimeForCurrentUser({
        maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS,
      }).catch(() => readAlarmStore());
      if (loadActivityRequestRef.current === requestId) {
        setStore(nextStore);
      }
    } finally {
      if (loadActivityRequestRef.current === requestId) {
        hasLoadedActivityRef.current = true;
        setIsLoading(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadActivity();
    }, [loadActivity])
  );

  const events = useMemo(() => (store ? getTodayActivityEvents(store) : []), [store]);
  const clears = events.filter((event) => event.type === 'cleared').length;
  const misses = events.filter((event) => event.type === 'missed' && event.statusLabel === 'Missed').length;
  const todayLabel = useMemo(
    () =>
      new Date().toLocaleDateString([], {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }),
    []
  );

  useEffect(() => {
    if (isLoading || events.length === 0) {
      return;
    }

    cancelAnimation(listEntrance);
    if (reduceMotion) {
      listEntrance.set(1);
      return;
    }

    listEntrance.set(0);
    listEntrance.set(withTiming(1, homeRevealTiming));

    return () => cancelAnimation(listEntrance);
  }, [events.length, isLoading, listEntrance, reduceMotion]);

  const listEntranceStyle = useAnimatedStyle(() => ({
    opacity: listEntrance.get(),
    transform: [{ translateY: (1 - listEntrance.get()) * 10 }],
  }));

  if (isLoading) {
    return (
      <AppScreen contentStyle={styles.screenContent}>
        <LoadingBlock
          description="Collecting today’s clears and misses."
          layout="list"
          title="Loading today"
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
        title="Today's Activity"
      />

      <GlassSurface tone="primary" style={styles.summaryStrip}>
        <FlowIconBadge icon="calendar-outline" size="small" tone="primary" />
        <View style={styles.summaryCopy}>
          <Text style={[styles.summaryStripTitle, { color: colors.text }]}>
            {clears} cleared · {misses} missed today
          </Text>
        </View>
        <Text style={[styles.summaryDate, { color: colors.textSoft }]}>{todayLabel}</Text>
      </GlassSurface>

      {events.length === 0 ? (
        <EmptyState
          actionLabel="Back to today"
          description="Clears and misses from today will appear here as checkpoints resolve."
          onAction={() => router.replace('/')}
          title="No outcomes yet today"
          tone="primary"
        />
      ) : (
        <Animated.View style={listEntranceStyle}>
          <FlowPanel style={styles.eventsPanel}>
            <FlowSectionLabel>TODAY&apos;S OUTCOMES</FlowSectionLabel>
            {events.map((event) => (
              <FlowListRow
                grouped
                description={event.description}
                eyebrow={formatEventTime(event.occurredAt)}
                key={event.id}
                leading={
                  <FlowIconBadge
                    icon={event.type === 'cleared' ? 'checkmark' : 'close'}
                    size="small"
                    tone={event.type === 'cleared' ? 'success' : 'danger'}
                  />
                }
                onPress={() => {
                  haptics.selection();
                  router.push(
                    event.type === 'missed' ? `/missed?alarmId=${event.alarmId}` : `/checkpoint/${event.alarmId}`
                  );
                }}
                statusLabel={event.statusLabel}
                statusTone={event.statusTone}
                style={styles.inlineFlowRow}
                title={event.title}
              />
            ))}
          </FlowPanel>
        </Animated.View>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: 10,
    paddingBottom: 36,
    paddingHorizontal: Spacing.lg,
    paddingTop: 2,
  },
  summaryStrip: {
    alignItems: 'center',
    borderRadius: Radius.md,
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: 11,
  },
  summaryCopy: {
    flex: 1,
    minWidth: 0,
  },
  summaryStripTitle: {
    ...TextPresets.label,
    ...ClockType,
    fontFamily: Fonts.rounded,
    fontSize: 13,
    fontWeight: '800',
    lineHeight: 18,
  },
  summaryDate: {
    ...TextPresets.body,
    ...ClockType,
    fontSize: 12,
    lineHeight: 16,
  },
  eventsPanel: {
    gap: 8,
  },
  inlineFlowRow: {
    backgroundColor: 'transparent',
    borderColor: 'transparent',
    borderRadius: 0,
    paddingHorizontal: 2,
  },
});
