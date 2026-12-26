import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { ClockText } from '@/components/ui/clock-text';
import { DayDial } from '@/components/ui/day-dial';
import { FlowTopBar } from '@/components/ui/flow-primitives';
import { LoadingBlock } from '@/components/ui/loading-block';
import { Plot } from '@/components/ui/plot';
import { homeRevealTiming } from '@/constants/motion';
import { Spacing, TabularType, TextPresets, getAppColors, Gutter } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  formatEmergencyStop,
  getFailureOccurrenceTimestamp,
  hasRetried,
  getSuccessOccurrenceTimestamp,
  wasClearedEarly,
} from '@/lib/alarm-history';
import { ALARM_RUNTIME_CACHE_MAX_AGE_MS, hydrateAlarmRuntimeForCurrentUser, readAlarmStore } from '@/lib/alarms';
import { getCompletionMethodLabel } from '@/lib/checkpoint-completion';
import { haptics } from '@/lib/haptics';
import { formatDoneLate } from '@/lib/late-log-plan';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { AlarmStore } from '@/types/alarm';
import { useGoBack } from '@/hooks/use-go-back';

type TodayActivityEvent = {
  id: string;
  alarmId: string;
  description: string;
  occurredAt: string;
  statusLabel: string;
  title: string;
  type: 'cleared' | 'missed';
  retried?: boolean;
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
        ? `${getCompletionMethodLabel(entry.completionMethod, entry.proofMethod)}, ahead of time`
        : `${getCompletionMethodLabel(entry.completionMethod, entry.proofMethod)} in ${entry.timeToScanSeconds} s`,
      id: `clear-${entry.alarmId}-${entry.confirmedAt}`,
      occurredAt: getSuccessOccurrenceTimestamp(entry),
      statusLabel: 'Cleared',
      title: entry.label,
      type: 'cleared',
    }));
  const misses = store.failureHistory
    .filter((entry) => isSameLocalDay(getFailureOccurrenceTimestamp(entry)))
    .map<TodayActivityEvent>((entry) => ({
      alarmId: entry.alarmId,
      description: entry.doneLateAt
        ? `${formatDoneLate(entry.doneLateAt)}${entry.gracedAt ? ' · Pass used' : ''}`
        : entry.gracedAt
          ? 'Missed, then a Grace Pass was used'
          : formatEmergencyStop(entry) ?? 'No check-in received in time',
      id: `miss-${entry.alarmId}-${entry.failedAt}`,
      occurredAt: getFailureOccurrenceTimestamp(entry),
      statusLabel: entry.gracedAt ? 'Forgiven' : 'Missed',
      title: entry.label,
      type: 'missed',
      retried: hasRetried(entry),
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
        title="Today’s activity"
      />

      <View style={styles.summary}>
        <Text accessibilityRole="header" style={[styles.summaryTitle, { color: colors.text }]}>
          {events.length === 0 ? 'Nothing yet today' : misses === 0 ? `${clears} cleared` : `${clears} cleared, ${misses} missed`}
        </Text>
        <Text style={[styles.summaryDate, { color: colors.textSoft }]}>{todayLabel}</Text>
      </View>

      {events.length === 0 ? (
        <View style={styles.empty}>
          <DayDial size={196} />
          <Text style={[styles.emptyText, { color: colors.textSoft }]}>
            Clears and misses land here as today’s checkpoints finish.
          </Text>
          <AppButton label="Back to today" onPress={() => router.dismissTo('/')} variant="secondary" />
        </View>
      ) : (
        <Animated.View style={listEntranceStyle}>
          {events.map((event) => (
            <Pressable
              accessibilityLabel={`${event.title}. ${event.statusLabel} at ${formatEventTime(event.occurredAt)}. ${event.description}`}
              accessibilityRole="button"
              key={event.id}
              onPress={() => {
                haptics.selection();
                router.push(
                  event.type === 'missed' && !event.retried ? `/missed?alarmId=${event.alarmId}` : `/checkpoint/${event.alarmId}`
                );
              }}
              style={({ pressed }) => [styles.event, { borderTopColor: colors.line }, pressed && styles.pressed]}>
              <Plot size={20} status={event.type} />
              <View style={styles.eventCopy}>
                <Text style={[styles.eventTitle, { color: colors.text }]}>{event.title}</Text>
                <Text style={[styles.eventDescription, { color: colors.textSoft }]}>{event.description}</Text>
              </View>
              <ClockText color={colors.text} maxFontSizeMultiplier={1.4} size={26}>
                {formatEventTime(event.occurredAt)}
              </ClockText>
            </Pressable>
          ))}
        </Animated.View>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.xl,
    paddingBottom: Spacing.xxl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  summary: {
    gap: 2,
  },
  summaryTitle: {
    ...TextPresets.title,
    ...TabularType,
    fontSize: 26,
    lineHeight: 32,
  },
  summaryDate: {
    ...TabularType,
    fontSize: 16,
    lineHeight: 22,
  },
  empty: {
    alignItems: 'center',
    gap: Spacing.xl,
    paddingTop: Spacing.xl,
  },
  emptyText: {
    ...TextPresets.body,
    fontSize: 17,
    lineHeight: 24,
    maxWidth: 300,
    textAlign: 'center',
  },
  event: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.lg,
    minHeight: 72,
    paddingVertical: Spacing.md,
  },
  eventCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  eventTitle: {
    ...TextPresets.label,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  eventDescription: {
    ...TabularType,
    fontSize: 15,
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.6,
  },
});
