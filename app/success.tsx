import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import { ClockText } from '@/components/ui/clock-text';
import { DayDial, DayDialEvent } from '@/components/ui/day-dial';
import { LoadingBlock } from '@/components/ui/loading-block';
import { Fonts, Gutter, Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { formatAlarmRuntimeTime, formatScheduledFor, readAlarmStore } from '@/lib/alarms';
import { getPrimaryAlarm } from '@/lib/dashboard';
import { getSuccessOccurrenceTimestamp, wasClearedEarly } from '@/lib/alarm-history';
import { DayRun, getDayRuns, isDayCleared } from '@/lib/day-scale-plan';
import { STEPS_TO_WALK } from '@/lib/checkpoint-steps-plan';
import { getCheckpointStreaks } from '@/lib/checkpoint-streak';
import { haptics } from '@/lib/haptics';
import { endCheckpointActivity } from '@/lib/live-activity';
import { listMySocialCircles } from '@/lib/social/circles';
import { findCircleName, getOutcomeShareConfirmation } from '@/lib/social/settings';
import { getStillUpPlanFor } from '@/lib/still-up';
import { formatStillUpTime, getStillUpSuccessLine } from '@/lib/still-up-plan';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm, SuccessHistoryEntry } from '@/types/alarm';

type SuccessState = {
  alarm: Alarm | null;
  isFirstClear: boolean;
  nextAlarm: Alarm | null;
  successEntry: SuccessHistoryEntry | null;
  shareConfirmation: string;
  dayRuns: DayRun[];
  earnedGracePass: boolean;
  streak: number;
  /** Empty when the checkpoint doesn't ask whether they are still up. */
  stillUpLine: string;
};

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

function isSameLocalDay(timestamp: string, day = new Date()) {
  return new Date(timestamp).toDateString() === day.toDateString();
}

function getNextDueLabel(nextAlarm: Alarm | null) {
  if (!nextAlarm) {
    return 'No more checkpoints today';
  }

  if (nextAlarm.scheduledFor) {
    const scheduledDate = new Date(nextAlarm.scheduledFor);
    const time = scheduledDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    if (isSameLocalDay(nextAlarm.scheduledFor)) {
      return `Today at ${time}`;
    }

    // Right after clearing a daily checkpoint the next run is tomorrow at the same clock time;
    // a bare time would read as if it were due again now.
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return isSameLocalDay(nextAlarm.scheduledFor, tomorrow)
      ? `Tomorrow at ${time}`
      : formatScheduledFor(nextAlarm.scheduledFor);
  }

  return formatAlarmRuntimeTime(nextAlarm);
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

  return `First reminder ${dayLabel} at ${timeLabel}. Today’s reminder was skipped to allow time after practice.`;
}

export default function SuccessScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    alarmId?: string;
    fromDial?: string;
    confirmedAt?: string;
    label?: string;
    mode?: string;
    practiceDeferredUntil?: string;
    promptSecondCheckpoint?: string;
  }>();
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const [isLoading, setIsLoading] = useState(true);
  const [successState, setSuccessState] = useState<SuccessState | null>(null);

  // A cleared checkpoint should never linger on the Lock Screen.
  useEffect(() => {
    if (params.alarmId) {
      void endCheckpointActivity(params.alarmId);
    }
  }, [params.alarmId]);
  const expired = params.mode === 'practice_expired';
  const practice = expired || params.mode === 'practice';
  const isSetupComplete = params.mode === 'setup_complete' || practice;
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
        if (!active) return;

        setSuccessState({
          alarm,
          isFirstClear: !isSetupComplete && store.successHistory.length === 1,
          nextAlarm: getPrimaryAlarm(store.alarms.filter((item) => item.isActive && item.scheduledFor)),
          successEntry,
          dayRuns: successEntry ? getDayRuns(store, new Date(getSuccessOccurrenceTimestamp(successEntry))) : [],
          earnedGracePass: Boolean(
            successEntry && store.gracePasses && store.gracePassEarnedAt === successEntry.confirmedAt
          ),
          streak: successEntry ? getCheckpointStreaks(store, successEntry.alarmId).current : 0,
          stillUpLine: getStillUpSuccessLine(
            successEntry && getStillUpPlanFor(successEntry.alarmId, successEntry.confirmedAt),
            formatStillUpTime
          ),
          shareConfirmation: practice ? '' : getOutcomeShareConfirmation(alarm?.socialSettings, 'confirmed'),
        });
        setIsLoading(false);
        const circleId = alarm?.socialSettings?.circleId;
        if (circleId && !practice) {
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
  }, [isSetupComplete, params.alarmId, params.confirmedAt, practice]);

  if (isLoading) {
    return (
      <AppScreen>
        <LoadingBlock
          description={
            isSetupComplete
              ? 'Getting your checkpoint ready.'
              : 'Getting your check-in.'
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
          description="Your checkpoints are all on Today."
          fill
          icon="time-outline"
          onAction={() => router.dismissTo('/')}
          title="This check-in isn’t here any more"
        />
      </AppScreen>
    );
  }

  const isFirstClear = successState.isFirstClear;
  const { dayRuns, earnedGracePass, streak } = successState;
  const isLastOfDay = isDayCleared(dayRuns);
  const title = expired ? 'Practice ended.' : practice ? 'Practice complete.' : isSetupComplete
    ? 'Your checkpoint is ready.'
    : isFirstClear
      ? 'Your first one, done.'
      : earnedGracePass
        ? `${streak} in a row.`
        : isLastOfDay
          ? 'That’s the whole day.'
          : 'Done.';
  const wasScanned =
    (successState.successEntry?.completionMethod ?? successState.alarm?.completionMethod) === 'scan';
  const shownProof = successState.successEntry?.proofMethod;
  const proofLine = wasScanned
    ? 'The code matched.'
    : shownProof === 'walk'
      ? `You walked your ${STEPS_TO_WALK} steps.`
      : shownProof === 'tag'
        ? 'Your tag matched.'
        : null;
  const checkpointName =
    successState.successEntry?.label ?? successState.alarm?.label ?? 'this checkpoint';
  const subtitle = practice
    ? 'Practice is private and doesn’t affect your score or streak.'
    : isSetupComplete
    ? wasScanned
      ? 'The reminder and proof code are set.'
      : 'The reminder is set.'
    : isFirstClear
      ? wasScanned
        ? `You got to the code for ${checkpointName}, and it matched.`
        : [`You checked in for ${checkpointName}.`, proofLine].filter(Boolean).join(' ')
      : earnedGracePass
        ? 'That earns you a Grace Pass. It can cover one miss and keep your streak.'
        : isLastOfDay
          ? `All ${dayRuns.length} cleared.`
          : [proofLine, streak > 1 ? `${streak} in a row.` : null]
              .filter(Boolean)
              .join(' ') || 'You checked in.';
  const nextTitle = shouldPromptSecondCheckpoint
    ? 'Add another checkpoint'
    : successState.nextAlarm?.label ?? 'You’re done for today';
  const practiceDeferredCopy = params.practiceDeferredUntil
    ? getPracticeDeferredCopy(params.practiceDeferredUntil)
    : null;
  const nextSubtitle = shouldPromptSecondCheckpoint
    ? 'Anything else you want to do on time?'
    : practiceDeferredCopy ?? getNextDueLabel(successState.nextAlarm);
  const primaryLabel = shouldPromptSecondCheckpoint ? 'Add another checkpoint' : 'Go to Today';
  const primaryTarget = shouldPromptSecondCheckpoint ? '/create' : '/';
  const showAccountabilityAction = isFirstClear && !shouldPromptSecondCheckpoint;
  return (
    <AppScreen
      contentStyle={styles.content}
      scrollProps={{ contentInsetAdjustmentBehavior: 'never' }}>
      <View style={styles.shell}>
        <View style={styles.hero}>
          <OutcomeDial
            alarm={successState.alarm}
            celebrate={(practice && !expired) || Boolean(successState.successEntry)}
            dayRuns={dayRuns}
            entry={successState.successEntry}
            lightWholeDay={isLastOfDay}
          />
          <View style={styles.titleBlock}>
            <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={[styles.title, { color: colors.text }]}>{title}</Text>
            <Text style={[styles.subtitle, { color: colors.textSoft }]}>{subtitle}</Text>
            {successState.stillUpLine ? (
              <Text style={[styles.subtitle, { color: colors.textSoft }]}>{successState.stillUpLine}</Text>
            ) : null}
          </View>
        </View>

        <View style={styles.footerGroup}>
          <View style={[styles.next, { borderTopColor: colors.line }]}>
            <Text style={[styles.nextEyebrow, { color: colors.textSoft }]}>
              {shouldPromptSecondCheckpoint ? 'Next step' : successState.nextAlarm ? 'Next checkpoint' : 'Today'}
            </Text>
            <Text style={[styles.nextTitle, { color: colors.text }]}>{nextTitle}</Text>
            {shouldPromptSecondCheckpoint || practiceDeferredCopy || successState.nextAlarm ? (
              <Text style={[styles.nextSubtitle, { color: colors.textSoft }]}>{nextSubtitle}</Text>
            ) : null}
            {!isSetupComplete ? (
              <Text style={[styles.nextSubtitle, styles.privacy, { color: colors.textSoft }]}>
                {successState.shareConfirmation}
              </Text>
            ) : null}
          </View>

          <View style={styles.actions}>
            <AppButton
              label={primaryLabel}
              onPress={() => {
                router.dismissTo(primaryTarget);
              }}
            />
            {showAccountabilityAction ? (
              <AppButton
                label="Share with someone"
                onPress={() => {
                  router.dismissTo('/circles');
                }}
                variant="ghost"
              />
            ) : null}
          </View>
        </View>
      </View>
    </AppScreen>
  );
}

function formatElapsed(entry: SuccessHistoryEntry) {
  if (wasClearedEarly(entry)) return 'Ahead of time';
  const minutes = Math.floor(entry.timeToScanSeconds / 60);
  const seconds = entry.timeToScanSeconds % 60;
  return minutes === 0 ? `Done in ${seconds} s` : `Done in ${minutes} min ${seconds} s`;
}

/** Between one mark lighting and the next, when a finished day lights up in order. */
const DAY_STAGGER_MS = 130;
const ARRIVAL_MS = 620;

/**
 * The moment it was cleared, kept on the dial among the rest of the day. The hand arrives, then the mark
 * fills. The last one of the day brings the whole day with it.
 */
function OutcomeDial({
  alarm,
  celebrate,
  dayRuns,
  entry,
  lightWholeDay,
}: {
  alarm: Alarm | null;
  celebrate: boolean;
  dayRuns: DayRun[];
  entry: SuccessHistoryEntry | null;
  lightWholeDay: boolean;
}) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const { height, width } = useWindowDimensions();
  const hasFiredHapticRef = useRef(false);
  const [hasArrived, setHasArrived] = useState(false);
  const isFilled = celebrate && (reduceMotion || hasArrived);

  useEffect(() => {
    if (!celebrate) return;
    const arrive = setTimeout(() => setHasArrived(true), reduceMotion ? 0 : ARRIVAL_MS);
    // Felt as the last mark fills, so the hand and the eye finish together.
    const lastMark = lightWholeDay && !reduceMotion ? (dayRuns.length - 1) * DAY_STAGGER_MS : 0;
    const settle = setTimeout(() => {
      if (!hasFiredHapticRef.current) {
        hasFiredHapticRef.current = true;
        haptics.success();
      }
    }, (reduceMotion ? 0 : ARRIVAL_MS) + lastMark);
    return () => {
      clearTimeout(arrive);
      clearTimeout(settle);
    };
  }, [celebrate, dayRuns.length, lightWholeDay, reduceMotion]);

  const confirmedAt = entry ? new Date(entry.confirmedAt) : null;
  const due = entry
    ? new Date(getSuccessOccurrenceTimestamp(entry))
    : alarm?.scheduledFor
      ? new Date(alarm.scheduledFor)
      : null;
  const dueMinutes = due ? due.getHours() * 60 + due.getMinutes() : null;
  const others = dayRuns.filter((run) => run.alarmId !== entry?.alarmId || run.minutesOfDay !== dueMinutes);
  // The rest of the day first and this one last, whatever its hour: it is the one that finished the day.
  const events: DayDialEvent[] = [
    ...others.map((run, index) => ({
      ...run,
      chargeDelayMs: lightWholeDay ? index * DAY_STAGGER_MS : 0,
      id: `${run.alarmId}-${run.minutesOfDay}`,
      status: lightWholeDay && !isFilled ? ('upcoming' as const) : run.status,
    })),
    ...(dueMinutes === null
      ? []
      : [
          {
            alarmId: entry?.alarmId ?? 'outcome',
            chargeDelayMs: lightWholeDay ? others.length * DAY_STAGGER_MS : 0,
            id: 'outcome',
            minutesOfDay: dueMinutes,
            status: isFilled ? ('completed' as const) : ('upcoming' as const),
          },
        ]),
  ];
  const size = Math.min(width - Gutter * 2 + Spacing.sm, height * 0.42, 400);
  const reading = confirmedAt
    ? confirmedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : alarm
      ? formatAlarmRuntimeTime(alarm)
      : '—';

  return (
    <DayDial events={events} focusId="outcome" now={confirmedAt ?? undefined} size={size}>
      <View style={[styles.dialCentre, { width: size - 112 }]}>
        <Text maxFontSizeMultiplier={1.25} numberOfLines={2} style={[styles.dialLabel, { color: colors.text }]}>
          {entry?.label ?? alarm?.label}
        </Text>
        <ClockText
          adjustsFontSizeToFit
          color={colors.text}
          maxFontSizeMultiplier={1.1}
          numberOfLines={1}
          // Stays clear of the hour figures, which keep their size on a small dial.
          size={Math.min(size * 0.27, size * 0.38 - 40)}
          weight="light">
          {reading}
        </ClockText>
        {entry ? (
          <Text maxFontSizeMultiplier={1.25} numberOfLines={2} style={[styles.dialDetail, { color: colors.success }]}>
            {formatElapsed(entry)}
          </Text>
        ) : null}
      </View>
    </DayDial>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    paddingBottom: Spacing.lg,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.lg,
  },
  shell: {
    flexGrow: 1,
    gap: Spacing.xl,
    justifyContent: 'space-between',
  },
  hero: {
    alignItems: 'center',
    gap: Spacing.xl,
  },
  dialCentre: {
    alignItems: 'center',
    gap: 2,
  },
  dialLabel: {
    fontFamily: Fonts.sans,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 22,
    // Narrow enough to clear the hand, which can point anywhere.
    maxWidth: '64%',
    textAlign: 'center',
  },
  dialDetail: {
    ...TabularType,
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 20,
    maxWidth: '84%',
    textAlign: 'center',
  },
  titleBlock: {
    alignItems: 'center',
    gap: Spacing.sm,
    maxWidth: 340,
  },
  title: {
    ...TextPresets.titleLg,
    textAlign: 'center',
  },
  subtitle: {
    ...TextPresets.body,
    textAlign: 'center',
  },
  footerGroup: {
    gap: Spacing.xl,
  },
  next: {
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 2,
    paddingTop: Spacing.lg,
  },
  nextEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 14,
    lineHeight: 19,
  },
  nextTitle: {
    fontFamily: Fonts.sans,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  nextSubtitle: {
    ...TabularType,
    fontSize: 15,
    lineHeight: 21,
  },
  privacy: {
    paddingTop: Spacing.md,
  },
  actions: {
    gap: Spacing.sm,
  },
});
