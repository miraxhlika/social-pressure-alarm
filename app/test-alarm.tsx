import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Linking, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';

import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { ClockText, RollingClock } from '@/components/ui/clock-text';
import { CountdownDial } from '@/components/ui/countdown-dial';
import { EmptyState } from '@/components/ui/empty-state';
import { FlowTopBar } from '@/components/ui/flow-primitives';
import { Plot } from '@/components/ui/plot';
import { Gutter, Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useGoBack } from '@/hooks/use-go-back';
import { saveAlarmTestResult } from '@/lib/alarm-test';
import { getAlarmSoundFile } from '@/lib/alarm-sound';
import {
  ALARM_TEST_DELAY_SECONDS,
  ALARM_TEST_DETAIL,
  type AlarmTest,
  type AlarmTestState,
  type SilenceCause,
  findPendingTest,
  getSilenceCauses,
  getAlarmTestConflict,
  readAlarmTest,
} from '@/lib/alarm-test-plan';
import {
  cancelSystemAlarm,
  listSystemAlarms,
  readRingLog,
  scheduleSystemAlarm,
  silenceSystemAlarm,
} from '@/lib/checkpoint-alarm';
import { haptics } from '@/lib/haptics';
import { describeRefusal } from '@/lib/ring-record-plan';
import { normalizeRingEvents } from '@/lib/ring-test-plan';
import { useMaterialPreferences } from '@/providers/material-preferences';

const REFRESH_MS = 250;

type Step =
  | { kind: 'start' }
  | { kind: 'setting' }
  | { kind: 'waiting'; secondsLeft: number }
  | { kind: 'ringing' }
  | { kind: 'asking'; dueAtMs: number; endedAtMs: number | null }
  | { kind: 'heard' }
  | { kind: 'not-heard' }
  | { kind: 'refused'; reason: string }
  | { kind: 'other-ringing' | 'other-soon' };

function formatTime(ms: number) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** What the app knows and what only the person knows are said apart. */
function getCopy(step: Step, needsPrompt: boolean): { title: string; body: string } {
  switch (step.kind) {
    case 'start':
    case 'setting':
      return {
        title: 'Hear it before you rely on it',
        body: `This uses the same sound as your alarm checkpoints. You’ll have ${ALARM_TEST_DELAY_SECONDS} seconds to lock your phone and switch it to silent.${
          needsPrompt ? ' iOS asks you to allow alarms first.' : ''
        }`,
      };
    case 'waiting':
      return step.secondsLeft > 0
        ? {
            title: 'Lock your phone now',
            body: 'Try it on silent. Come back here after it rings.',
          }
        : { title: 'Any moment now', body: 'Come back here after it rings.' };
    case 'ringing':
      return { title: 'Alarm active', body: 'Stop it here or on the alarm itself.' };
    case 'asking':
      return {
        title: 'Did you hear it?',
        body:
          step.endedAtMs === null
            ? `The alarm was due at ${formatTime(step.dueAtMs)}. There’s no record of it stopping.`
            : `The alarm was stopped at ${formatTime(step.endedAtMs)}. Only you know if there was sound.`,
      };
    case 'heard':
      return {
        title: 'You heard it',
        body: 'Alarm checkpoints ring the same way. If your phone wasn’t on silent, test once more with silent on.',
      };
    case 'not-heard':
      return { title: 'Check these first', body: 'Try these steps, then test again.' };
    case 'refused':
      return {
        title: 'The alarm wasn’t set',
        body: `${describeRefusal(step.reason)}, so nothing will ring. You can try again.`,
      };
    case 'other-soon':
      return { title: 'Another alarm is due soon', body: 'The test could silence it. Try again after that alarm stops.' };
    case 'other-ringing':
      return { title: 'Another alarm is ringing', body: 'Stop that one first, then start the test.' };
  }
}

/** Rings one real alarm in a few seconds, so nobody has to trust it unheard. */
export default function TestAlarmScreen() {
  const goBack = useGoBack('/account');
  const { access, request } = useAlarmAttention();
  const [step, setStep] = useState<Step>({ kind: 'start' });
  const [test, setTest] = useState<AlarmTest | null>(null);
  const isFocusedRef = useRef(false);
  const isStartingRef = useRef(false);
  const pendingIdRef = useRef<string | null>(null);

  const follow = useCallback((nextTest: AlarmTest | null) => {
    pendingIdRef.current = nextTest?.alarmId ?? null;
    setTest(nextTest);
  }, []);

  const removePendingTest = useCallback(() => {
    if (pendingIdRef.current) {
      try {
        if (findPendingTest(listSystemAlarms())?.alarmId === pendingIdRef.current) {
          cancelSystemAlarm(pendingIdRef.current);
        }
      } catch {
        // Already gone.
      }
    }
    follow(null);
  }, [follow]);

  // Leaving the screen ends the test. Locking the phone doesn't.
  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;

      try {
        // Set before the app was closed halfway.
        follow(findPendingTest(listSystemAlarms()));
      } catch {
        // Starting a test says what is wrong.
      }

      return () => {
        isFocusedRef.current = false;
        removePendingTest();
        setStep({ kind: 'start' });
      };
    }, [follow, removePendingTest])
  );

  // The alarm rings and stops outside JavaScript, so look again and again until it is over.
  useEffect(() => {
    if (!test) {
      return;
    }

    const refresh = () => {
      if (pendingIdRef.current !== test.alarmId || !isFocusedRef.current) return;
      let state: AlarmTestState;

      try {
        state = readAlarmTest(test, normalizeRingEvents(readRingLog()), listSystemAlarms(), Date.now());
      } catch {
        return;
      }

      if (state.kind === 'waiting' || state.kind === 'ringing') {
        const nextStep = state;
        setStep((current) =>
          current.kind === nextStep.kind &&
          (nextStep.kind !== 'waiting' || (current.kind === 'waiting' && current.secondsLeft === nextStep.secondsLeft))
            ? current
            : nextStep
        );
        return;
      }

      // One that is late could still ring, after the question was answered.
      removePendingTest();
      setStep(
        state.kind === 'ended'
          ? { kind: 'asking', dueAtMs: test.dueAtMs, endedAtMs: state.endedAtMs }
          : state.kind === 'cancelled' ? { kind: 'start' } : state
      );
    };

    refresh();
    const interval = setInterval(refresh, REFRESH_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refresh();
      }
    });

    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [removePendingTest, test]);

  const { title, body } = getCopy(step, access === 'undetermined');
  const announcement =
    step.kind === 'start' || step.kind === 'setting'
      ? null
      : `${step.kind === 'waiting' && step.secondsLeft > 0 ? 'The alarm is set. ' : ''}${title}. ${body}`;

  useEffect(() => {
    if (announcement) {
      AccessibilityInfo.announceForAccessibility(announcement);
    }
  }, [announcement]);

  const handleStart = async () => {
    if (isStartingRef.current || pendingIdRef.current) {
      return;
    }

    isStartingRef.current = true;
    setStep({ kind: 'setting' });

    try {
      const answer = access === 'granted' ? access : await request();
      if (!isFocusedRef.current) return;
      if (answer !== 'granted') {
        haptics.warning();
        setStep({ kind: 'start' });
        if (answer === 'undetermined') await Linking.openSettings();
        return;
      }

      const soundFileName = await getAlarmSoundFile();
      const alarms = listSystemAlarms();
      const pending = findPendingTest(alarms);

      if (pending) {
        follow(pending);
        return;
      }

      const now = Date.now();
      const dueAtMs = now + ALARM_TEST_DELAY_SECONDS * 1000;
      const conflict = getAlarmTestConflict(alarms, dueAtMs, now);
      if (conflict) {
        haptics.warning();
        setStep({ kind: conflict });
        return;
      }

      const alarmId = await scheduleSystemAlarm({
        title: 'Test alarm',
        soundFileName,
        time: { firesAtMs: dueAtMs },
        openAppLabel: 'Open app',
        slot: ALARM_TEST_DETAIL,
        detail: ALARM_TEST_DETAIL,
      });

      follow({ alarmId, dueAtMs });

      if (!isFocusedRef.current) {
        removePendingTest();
      }
    } catch (error) {
      haptics.error();
      setStep({ kind: 'refused', reason: error instanceof Error ? error.message : String(error) });
    } finally {
      isStartingRef.current = false;
    }
  };

  const handleCancel = () => {
    removePendingTest();
    setStep({ kind: 'start' });
  };

  const handleStop = () => {
    if (test) {
      try {
        if (findPendingTest(listSystemAlarms())?.alarmId === test.alarmId) {
          silenceSystemAlarm(test.alarmId);
        }
      } catch {
        // It ends with the button on the alarm itself.
      }
    }
  };

  const handleAnswer = (wasHeard: boolean) => {
    if (wasHeard) {
      haptics.success();
    }
    setStep({ kind: wasHeard ? 'heard' : 'not-heard' });
    void saveAlarmTestResult({ atMs: Date.now(), wasHeard }).catch(() => null);
  };

  const topBar = (
    <FlowTopBar leftAccessibilityLabel="Go back" leftIcon="chevron-back" onLeftPress={goBack} title="Test my alarm" />
  );

  if (access === 'unsupported') {
    return (
      <AppScreen contentStyle={styles.content}>
        {topBar}
        <EmptyState
          description="The alarm test is unavailable here. Checkpoints can still use reminders."
          fill
          icon="alarm-outline"
          title="No alarms on this phone"
        />
      </AppScreen>
    );
  }

  if (access === 'denied' && step.kind !== 'asking' && step.kind !== 'not-heard') {
    return (
      <AppScreen contentStyle={styles.content}>
        {topBar}
        <EmptyState
          actionLabel="Open Settings"
          description="Allow alarms for Checkpoint Alarm in iOS Settings, then come back to test."
          fill
          icon="alarm-outline"
          onAction={() => void Linking.openSettings()}
          title="Alarms are off"
        />
      </AppScreen>
    );
  }

  return (
    <AppScreen
      contentStyle={styles.content}
      footer={
        <View style={styles.actions}>
          {step.kind === 'waiting' ? (
            <AppButton maxFontSizeMultiplier={2} label="Cancel test" onPress={handleCancel} variant="secondary" />
          ) : step.kind === 'ringing' ? (
            <AppButton maxFontSizeMultiplier={2} label="Stop" onPress={handleStop} />
          ) : step.kind === 'asking' ? (
            <>
              <AppButton maxFontSizeMultiplier={2} haptic={false} label="Yes, I heard it" onPress={() => handleAnswer(true)} />
              <AppButton maxFontSizeMultiplier={2} label="No" onPress={() => handleAnswer(false)} variant="secondary" />
            </>
          ) : step.kind === 'heard' ? (
            <>
              <AppButton maxFontSizeMultiplier={2} label="Done" onPress={goBack} />
              <AppButton maxFontSizeMultiplier={2} label="Test again" onPress={() => void handleStart()} variant="ghost" />
            </>
          ) : step.kind === 'not-heard' && access === 'denied' ? (
            <AppButton maxFontSizeMultiplier={2} label="Open Settings" onPress={() => void Linking.openSettings()} />
          ) : (
            <AppButton
              maxFontSizeMultiplier={2}
              busy={step.kind === 'setting'}
              busyLabel="Setting the alarm"
              label={
                step.kind === 'start' || step.kind === 'setting'
                  ? `Ring in ${ALARM_TEST_DELAY_SECONDS} seconds`
                  : 'Try again'
              }
              onPress={() => void handleStart()}
            />
          )}
        </View>
      }>
      {topBar}
      {step.kind === 'not-heard' ? (
        <View style={styles.causes}>
          <Copy body={body} title={title} />
          <SilenceCauses causes={getSilenceCauses(access)} />
        </View>
      ) : (
        <View style={styles.stage}>
          <TestDial step={step} />
          <Copy body={body} isCentered title={title} />
        </View>
      )}
    </AppScreen>
  );
}

function Copy({ body, isCentered = false, title }: { body: string; isCentered?: boolean; title: string }) {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={[styles.copy, isCentered && styles.copyCentered]}>
      <Text
        accessibilityRole="header"
        maxFontSizeMultiplier={1.6}
        style={[styles.title, isCentered && styles.centeredText, { color: colors.text }]}>
        {title}
      </Text>
      <Text style={[styles.body, isCentered && styles.centeredText, { color: colors.textSoft }]}>{body}</Text>
    </View>
  );
}

/** One dial from start to finish: ten seconds, then the mark for how it went. */
function TestDial({ step }: { step: Step }) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const { fontScale, height, width } = useWindowDimensions();
  const size = Math.round(Math.min(width - 2 * Gutter, height * (fontScale >= 1.3 ? 0.3 : 0.36), 300));
  const isReady = step.kind !== 'waiting' && step.kind !== 'ringing' && step.kind !== 'asking' && step.kind !== 'heard';
  const secondsLeft = step.kind === 'waiting' ? step.secondsLeft : ALARM_TEST_DELAY_SECONDS;

  return (
    <CountdownDial
      color={step.kind === 'heard' ? colors.lumeEdge : isReady ? colors.trackStrong : colors.accent}
      remaining={
        step.kind === 'waiting'
          ? secondsLeft / ALARM_TEST_DELAY_SECONDS
          : step.kind === 'ringing' || step.kind === 'asking'
            ? 0
            : 1
      }
      size={size}>
      {step.kind === 'waiting' ? (
        <RollingClock
          accessibilityLabel={`${secondsLeft} ${secondsLeft === 1 ? 'second' : 'seconds'} left`}
          color={colors.text}
          size={size * 0.32}>
          {`${secondsLeft}`}
        </RollingClock>
      ) : isReady ? (
        <ClockText accessible={false} allowFontScaling={false} color={colors.textSoft} size={size * 0.32} weight="light">
          {`${secondsLeft}`}
        </ClockText>
      ) : (
        <Animated.View
          accessibilityElementsHidden
          entering={
            reduceMotion ? undefined : step.kind === 'heard' ? ZoomIn.springify().damping(14).stiffness(180) : FadeIn
          }
          importantForAccessibility="no-hide-descendants"
          key={step.kind}>
          {step.kind === 'heard' ? (
            <Plot size={size * 0.28} status="cleared" />
          ) : (
            <Ionicons
              allowFontScaling={false}
              color={colors.textSoft}
              name={step.kind === 'ringing' ? 'alarm-outline' : 'ear-outline'}
              size={Math.round(size * 0.25)}
            />
          )}
        </Animated.View>
      )}
    </CountdownDial>
  );
}

function SilenceCauses({ causes }: { causes: SilenceCause[] }) {
  const colors = getAppColors(useColorScheme());

  return (
    <View>
      {causes.map((cause, index) => (
        <View
          accessibilityLabel={`${index + 1}. ${cause.title}. ${cause.detail}`}
          accessible
          key={cause.id}
          style={[styles.cause, { borderTopColor: colors.line }]}>
          <ClockText color={colors.textSoft} maxFontSizeMultiplier={1.4} size={24} style={styles.causeNumber}>
            {`${index + 1}`}
          </ClockText>
          <View style={styles.causeCopy}>
            <Text style={[styles.causeTitle, { color: colors.text }]}>{cause.title}</Text>
            <Text style={[styles.causeDetail, { color: colors.textSoft }]}>{cause.detail}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: Spacing.xl,
    paddingBottom: Spacing.xl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  stage: {
    alignItems: 'center',
    flexGrow: 1,
    gap: Spacing.xl,
    justifyContent: 'center',
  },
  copy: { gap: Spacing.sm },
  copyCentered: { alignItems: 'center', maxWidth: 420 },
  centeredText: { textAlign: 'center' },
  title: { ...TextPresets.title },
  body: { ...TabularType, fontSize: 17, lineHeight: 24 },
  actions: { gap: Spacing.sm },
  causes: { gap: Spacing.lg },
  cause: {
    alignItems: 'flex-start',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.lg,
    paddingVertical: Spacing.lg,
  },
  causeNumber: { minWidth: 20 },
  causeCopy: { flex: 1, gap: 2, minWidth: 0 },
  causeTitle: { ...TextPresets.label, fontSize: 17, lineHeight: 23 },
  causeDetail: { ...TextPresets.body, fontSize: 16, lineHeight: 22 },
});
