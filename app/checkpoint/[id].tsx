import { GlassSurface } from '@/components/ui/glass-surface';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';

import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import {
  FlowTopBar,
} from '@/components/ui/flow-primitives';
import {
  FlowProgressBar,
} from '@/components/ui/flow-visuals';
import { LoadingBlock } from '@/components/ui/loading-block';
import { StatusPill } from '@/components/ui/status-pill';
import { ClockType, Fonts, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  ALARM_RUNTIME_CACHE_MAX_AGE_MS,
  deleteAlarm,
  formatAlarmRuntimeTime,
  formatAlarmTime,
  formatRepeatSchedule,
  getAlarmPhase,
  getCachedHydratedAlarmStoreForScope,
  hydrateAlarmRuntimeForCurrentUser,
  rescheduleAlarm,
  updateAlarm,
} from '@/lib/alarms';
import { getCheckpointStreaks } from '@/lib/checkpoint-streak';
import { formatGracePeriodLabel, getUseCaseLabel } from '@/lib/checkpoint-templates';
import { haptics } from '@/lib/haptics';
import { getProgressSummary, ProgressSummary } from '@/lib/progress';
import { getCheckpointSocialDescription } from '@/lib/social/settings';
import { GUEST_STORAGE_SCOPE } from '@/lib/storage';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useSocialSession } from '@/providers/social-session-provider';
import { Alarm, AlarmProofCodeType, AlarmStore, FailureHistoryEntry, SuccessHistoryEntry } from '@/types/alarm';
import { useGoBack } from '@/hooks/use-go-back';

type CheckpointDetailsState = {
  alarm: Alarm | null;
  progressSummary: ProgressSummary | null;
  successes: SuccessHistoryEntry[];
  failures: FailureHistoryEntry[];
  currentStreak: number;
  longestStreak: number;
};

function createEmptyCheckpointDetailsState(): CheckpointDetailsState {
  return {
    alarm: null,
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
  return {
    alarm: store.alarms.find((candidate) => candidate.id === checkpointId) ?? null,
    progressSummary: getProgressSummary(store),
    successes: store.successHistory.filter((entry) => entry.alarmId === checkpointId),
    failures: store.failureHistory.filter((entry) => entry.alarmId === checkpointId),
    ...getCheckpointStreakState(store, checkpointId),
  };
}

function getCheckpointStreakState(store: AlarmStore, checkpointId: string) {
  const streaks = getCheckpointStreaks(
    store.successHistory.filter((entry) => entry.alarmId === checkpointId),
    store.failureHistory.filter((entry) => entry.alarmId === checkpointId)
  );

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

function getProofCodeType(alarm: Alarm): AlarmProofCodeType {
  if (alarm.proofCodeType) {
    return alarm.proofCodeType;
  }

  const payload = alarm.expectedQrPayload.trim();

  if (/^[0-9]{8,14}$/.test(payload) || /^[A-Z0-9 -]{8,32}$/.test(payload)) {
    return 'barcode';
  }

  return 'qr';
}

function formatScheduleLine(alarm: Alarm) {
  const time = formatAlarmTime(alarm.hour, alarm.minute);

  if (alarm.repeatSchedule === 'weekdays') {
    return `Mon - Fri · ${time}`;
  }

  if (alarm.repeatSchedule !== 'once') {
    return `${formatRepeatSchedule(alarm)} · ${time}`;
  }

  return alarm.isActive && alarm.scheduledFor
    ? formatScheduledForCompact(alarm.scheduledFor)
    : `One-time · ${time}`;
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
    return 'TODAY';
  }

  if (dayOffset === 1) {
    return 'TOMORROW';
  }

  return date
    .toLocaleDateString([], dayOffset > 1 && dayOffset < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' })
    .toUpperCase();
}

function getHeroCategory(phase: ReturnType<typeof getAlarmPhase>, scheduledFor?: string) {
  switch (phase) {
    case 'ringing':
      return 'LIVE NOW';
    case 'missed':
      return 'MISSED RUN';
    case 'scheduled': {
      const day = getRunDayLabel(scheduledFor);
      return day ? `NEXT RUN · ${day}` : 'NEXT RUN';
    }
    default:
      return 'SAVED TIME';
  }
}

function formatScheduledForCompact(timestamp: string) {
  return new Date(timestamp).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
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
      const store = await hydrateAlarmRuntimeForCurrentUser({ maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS });

      if (loadDetailsRequestRef.current === requestId) {
        setLoadError('');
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
  const phase = useMemo(() => getPhaseCopy(alarm), [alarm]);
  const proofCodeType = alarm ? getProofCodeType(alarm) : 'qr';
  const proofCodeLabel = proofCodeType === 'barcode' ? 'Barcode' : 'QR Code';
  const attemptCount = state.successes.length + state.failures.length;
  const clearRateValue = attemptCount === 0 ? 0 : Math.round((state.successes.length / attemptCount) * 100);
  const averageClearSeconds = useMemo(() => {
    if (state.successes.length === 0) {
      return null;
    }

    const totalSeconds = state.successes.reduce((sum, entry) => sum + entry.timeToScanSeconds, 0);
    return Math.round(totalSeconds / state.successes.length);
  }, [state.successes]);
  const alarmPhase = alarm ? getAlarmPhase(alarm) : 'unscheduled';

  const handlePause = useCallback(async () => {
    if (!alarm) {
      return;
    }

    const shouldPause = await confirm({
      confirmLabel: 'Pause checkpoint',
      description: `${alarm.label} will stay saved with its history, but future notifications will stop.`,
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
  }, [alarm, confirm, loadDetails]);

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
      await rescheduleAlarm(alarm);
      haptics.success();
      await loadDetails();
    } catch (error) {
      await alert({
        description: error instanceof Error ? error.message : 'The reminder could not be scheduled right now.',
        icon: 'cloud-offline-outline',
        title: 'Unable to reschedule',
        tone: 'warning',
      });
    }
  }, [alarm, alert, loadDetails]);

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
          onAction={() => void loadDetails()}
          title="Checkpoint could not be loaded"
          tone="danger"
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
          description="This checkpoint is no longer saved on this device."
          onAction={() => router.replace('/(tabs)/alarms')}
          title="Checkpoint not found"
          tone="primary"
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
        subtitle={getUseCaseLabel(alarm.useCaseType)}
        title={alarm.label}
      />

      <GlassSurface tone="primary" style={styles.heroPanel}>
        <View style={styles.heroHeader}>
          <Text style={[styles.heroCategory, { color: colors.textSoft }]}>{getHeroCategory(alarmPhase, alarm.scheduledFor)}</Text>
          <StatusPill label={phase.label} tone={phase.tone} />
        </View>
        <Text
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.3}
          numberOfLines={1}
          style={[styles.heroTime, { color: colors.text }]}>
          {formatAlarmRuntimeTime(alarm)}
        </Text>
        <View style={styles.heroMeta}>
          <Ionicons color={colors.primary} name="repeat-outline" size={15} />
          <Text style={[styles.heroMetaText, { color: colors.textSoft }]}>
            {formatScheduleLine(alarm)}
          </Text>
        </View>
        <View style={styles.heroMeta}>
          <Ionicons color={colors.primary} name="hourglass-outline" size={15} />
          <Text style={[styles.heroMetaText, { color: colors.textSoft }]}>
            Finish within {formatGracePeriodLabel(alarm.gracePeriodSeconds)}
          </Text>
        </View>
        {alarmPhase === 'ringing' || alarmPhase === 'missed' || alarmPhase === 'inactive' ? (
          <Pressable
            accessibilityRole="button"
            onPress={
              alarmPhase === 'ringing'
                ? () => {
                    haptics.tap();
                    router.push(`/ringing?alarmId=${alarm.id}`);
                  }
                : handleReschedule
            }
            style={({ pressed }) => [styles.primaryAction, { backgroundColor: colors.primary }, pressed && styles.pressed]}>
            <Text style={[styles.primaryActionText, { color: colors.primaryText }]}>
              {alarmPhase === 'ringing' ? 'Open live run' : alarmPhase === 'missed' ? 'Reschedule' : 'Resume checkpoint'}
            </Text>
            <Ionicons color={colors.primaryText} name="arrow-forward" size={16} />
          </Pressable>
        ) : null}
      </GlassSurface>

      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Setup</Text>
        <GlassSurface style={styles.setupPanel}>
          <SetupRow
            icon={alarm.completionMethod === 'scan' ? 'qr-code-outline' : 'checkmark-done-outline'}
            label="Finish by"
            value={
              alarm.completionMethod === 'scan'
                ? `${proofCodeLabel}${alarm.placeObject && alarm.placeObject !== alarm.label ? ` · ${alarm.placeObject}` : ''}`
                : 'Confirming in the app'
            }
          />
          {alarm.checklistItems?.length ? (
            <SetupRow
              icon="list-outline"
              label="Checklist"
              value={alarm.checklistItems.map((item) => item.label).join(', ')}
            />
          ) : null}
          <SetupRow
            icon="people-outline"
            label="Accountability"
            showDivider={false}
            value={getCheckpointSocialDescription(alarm.socialSettings)}
          />
        </GlassSurface>
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Results</Text>
        <GlassSurface style={styles.reliabilityPanel}>
          <View style={styles.reliabilityHeader}>
            <View>
              <Text style={[styles.reliabilityValue, { color: colors.text }]}>{clearRateValue}%</Text>
              <Text style={[styles.reliabilityTitle, { color: colors.textSoft }]}>Reliability</Text>
            </View>
            <Text style={[styles.resultCount, { color: colors.textSoft }]}>
              {state.successes.length} of {attemptCount} completed
            </Text>
          </View>
          <FlowProgressBar progress={clearRateValue / 100} tone="success" />
          <View style={[styles.resultsStatRow, { borderTopColor: colors.line }]}>
            <View style={styles.resultsStatCell}>
              <Text style={[styles.resultsStatLabel, { color: colors.textSoft }]}>Streak</Text>
              <Text style={[styles.resultsStatValue, { color: colors.text }]}>
                {state.currentStreak}
              </Text>
              <Text style={[styles.resultsStatSublabel, { color: colors.textSoft }]}>
                Best {state.longestStreak}
              </Text>
            </View>
            {averageClearSeconds !== null ? (
              <View style={[styles.resultsStatCell, styles.resultsStatDivider, { borderLeftColor: colors.line }]}>
                <Text style={[styles.resultsStatLabel, { color: colors.textSoft }]}>Avg clear speed</Text>
                <Text style={[styles.resultsStatValue, { color: colors.text }]}>
                  {averageClearSeconds}s
                </Text>
                <Text style={[styles.resultsStatSublabel, { color: colors.textSoft }]}>
                  {state.successes.length === 1 ? '1 clear' : `${state.successes.length} clears`}
                </Text>
              </View>
            ) : null}
          </View>
          <Text style={[styles.progressHelper, { color: colors.textSoft }]}>
            {attemptCount === 0
              ? 'Results will appear after the first run.'
              : `${state.failures.length} missed · based on this checkpoint only`}
          </Text>
        </GlassSurface>
      </View>

      {alarm.notes ? (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>Notes</Text>
          <Text style={[styles.notesText, { color: colors.textSoft }]}>{alarm.notes}</Text>
        </View>
      ) : null}

      <View style={styles.optionsSection}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>Manage checkpoint</Text>
        <GlassSurface style={styles.optionsPanel}>
          {alarm.isActive ? (
            <DetailActionRow
              accessibilityHint="Stops scheduled runs until resumed"
              description="Stop future alerts while keeping its setup and history."
              icon="pause-outline"
              label="Pause checkpoint"
              onPress={handlePause}
              showDivider
            />
          ) : null}
          <DetailActionRow
            accessibilityHint="Deletes this checkpoint but keeps its past history"
            description="Remove this checkpoint while preserving past results."
            destructive
            icon="trash-outline"
            label="Delete checkpoint"
            onPress={handleDelete}
          />
        </GlassSurface>
      </View>
    </AppScreen>
  );
}

function SetupRow({
  icon,
  label,
  showDivider = true,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  showDivider?: boolean;
  value: string;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={[styles.setupRow, showDivider && { borderBottomColor: colors.line, borderBottomWidth: 1 }]}>
      <View style={[styles.setupIcon, { backgroundColor: colors.primarySurface }]}>
        <Ionicons color={colors.primary} name={icon} size={17} />
      </View>
      <View style={styles.setupCopy}>
        <Text style={[styles.setupLabel, { color: colors.textSoft }]}>{label}</Text>
        <Text numberOfLines={2} style={[styles.setupValue, { color: colors.text }]}>{value}</Text>
      </View>
    </View>
  );
}

function DetailActionRow({
  accessibilityHint,
  description,
  destructive,
  icon,
  label,
  onPress,
  showDivider,
}: {
  accessibilityHint?: string;
  description: string;
  destructive?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  showDivider?: boolean;
}) {
  const colors = getAppColors(useColorScheme());
  const color = destructive ? colors.danger : colors.text;

  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.detailActionRow,
        showDivider && { borderBottomColor: colors.line, borderBottomWidth: 1 },
        pressed && styles.pressed,
      ]}>
      <View style={[styles.detailActionIcon, { backgroundColor: destructive ? colors.dangerSurface : colors.elevated }]}>
        <Ionicons color={color} name={icon} size={19} />
      </View>
      <View style={styles.detailActionCopy}>
        <Text style={[styles.detailActionLabel, { color }]}>{label}</Text>
        <Text style={[styles.detailActionDescription, { color: colors.textSoft }]}>{description}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.lg,
    paddingBottom: 36,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xs,
  },
  heroPanel: {
    borderRadius: Radius.lg,
    gap: Spacing.sm,
    padding: Spacing.xl,
  },
  heroHeader: {
    alignItems: 'center',
    columnGap: Spacing.sm,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: Spacing.sm,
    rowGap: Spacing.xs,
  },
  heroCategory: {
    ...TextPresets.eyebrow,
    flexShrink: 1,
    fontSize: 11,
    lineHeight: 15,
  },
  heroTime: {
    ...ClockType,
    fontSize: 40,
    fontWeight: '800',
    letterSpacing: -1,
    lineHeight: 44,
  },
  heroMeta: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  heroMetaText: {
    ...TextPresets.body,
    ...ClockType,
    fontSize: 12,
    lineHeight: 17,
  },
  section: {
    gap: Spacing.md,
  },
  sectionTitle: {
    fontFamily: Fonts.rounded,
    fontSize: 16,
    fontWeight: '800',
    lineHeight: 21,
    paddingHorizontal: Spacing.xs,
  },
  setupPanel: {
    borderRadius: Radius.md,
    gap: 0,
    overflow: 'hidden',
    paddingHorizontal: Spacing.md,
  },
  setupRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 66,
    paddingVertical: Spacing.sm,
  },
  setupIcon: {
    alignItems: 'center',
    borderRadius: Radius.sm,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  setupCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  setupLabel: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  setupValue: {
    ...TextPresets.label,
    fontSize: 14,
    lineHeight: 19,
  },
  identityPanel: {
    padding: 10,
  },
  identityRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  identityCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  checkpointTitle: {
    fontFamily: Fonts.rounded,
    fontSize: 21,
    fontWeight: '800',
    letterSpacing: -0.35,
    lineHeight: 27,
  },
  checkpointSubtitle: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  tightPanel: {
    gap: 0,
    paddingBottom: 3,
    paddingHorizontal: 10,
    paddingTop: 3,
  },
  linkedCodePanel: {
    gap: 8,
  },
  codeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  codeCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  codeTitle: {
    ...TextPresets.label,
    fontSize: 13,
    lineHeight: 17,
  },
  codeSubtitle: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  codePreviewText: {
    ...TextPresets.body,
    fontSize: 9,
    lineHeight: 12,
  },
  placePanel: {
    gap: 0,
    paddingBottom: 3,
    paddingHorizontal: 10,
    paddingTop: 3,
  },
  streakGrid: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  reliabilityPanel: {
    borderRadius: Radius.md,
    gap: Spacing.sm,
    padding: Spacing.lg,
  },
  reliabilityHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  reliabilityTitle: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  reliabilityValue: {
    ...ClockType,
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.5,
    lineHeight: 28,
  },
  streakSummary: {
    alignItems: 'flex-end',
    gap: 1,
  },
  streakValue: {
    fontFamily: Fonts.rounded,
    fontSize: 18,
    fontWeight: '800',
    lineHeight: 22,
  },
  streakLabel: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  progressHelper: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  resultCount: {
    ...TextPresets.label,
    ...ClockType,
    fontSize: 12,
    lineHeight: 16,
  },
  resultsStatRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    marginTop: 2,
    paddingTop: Spacing.sm,
  },
  resultsStatCell: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  resultsStatDivider: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    paddingLeft: Spacing.md,
  },
  resultsStatLabel: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  resultsStatValue: {
    ...ClockType,
    fontFamily: Fonts.rounded,
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.4,
    lineHeight: 23,
  },
  resultsStatSublabel: {
    ...TextPresets.body,
    ...ClockType,
    fontSize: 11,
    lineHeight: 15,
  },
  notesPanel: {
    gap: 6,
  },
  notesText: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 16,
  },
  optionsSection: {
    gap: Spacing.sm,
  },
  optionsPanel: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    paddingHorizontal: Spacing.sm,
  },
  detailActionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 68,
    paddingHorizontal: Spacing.xs,
    paddingVertical: Spacing.sm,
  },
  detailActionIcon: {
    alignItems: 'center',
    borderRadius: Radius.md,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  detailActionCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  detailActionLabel: {
    ...TextPresets.label,
    fontSize: 13,
    lineHeight: 17,
  },
  detailActionDescription: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  primaryAction: {
    alignItems: 'center',
    borderRadius: Radius.md,
    flexDirection: 'row',
    gap: Spacing.sm,
    minHeight: 44,
    justifyContent: 'center',
    marginTop: Spacing.md,
    paddingHorizontal: Spacing.lg,
  },
  primaryActionText: {
    ...TextPresets.label,
    fontSize: 13,
    lineHeight: 17,
  },
  pressed: {
    opacity: 0.86,
    transform: [{ scale: 0.99 }],
  },
});
