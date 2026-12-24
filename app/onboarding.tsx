import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useFocusEffect, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewInstance,
} from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppButton } from '@/components/ui/app-button';
import { AppInput } from '@/components/ui/app-input';
import { AppScreen } from '@/components/ui/app-screen';
import { ChoiceChip } from '@/components/ui/choice-chip';
import { RollingClock } from '@/components/ui/clock-text';
import { DateTimeSheet } from '@/components/ui/date-time-sheet';
import { DayDial, DayDialEvent, TimeGlyph } from '@/components/ui/day-dial';
import { FlowListRow, FlowTopBar } from '@/components/ui/flow-primitives';
import { WeekdayPicker } from '@/components/ui/weekday-picker';
import { settleTiming } from '@/constants/motion';
import { AppColors, Fonts, Gutter, Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { formatRepeatDays } from '@/lib/alarm-schedule';
import { formatAlarmTime, readLocalAlarmStore, saveNewAlarm, waitForAlarmHydration } from '@/lib/alarms';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { FIRST_CHECKPOINT_TEMPLATES, FIRST_RUN_GRACE_SECONDS } from '@/lib/checkpoint-templates';
import {
  buildFirstAlarm,
  EMPTY_FIRST_SETUP,
  FUNNEL_STEP,
  getFirstReminder,
  getFullFormParams,
  getReminderDayLabel,
  resolveFirstSetup,
  toggleDay,
  withUpcomingRun,
  type FirstSetup,
  type FirstSetupDraft,
  type OnboardingStep,
} from '@/lib/first-setup-plan';
import { haptics } from '@/lib/haptics';
import {
  ensureNotificationPermissionsAsync,
  getNotificationPermissionState,
  NotificationPermissionState,
  openNotificationSettingsAsync,
  scheduleAlarmNotificationAsync,
} from '@/lib/notifications';
import { finishOnboarding, markOnboardingActive, markOnboardingSkipped, readOnboardingState } from '@/lib/onboarding';
import { readPendingCircleInvite } from '@/lib/social/pending-invite';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { useSocialSession } from '@/providers/social-session-provider';
import { Alarm, MAX_CHECKPOINT_NAME_LENGTH, UseCaseType } from '@/types/alarm';

/** How often the shown reminder time is checked against the clock. */
const CLOCK_CHECK_MS = 10_000;

const ROUTINES: { id: UseCaseType; title: string }[] = [
  ...FIRST_CHECKPOINT_TEMPLATES,
  { id: 'custom', title: 'Something else' },
];

const pageIn = FadeIn.duration(settleTiming.duration).easing(settleTiming.easing);
const fieldIn = FadeIn.duration(settleTiming.duration).easing(settleTiming.easing);
const fieldOut = FadeOut.duration(settleTiming.duration).easing(settleTiming.easing);
const makeRoom = LinearTransition.duration(settleTiming.duration).easing(settleTiming.easing);

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function readPermissionState() {
  return getNotificationPermissionState().catch(() => 'undetermined' as NotificationPermissionState);
}

/** Saved before asking about notifications, so nothing is lost if the app closes at the prompt. */
async function saveFirstCheckpoint(setup: FirstSetup, id: string) {
  // A load that started earlier would write back a list without this checkpoint.
  await waitForAlarmHydration();
  const { lifetimeAlarmCreations } = await readLocalAlarmStore();
  const alarm = buildFirstAlarm(setup, { id });
  await saveNewAlarm(alarm);

  await trackAnalyticsEvent('use_case_selected', { source: 'onboarding', useCaseType: alarm.useCaseType });
  await trackAnalyticsEvent('recurring_checkpoint_saved', {
    useCaseType: alarm.useCaseType,
    repeatSchedule: alarm.repeatSchedule,
    gracePeriodSeconds: alarm.gracePeriodSeconds,
    completionMethod: alarm.completionMethod,
    checklistItemCount: 0,
    creationCountBeforeSave: lifetimeAlarmCreations,
    source: 'new',
    socialMode: 'private',
  });

  return alarm;
}

async function readSavedAlarm(id: string) {
  return (await readLocalAlarmStore()).alarms.find((alarm) => alarm.id === id);
}

/**
 * Closing the notification prompt also makes the app reload its checkpoints, which sets this one's
 * reminders too. Both use the same notification ids, so nobody is reminded twice. Waiting for that
 * reload before writing, and looking again after, keeps it from putting back what it read earlier.
 */
async function setFirstReminders(saved: Alarm) {
  await waitForAlarmHydration();
  const alarm = withUpcomingRun((await readSavedAlarm(saved.id)) ?? saved);
  const scheduled = await scheduleAlarmNotificationAsync(alarm, { scheduledFor: alarm.scheduledFor });
  const remindedAlarm: Alarm = {
    ...alarm,
    updatedAt: undefined,
    notificationIds: scheduled.notificationIds,
    notificationRegistrations: scheduled.notificationRegistrations,
    notificationStrategyKey: scheduled.strategyKey,
    scheduledFor: scheduled.scheduledFor,
  };

  await saveNewAlarm(remindedAlarm);
  await waitForAlarmHydration();
  const stored = await readSavedAlarm(saved.id);

  if (stored?.scheduledFor !== scheduled.scheduledFor || !stored.notificationIds?.length) {
    await saveNewAlarm(remindedAlarm);
  }
}

export default function OnboardingScreen() {
  const { styles } = useOnboardingTheme();
  const { reduceMotion } = useMaterialPreferences();
  const { alert, confirm } = useAppDialog();
  const { configured, user } = useSocialSession();
  const router = useRouter();
  const [activeStep, setActiveStep] = useState<OnboardingStep>('welcome');
  const [hasChangedStep, setHasChangedStep] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [notificationState, setNotificationState] = useState<NotificationPermissionState>('undetermined');
  const [draft, setDraft] = useState<FirstSetupDraft>(EMPTY_FIRST_SETUP);
  const [now, setNow] = useState(() => new Date());
  const [isSaving, setIsSaving] = useState(false);
  const alarmIdRef = useRef<string | null>(null);
  // Set right away, unlike state, so a second tap can't save or open anything twice.
  const isBusyRef = useRef(false);
  const setup = resolveFirstSetup(draft, now);

  useEffect(() => {
    let isMounted = true;

    const beginOnboarding = async () => {
      const [onboardingState, permissionState] = await Promise.all([readOnboardingState(), readPermissionState()]);

      if (!isMounted) {
        return;
      }

      setActiveStep(onboardingState.currentStep);
      setNotificationState(permissionState);
      setIsReady(true);

      if (onboardingState.status === 'pending') {
        await markOnboardingActive(onboardingState.currentStep);
        await trackAnalyticsEvent('onboarding_started', { source: 'app_launch' });
      }
    };

    void beginOnboarding();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (isReady) {
      void trackAnalyticsEvent('setup_step_viewed', { step: FUNNEL_STEP[activeStep] });
    }
  }, [activeStep, isReady]);

  // The preview says "today" or "tomorrow", and "Something else" starts at the next full hour.
  useEffect(() => {
    const updateNow = () => {
      const next = new Date();
      setNow((current) => (Math.floor(current.getTime() / 60_000) === Math.floor(next.getTime() / 60_000) ? current : next));
    };
    const interval = setInterval(updateNow, CLOCK_CHECK_MS);
    const subscription = AppState.addEventListener('change', (nextState) => {
      // Closing the notification prompt counts too. The footer should hold still while saving.
      if (nextState === 'active' && !isBusyRef.current) {
        updateNow();
        void readPermissionState().then(setNotificationState);
      }
    });

    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, []);

  const goToStep = useCallback((step: OnboardingStep) => {
    Keyboard.dismiss();
    setHasChangedStep(true);
    setActiveStep(step);
    void markOnboardingActive(step);
  }, []);

  /** Runs one thing at a time. It stays busy when `task` returns true, because the screen is going away. */
  const runOnce = async (task: () => Promise<boolean>) => {
    if (isBusyRef.current) {
      return;
    }

    isBusyRef.current = true;

    try {
      isBusyRef.current = await task();
    } catch {
      isBusyRef.current = false;
    }
  };

  useFocusEffect(
    useCallback(() => {
      // Back from signing in or the full form.
      isBusyRef.current = false;

      if (activeStep !== 'setup') {
        return;
      }

      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!isBusyRef.current) {
          goToStep('welcome');
        }

        return true;
      });

      return () => subscription.remove();
    }, [activeStep, goToStep])
  );

  const handleGetStarted = () =>
    runOnce(async () => {
      // Someone who came from an invite goes to it first. Their first checkpoint can wait.
      if (await readPendingCircleInvite()) {
        await finishOnboarding({ isSignedIn: Boolean(user) });
        router.replace('/circles');
        return true;
      }

      goToStep('setup');
      return false;
    });

  const handleSignIn = () =>
    runOnce(async () => {
      router.push({ pathname: '/sync', params: { next: 'first-checkpoint' } });
      return true;
    });

  const handleSkip = () =>
    runOnce(async () => {
      await markOnboardingSkipped();
      router.replace((await readPendingCircleInvite()) ? '/circles' : '/');
      return true;
    });

  const handleMoreOptions = () =>
    runOnce(async () => {
      Keyboard.dismiss();
      router.push({ pathname: '/create', params: getFullFormParams(draft, now) });
      return true;
    });

  const handleSave = () =>
    runOnce(async () => {
      Keyboard.dismiss();
      setIsSaving(true);
      // Kept for another try, so a save that half worked is updated instead of repeated.
      alarmIdRef.current ??= `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      let alarm: Alarm;

      try {
        alarm = await saveFirstCheckpoint(setup, alarmIdRef.current);
      } catch (error) {
        await alert({
          title: 'Checkpoint not saved',
          description: getErrorMessage(error, 'Something went wrong on this phone. Try again.'),
          icon: 'alert-circle-outline',
          tone: 'warning',
        });
        setIsSaving(false);
        return false;
      }

      // Asked before the prompt, because afterwards a refusal looks the same as notifications being off already.
      const willAsk = (await readPermissionState()) === 'undetermined';
      let isAllowed = false;
      let reminderError: unknown = null;

      try {
        isAllowed = await ensureNotificationPermissionsAsync();

        if (isAllowed) {
          await setFirstReminders(alarm);
        }
      } catch (error) {
        reminderError = error ?? new Error();
      }

      // The checkpoint exists, so setup is done even if marking it fails. The next launch notices.
      await finishOnboarding({ isSignedIn: Boolean(user) }).catch(() => null);

      if (reminderError) {
        await alert({
          title: 'Saved, but the reminder isn’t set',
          description: getErrorMessage(reminderError, 'Open the checkpoint and save it again to set its reminder.'),
          icon: 'notifications-off-outline',
          tone: 'warning',
        });
      } else if (!isAllowed && willAsk) {
        const openSettings = await confirm({
          title: 'Saved, but reminders are off',
          description: 'Turn on notifications and we’ll remind you. Until then, open the app to check in.',
          confirmLabel: 'Open Settings',
          cancelLabel: 'Not now',
          icon: 'notifications-off-outline',
        });

        if (openSettings) {
          void openNotificationSettingsAsync().catch(() => null);
        }
      } else {
        haptics.success();
      }

      if (await readPendingCircleInvite()) {
        router.replace('/circles');
      } else {
        router.replace({ pathname: '/', params: { savedCheckpoint: alarm.id } });
      }

      return true;
    });

  if (!isReady) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="auto" />
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.safeArea}>
      <StatusBar style="auto" />
      <Animated.View
        entering={reduceMotion || !hasChangedStep ? undefined : pageIn}
        key={activeStep}
        style={styles.page}>
        {activeStep === 'welcome' ? (
          <WelcomeStep onNext={() => void handleGetStarted()} onSignIn={configured ? () => void handleSignIn() : undefined} />
        ) : (
          <SetupStep
            draft={draft}
            isSaving={isSaving}
            notificationState={notificationState}
            now={now}
            onBack={() => {
              if (!isBusyRef.current) {
                goToStep('welcome');
              }
            }}
            onChange={(change) => setDraft((current) => ({ ...current, ...change }))}
            onMoreOptions={() => void handleMoreOptions()}
            onSave={() => void handleSave()}
            onSkip={() => void handleSkip()}
            setup={setup}
          />
        )}
      </Animated.View>
    </View>
  );
}

const DEMO_CLEARED: DayDialEvent[] = [
  { id: 'demo-morning', alarmId: 'demo-morning', minutesOfDay: 7 * 60, status: 'completed' },
  { id: 'demo-evening', alarmId: 'demo-evening', minutesOfDay: 18 * 60, status: 'upcoming' },
];
const DEMO_WAITING: DayDialEvent[] = DEMO_CLEARED.map((event) => ({ ...event, status: 'upcoming' }));
const DEMO_BEFORE = new Date(2026, 0, 1, 3, 40);
const DEMO_DUE = new Date(2026, 0, 1, 7, 0);
const DEMO_SWEEP = { duration: 1800, easing: Easing.bezier(0.45, 0, 0.15, 1) };

/** The idea in one picture: the hand reaches a checkpoint, and its mark fills. Plays once. */
function DemoDial({ size }: { size: number }) {
  const { reduceMotion } = useMaterialPreferences();
  const [stage, setStage] = useState<'before' | 'due' | 'cleared'>('before');

  useEffect(() => {
    if (reduceMotion) return;
    const sweep = setTimeout(() => setStage('due'), 700);
    const clear = setTimeout(() => {
      setStage('cleared');
      haptics.selection();
    }, 700 + DEMO_SWEEP.duration);
    return () => {
      clearTimeout(sweep);
      clearTimeout(clear);
    };
  }, [reduceMotion]);

  const shown = reduceMotion ? 'cleared' : stage;
  return (
    <DayDial
      events={shown === 'cleared' ? DEMO_CLEARED : DEMO_WAITING}
      handSweep={DEMO_SWEEP}
      now={shown === 'before' ? DEMO_BEFORE : DEMO_DUE}
      size={size}
    />
  );
}

const MIN_DIAL_SPACE = 200;

function WelcomeStep({ onNext, onSignIn }: { onNext: () => void; onSignIn?: () => void }) {
  const { styles } = useOnboardingTheme();
  const { height, width } = useWindowDimensions();
  // The dial takes whatever the copy and buttons leave, so the first action is never below the fold.
  const [space, setSpace] = useState(height * 0.4);
  // Larger than the screen on purpose. It runs off the top and right, with the morning in view.
  const dialSize = Math.min(width * 1.36, Math.max(space, MIN_DIAL_SPACE) / 0.72, 760);
  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.welcome} showsVerticalScrollIndicator={false}>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          onLayout={({ nativeEvent }) => setSpace(nativeEvent.layout.height)}
          style={styles.welcomeDial}>
          <View style={{ bottom: 0, left: 0, position: 'absolute', width: dialSize }}>
            <DemoDial size={dialSize} />
          </View>
        </View>
        <View style={styles.welcomeCopy}>
          <Text style={styles.brand}>Checkpoint Alarm</Text>
          <Text accessibilityRole="header" maxFontSizeMultiplier={1.5} style={styles.title}>
            Don’t dismiss it.{'\n'}Check in.
          </Text>
          <Text style={styles.subtitle}>
            Pick a time. We remind you, and you have a few minutes to check in.
          </Text>
        </View>
        <View style={styles.actions}>
          <AppButton label="Get started" onPress={onNext} />
          {onSignIn ? <AppButton label="I already have an account" onPress={onSignIn} variant="ghost" /> : null}
          <Text style={styles.smallPrint}>
            No account needed. We collect anonymous usage and crash reports. You can turn that off in Settings.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const NOTIFICATION_HELPER: Record<NotificationPermissionState, string> = {
  undetermined: 'Next, allow notifications so we can remind you.',
  granted: '',
  provisional: 'Reminders arrive quietly. You can allow sound in Settings.',
  denied: 'Notifications are off, so we can’t remind you yet. You can still save.',
};

function SetupStep({
  draft,
  isSaving,
  notificationState,
  now,
  onBack,
  onChange,
  onMoreOptions,
  onSave,
  onSkip,
  setup,
}: {
  draft: FirstSetupDraft;
  isSaving: boolean;
  notificationState: NotificationPermissionState;
  now: Date;
  onBack: () => void;
  onChange: (change: Partial<FirstSetupDraft>) => void;
  onMoreOptions: () => void;
  onSave: () => void;
  onSkip: () => void;
  setup: FirstSetup;
}) {
  const { colors, styles } = useOnboardingTheme();
  const { reduceMotion } = useMaterialPreferences();
  const timeButton = useRef<ViewInstance>(null);
  const [isTimePickerVisible, setIsTimePickerVisible] = useState(false);
  const { hour, minute } = setup.time;
  const formattedTime = formatAlarmTime(hour, minute);
  const pickerValue = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute);
  const isNamed = draft.useCaseType === 'custom';

  const setTime = (time: Date) => onChange({ time: { hour: time.getHours(), minute: time.getMinutes() } });

  const openTimePicker = () => {
    Keyboard.dismiss();
    haptics.selection();

    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        mode: 'time',
        onChange: (event, selectedTime) => {
          if (event.type === 'set' && selectedTime) {
            setTime(selectedTime);
          }
        },
        value: pickerValue,
      });
      return;
    }

    setIsTimePickerVisible(true);
  };

  return (
    <AppScreen
      contentStyle={styles.setup}
      footer={
        <View style={styles.setupFooter}>
          <AppButton disabled={isSaving} label={isSaving ? 'Saving…' : 'Save checkpoint'} onPress={onSave} />
          <Text style={styles.helper}>{NOTIFICATION_HELPER[notificationState]}</Text>
        </View>
      }
      keyboardAware
      scrollProps={{ keyboardDismissMode: Platform.OS === 'ios' ? 'interactive' : 'on-drag' }}>
      <FlowTopBar
        leftAccessibilityLabel="Back to welcome"
        leftIcon="chevron-back"
        onLeftPress={onBack}
        onRightPress={onSkip}
        rightAccessibilityLabel="Skip setup"
        rightLabel="Skip"
        title="First checkpoint"
      />

      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>What’s it for?</Text>
        <View style={styles.chips}>
          {ROUTINES.map((routine) => (
            <ChoiceChip
              key={routine.id}
              label={routine.title}
              onPress={() => {
                Keyboard.dismiss();
                onChange({ useCaseType: routine.id });
              }}
              selected={routine.id === draft.useCaseType}
            />
          ))}
        </View>
      </View>

      {isNamed ? (
        <Animated.View entering={reduceMotion ? undefined : fieldIn} exiting={reduceMotion ? undefined : fieldOut}>
          <AppInput
            autoCapitalize="sentences"
            defaultValue={draft.name}
            label="Name"
            maxLength={MAX_CHECKPOINT_NAME_LENGTH}
            onChangeText={(name) => onChange({ name })}
            placeholder="Vitamins, call Mum…"
            returnKeyType="done"
          />
        </Animated.View>
      ) : null}

      <Animated.View layout={reduceMotion ? undefined : makeRoom} style={styles.schedule}>
        <Pressable
          accessibilityHint="Opens the time picker"
          accessibilityLabel={`Time, ${formattedTime}`}
          accessibilityRole="button"
          onPress={openTimePicker}
          ref={timeButton}
          style={({ pressed }) => [styles.timeButton, pressed && styles.pressed]}>
          <RollingClock color={colors.text} kerned maxFontScale={1.1} size={formattedTime.length > 5 ? 84 : 92}>
            {formattedTime}
          </RollingClock>
          <TimeGlyph minutes={hour * 60 + minute} size={62} />
        </Pressable>

        <View style={styles.section}>
          <View style={styles.daysHeader}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>Days</Text>
            <Text style={styles.daysValue}>{formatRepeatDays(setup.days)}</Text>
          </View>
          <WeekdayPicker
            days={setup.days}
            onToggle={(day) => {
              Keyboard.dismiss();
              onChange({ days: toggleDay(setup.days, day) });
            }}
          />
        </View>

        <Text accessibilityLiveRegion="polite" style={styles.preview}>
          First reminder {getReminderDayLabel(getFirstReminder(setup, now), now)} at {formattedTime}. Then you have{' '}
          {FIRST_RUN_GRACE_SECONDS / 60} minutes to check in.
        </Text>

        <FlowListRow
          description="Scan a code, add a checklist or pick a sound"
          grouped
          onPress={onMoreOptions}
          title="More options"
        />
      </Animated.View>

      {Platform.OS === 'android' ? null : (
        <DateTimeSheet
          confirmLabel="Set time"
          mode="time"
          onClose={() => setIsTimePickerVisible(false)}
          onConfirm={(time) => {
            setIsTimePickerVisible(false);
            setTime(time);
          }}
          returnFocusRef={timeButton}
          title="Time"
          value={pickerValue}
          visible={isTimePickerVisible}
        />
      )}
    </AppScreen>
  );
}

const createStyles = (colors: AppColors, setupGap: number) => StyleSheet.create({
  safeArea: {
    backgroundColor: colors.canvas,
    flex: 1,
  },
  page: {
    flex: 1,
  },
  welcome: {
    alignSelf: 'center',
    flexGrow: 1,
    gap: Spacing.lg,
    justifyContent: 'space-between',
    maxWidth: 560,
    paddingBottom: Spacing.md,
    paddingHorizontal: Gutter,
    width: '100%',
  },
  welcomeDial: {
    flexGrow: 1,
    minHeight: MIN_DIAL_SPACE,
  },
  welcomeCopy: {
    gap: Spacing.md,
  },
  brand: {
    ...TextPresets.label,
    color: colors.textSoft,
    fontSize: 15,
  },
  title: {
    color: colors.text,
    fontFamily: Fonts.sans,
    fontSize: 44,
    fontWeight: '600',
    letterSpacing: -1.6,
    lineHeight: 47,
  },
  subtitle: {
    ...TextPresets.body,
    color: colors.textSoft,
    fontSize: 17,
    lineHeight: 24,
    maxWidth: 420,
  },
  actions: {
    gap: Spacing.sm,
  },
  smallPrint: {
    ...TextPresets.body,
    color: colors.textSoft,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  setup: {
    gap: setupGap,
    paddingBottom: Spacing.sm,
    paddingTop: Spacing.sm,
  },
  schedule: {
    gap: setupGap,
  },
  section: {
    gap: Spacing.sm,
  },
  sectionTitle: {
    ...TextPresets.label,
    color: colors.text,
    fontSize: 15,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  timeButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
    minHeight: 88,
  },
  daysHeader: {
    alignItems: 'baseline',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    justifyContent: 'space-between',
  },
  daysValue: {
    ...TextPresets.body,
    color: colors.textSoft,
    fontSize: 15,
    lineHeight: 20,
  },
  preview: {
    ...TabularType,
    color: colors.textSoft,
    fontSize: 15,
    lineHeight: 20,
  },
  setupFooter: {
    gap: Spacing.md,
  },
  helper: {
    ...TextPresets.body,
    color: colors.textSoft,
    fontSize: 14,
    lineHeight: 19,
    // Keeps its line when there is nothing to say, so the button never moves.
    minHeight: 19,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});

const onboardingStyles = {
  regular: {
    light: createStyles(getAppColors('light'), Spacing.xl),
    dark: createStyles(getAppColors('dark'), Spacing.xl),
  },
  short: {
    light: createStyles(getAppColors('light'), Spacing.md),
    dark: createStyles(getAppColors('dark'), Spacing.md),
  },
};

function useOnboardingTheme() {
  const scheme = useColorScheme() ?? 'light';
  // Short phones get tighter sections, so everything fits above the button.
  const isShort = useWindowDimensions().height < 700;
  return { styles: onboardingStyles[isShort ? 'short' : 'regular'][scheme], colors: getAppColors(scheme) };
}
