import { AppButton } from '@/components/ui/app-button';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { ClockText } from '@/components/ui/clock-text';
import { Ionicons } from '@expo/vector-icons';
import { useCameraPermissions } from 'expo-camera';
import { DayDial, DayDialEvent } from '@/components/ui/day-dial';
import { Plot, PlotStatus } from '@/components/ui/plot';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AppState,
  Linking,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { revealTiming } from '@/constants/motion';
import { AppColors, Fonts, Gutter, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { trackAnalyticsEvent } from '@/lib/analytics';
import {
  ExactAlarmAccessState,
  getExactAlarmAccessState,
  openExactAlarmSettingsAsync,
} from '@/lib/exact-alarm-access';
import { haptics } from '@/lib/haptics';
import {
  getNotificationPermissionState,
  isNotificationPermissionEnabled,
  NotificationPermissionState,
  openNotificationSettingsAsync,
} from '@/lib/notifications';
import {
  markOnboardingActive,
  markOnboardingCompleted,
  markOnboardingReturningFromSettings,
  OnboardingStep,
  readOnboardingState,
} from '@/lib/onboarding';
import { readPendingCircleInvite } from '@/lib/social/pending-invite';

type CameraPermissionState = 'granted' | 'denied' | 'undetermined';

const STEPS: OnboardingStep[] = ['welcome', 'how', 'permissions'];
const STEP_LABELS: Record<OnboardingStep, string> = {
  welcome: 'Welcome',
  how: 'How it works',
  permissions: 'Permissions',
};
const HOW_STEP_STAGGER_MS = 70;


const HOW_STEPS = [
  {
    number: '1',
    title: 'Set a time',
    description: 'Choose when. You get a reminder, and a window to check in.',
  },
  {
    number: '2',
    title: 'Do the thing',
    description: 'Get up, head out, or start. Tick off a checklist if you made one.',
  },
  {
    number: '3',
    title: 'Check in',
    description: 'Confirm in the app. For a stricter check, scan a code you put somewhere.',
  },
] as const;

function getStepIndex(step: OnboardingStep) {
  return STEPS.indexOf(step);
}

export default function OnboardingScreen() {
  const { styles } = useOnboardingTheme();
  const { reduceMotion } = useMaterialPreferences();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const pagerRef = useRef<ScrollViewInstance | null>(null);
  const onboardingTrackedRef = useRef(false);
  const activeStepRef = useRef<OnboardingStep>('welcome');
  const programmaticScrollTargetRef = useRef<OnboardingStep | null>(null);
  const programmaticScrollClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeStep, setActiveStep] = useState<OnboardingStep>('welcome');
  const [isOnboardingReady, setIsOnboardingReady] = useState(false);
  const [notificationState, setNotificationState] = useState<NotificationPermissionState>('undetermined');
  const [exactAlarmState, setExactAlarmState] = useState<ExactAlarmAccessState>('unsupported');
  const [cameraPermission, , getCameraPermission] = useCameraPermissions();
  const cameraState: CameraPermissionState = cameraPermission?.granted
    ? 'granted'
    : cameraPermission?.canAskAgain === false
      ? 'denied'
      : 'undetermined';
  const isNotificationEnabled = isNotificationPermissionEnabled(notificationState);
  const isCameraEnabled = cameraState === 'granted';
  const prevNotificationEnabledRef = useRef<boolean | null>(null);
  const prevCameraEnabledRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (!isOnboardingReady) {
      return;
    }

    if (prevNotificationEnabledRef.current === false && isNotificationEnabled) {
      haptics.success();
    }

    prevNotificationEnabledRef.current = isNotificationEnabled;
  }, [isNotificationEnabled, isOnboardingReady]);

  useEffect(() => {
    if (!isOnboardingReady || cameraPermission === null) {
      return;
    }

    if (prevCameraEnabledRef.current === false && isCameraEnabled) {
      haptics.success();
    }

    prevCameraEnabledRef.current = isCameraEnabled;
  }, [cameraPermission, isCameraEnabled, isOnboardingReady]);

  const refreshNotificationPermission = useCallback(async () => {
    const [permissionState, exactState] = await Promise.all([
      getNotificationPermissionState().catch(() => 'undetermined' as NotificationPermissionState),
      getExactAlarmAccessState().catch(() => 'unsupported' as const),
    ]);
    setNotificationState(permissionState);
    setExactAlarmState(exactState);
    return permissionState;
  }, []);

  const refreshCameraPermission = useCallback(async () => {
    const permissionState = await getCameraPermission().catch(() => null);
    return permissionState?.granted
      ? 'granted'
      : permissionState?.canAskAgain === false
        ? 'denied'
        : 'undetermined';
  }, [getCameraPermission]);

  const scrollPagerToStep = useCallback(
    (step: OnboardingStep, animated: boolean) => {
      pagerRef.current?.scrollTo({ animated: animated && !reduceMotion, x: getStepIndex(step) * width });
    },
    [reduceMotion, width]
  );

  const restorePagerPosition = useCallback(() => {
    if (!isOnboardingReady) {
      return;
    }

    const step = activeStepRef.current;
    scrollPagerToStep(step, false);
    requestAnimationFrame(() => scrollPagerToStep(step, false));
  }, [isOnboardingReady, scrollPagerToStep]);

  const clearProgrammaticScrollTarget = useCallback(() => {
    if (programmaticScrollClearTimerRef.current) {
      clearTimeout(programmaticScrollClearTimerRef.current);
      programmaticScrollClearTimerRef.current = null;
    }

    programmaticScrollTargetRef.current = null;
  }, []);

  useEffect(() => {
    activeStepRef.current = activeStep;
  }, [activeStep]);

  useEffect(() => {
    if (isOnboardingReady) {
      void trackAnalyticsEvent('setup_step_viewed', { step: activeStep });
    }
  }, [activeStep, isOnboardingReady]);

  useEffect(() => clearProgrammaticScrollTarget, [clearProgrammaticScrollTarget]);

  useEffect(() => {
    let isMounted = true;

    const beginOnboarding = async () => {
      const [onboardingState, permissionState, exactState] = await Promise.all([
        readOnboardingState(),
        getNotificationPermissionState().catch(() => 'undetermined' as NotificationPermissionState),
        getExactAlarmAccessState().catch(() => 'unsupported' as const),
      ]);

      if (!isMounted) {
        return;
      }

      const restoredStep =
        onboardingState.status === 'active' && onboardingState.returnToPermissionsAfterSettings
          ? 'permissions'
          : onboardingState.currentStep;

      activeStepRef.current = restoredStep;
      setActiveStep(restoredStep);
      setNotificationState(permissionState);
      setExactAlarmState(exactState);
      setIsOnboardingReady(true);

      if (onboardingState.returnToPermissionsAfterSettings) {
        await markOnboardingActive(restoredStep);
      }

      if (
        onboardingTrackedRef.current ||
        onboardingState.status === 'active' ||
        onboardingState.status === 'completed' ||
        onboardingState.status === 'skipped'
      ) {
        return;
      }

      onboardingTrackedRef.current = true;
      await markOnboardingActive(restoredStep);
      await trackAnalyticsEvent('onboarding_started', { source: 'app_launch' });
    };

    void beginOnboarding();

    return () => {
      isMounted = false;
    };
  }, []);

  useLayoutEffect(() => {
    restorePagerPosition();
  }, [restorePagerPosition]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void refreshNotificationPermission();
        void refreshCameraPermission();
      }
    });

    return () => {
      subscription.remove();
    };
  }, [refreshCameraPermission, refreshNotificationPermission]);

  const persistOnboardingStep = useCallback((step: OnboardingStep) => {
    activeStepRef.current = step;
    setActiveStep(step);
    void markOnboardingActive(step);
  }, []);

  const navigateToStep = useCallback((step: OnboardingStep) => {
    if (step !== activeStepRef.current) {
      haptics.selection();
    }
    clearProgrammaticScrollTarget();
    programmaticScrollTargetRef.current = step;
    programmaticScrollClearTimerRef.current = setTimeout(() => {
      if (programmaticScrollTargetRef.current === step) {
        programmaticScrollTargetRef.current = null;
      }
    }, 1000);
    persistOnboardingStep(step);
    scrollPagerToStep(step, true);
  }, [clearProgrammaticScrollTarget, persistOnboardingStep, scrollPagerToStep]);

  const handlePagerScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const nextIndex = Math.max(0, Math.min(STEPS.length - 1, Math.round(event.nativeEvent.contentOffset.x / width)));
      const nextStep = STEPS[nextIndex];

      if (programmaticScrollTargetRef.current) {
        if (nextStep === programmaticScrollTargetRef.current) {
          clearProgrammaticScrollTarget();
        }

        return;
      }

      if (nextStep && nextStep !== activeStepRef.current) {
        haptics.selection();
        persistOnboardingStep(nextStep);
      }
    },
    [clearProgrammaticScrollTarget, persistOnboardingStep, width]
  );

  /** Someone who came from an invite goes to it first; the practice checkpoint can wait. */
  const openPendingInvite = async () => {
    if (!(await readPendingCircleInvite())) {
      return false;
    }

    router.replace('/circles');
    return true;
  };

  const handleContinueLocally = async () => {
    haptics.success();
    await markOnboardingCompleted();
    await trackAnalyticsEvent('onboarding_completed', {
      cameraPermission: cameraState,
      mode: 'local',
      notificationPermission: notificationState,
    });

    if (await openPendingInvite()) {
      return;
    }

    router.replace({
      pathname: '/create',
      params: {
        onboardingMode: 'convert_demo',
      },
    });
  };

  const handleOptionalSignIn = async () => {
    haptics.success();
    await markOnboardingCompleted();
    await trackAnalyticsEvent('onboarding_completed', {
      cameraPermission: cameraState,
      mode: 'optional_sign_in',
      notificationPermission: notificationState,
    });

    if (await openPendingInvite()) {
      return;
    }

    router.replace({
      pathname: '/sync',
      params: {
        next: 'first-checkpoint',
      },
    });
  };

  const handleOpenNotificationSettings = async () => {
    haptics.selection();
    await markOnboardingReturningFromSettings();
    await openNotificationSettingsAsync().catch(() => null);
  };

  const handleOpenExactAlarmSettings = async () => {
    haptics.selection();
    await markOnboardingReturningFromSettings();
    await openExactAlarmSettingsAsync().catch(() => false);
  };

  const handleOpenCameraSettings = async () => {
    haptics.selection();
    await markOnboardingReturningFromSettings();
    await Linking.openSettings().catch(() => null);
  };

  if (!isOnboardingReady) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar style="auto" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="auto" />
      <ScrollView
        bounces={false}
        contentContainerStyle={styles.pagerContent}
        horizontal
        keyboardShouldPersistTaps="handled"
        onLayout={restorePagerPosition}
        onMomentumScrollEnd={handlePagerScrollEnd}
        pagingEnabled
        ref={pagerRef}
        showsHorizontalScrollIndicator={false}>
        <View style={{ width }} accessibilityElementsHidden={activeStep !== 'welcome'}
          importantForAccessibility={activeStep === 'welcome' ? 'auto' : 'no-hide-descendants'}>
          <WelcomeStep
            width={width}
            onNext={() => navigateToStep('how')}
            onSkipIntro={() => navigateToStep('permissions')}
          />
        </View>
        <View style={{ width }} accessibilityElementsHidden={activeStep !== 'how'}
          importantForAccessibility={activeStep === 'how' ? 'auto' : 'no-hide-descendants'}>
          <HowItWorksStep
            isActive={activeStep === 'how'}
            onNext={() => navigateToStep('permissions')}
            width={width}
          />
        </View>
        <View style={{ width }} accessibilityElementsHidden={activeStep !== 'permissions'}
          importantForAccessibility={activeStep === 'permissions' ? 'auto' : 'no-hide-descendants'}>
          <PermissionsStep
            cameraState={cameraState}
            exactAlarmState={exactAlarmState}
            notificationState={notificationState}
            onContinueLocally={() => void handleContinueLocally()}
            onOptionalSignIn={() => void handleOptionalSignIn()}
            onOpenCameraSettings={() => void handleOpenCameraSettings()}
            onOpenNotificationSettings={() => void handleOpenNotificationSettings()}
            onOpenExactAlarmSettings={() => void handleOpenExactAlarmSettings()}
            width={width}
          />
        </View>
      </ScrollView>
      <View style={styles.progressFooter}>
        <PaginationDots activeStep={activeStep} onSelectStep={navigateToStep} />
      </View>
    </SafeAreaView>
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

function WelcomeStep({ onNext, onSkipIntro, width }: { onNext: () => void; onSkipIntro: () => void; width: number }) {
  const { styles } = useOnboardingTheme();
  const { height } = useWindowDimensions();
  // The dial takes whatever the copy and buttons leave, so the first action is never below the fold.
  const [space, setSpace] = useState(height * 0.4);
  // Larger than the screen on purpose. It runs off the top and right, with the morning in view.
  const dialSize = Math.min(width * 1.36, Math.max(space, MIN_DIAL_SPACE) / 0.72, 760);
  return (
    <ScrollView style={{ width }} contentContainerStyle={[styles.screen, styles.welcome]} showsVerticalScrollIndicator={false}>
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
        <Text accessibilityRole="header" maxFontSizeMultiplier={1.5} style={[styles.title, styles.welcomeTitle]}>
          Don’t dismiss it.{'\n'}Check in.
        </Text>
        <Text style={styles.subtitle}>
          Set a time to check in. For extra accountability, choose a code to scan when you get there.
        </Text>
      </View>
      <View style={styles.actions}>
        <OnboardingButton label="Get started" onPress={onNext} />
        <OnboardingButton label="Skip" onPress={onSkipIntro} variant="ghost" />
      </View>
    </ScrollView>
  );
}

function HowItWorksStep({
  isActive,
  onNext,
  width,
}: {
  isActive: boolean;
  onNext: () => void;
  width: number;
}) {
  const { styles } = useOnboardingTheme();
  return (
    <ScrollView style={{ width }} contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false}>
      <Header title="How it works" description="Three steps, every time." />

      <View style={styles.howList}>
        {HOW_STEPS.map((step, index) => (
          <HowStepCard index={index} isActive={isActive} key={step.number} step={step} />
        ))}
      </View>

      <View style={styles.circles}>
        <Text style={styles.rowTitle}>Optional: bring a friend</Text>
        <Text style={styles.rowDescription}>
          People in your circle can cheer you on, or nudge you after a miss.
        </Text>
      </View>

      <View style={styles.actions}>
        <OnboardingButton label="Continue" onPress={onNext} />
      </View>
    </ScrollView>
  );
}

function HowStepCard({
  index,
  isActive,
  step,
}: {
  index: number;
  isActive: boolean;
  step: (typeof HOW_STEPS)[number];
}) {
  const { styles, colors } = useOnboardingTheme();
  const { reduceMotion } = useMaterialPreferences();
  const entrance = useSharedValue(reduceMotion ? 1 : 0);
  const hasEnteredRef = useRef(reduceMotion);

  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(entrance);
      hasEnteredRef.current = true;
      entrance.set(1);
      return;
    }

    if (!isActive || hasEnteredRef.current) {
      return;
    }

    hasEnteredRef.current = true;
    entrance.set(withDelay(index * HOW_STEP_STAGGER_MS, withTiming(1, revealTiming)));

    return () => cancelAnimation(entrance);
  }, [entrance, index, isActive, reduceMotion]);

  const cardStyle = useAnimatedStyle(() => ({
    opacity: entrance.get(),
    transform: [{ translateY: (1 - entrance.get()) * 10 }],
  }));

  return (
    <Animated.View style={[styles.howRow, cardStyle]}>
      <View style={styles.howNumber}>
        <ClockText color={colors.text} maxFontSizeMultiplier={1.3} size={56} weight="light">
          {step.number}
        </ClockText>
      </View>
      <View style={styles.rowCopy}>
        <Text style={styles.rowTitle}>{step.title}</Text>
        <Text style={styles.rowDescription}>{step.description}</Text>
      </View>
    </Animated.View>
  );
}

function PermissionsStep({
  cameraState,
  exactAlarmState,
  notificationState,
  onContinueLocally,
  onOptionalSignIn,
  onOpenCameraSettings,
  onOpenNotificationSettings,
  onOpenExactAlarmSettings,
  width,
}: {
  cameraState: CameraPermissionState;
  exactAlarmState: ExactAlarmAccessState;
  notificationState: NotificationPermissionState;
  onContinueLocally: () => void;
  onOptionalSignIn: () => void;
  onOpenCameraSettings: () => void;
  onOpenNotificationSettings: () => void;
  onOpenExactAlarmSettings: () => void;
  width: number;
}) {
  const { styles, colors } = useOnboardingTheme();
  const isNotificationEnabled = isNotificationPermissionEnabled(notificationState);
  const isCameraEnabled = cameraState === 'granted';
  const notificationDenied = notificationState === 'denied';
  const cameraDenied = cameraState === 'denied';
  const exactTimingUnavailable = Platform.OS === 'android' && exactAlarmState === 'inexact';
  const notificationBadge = notificationState === 'provisional' ? 'Quiet' : isNotificationEnabled
      ? 'Ready'
      : notificationDenied
        ? 'Blocked'
        : 'When you save';
  const cameraBadge = isCameraEnabled ? 'Ready' : cameraDenied ? 'Blocked' : 'When you scan';

  return (
    <ScrollView style={{ width }} contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false}>
      <Header
        title={
          <>
            Your reminders,{'\n'}your choice.
          </>
        }
        description="Start without an account. We only ask for access when you need it."
      />

      <View style={styles.permissionList}>
        <PermissionRow
          badge={notificationBadge}
          badgeTone={notificationDenied ? 'danger' : isNotificationEnabled ? 'success' : 'warning'}
          description={
            notificationDenied
              ? 'Blocked in system settings. Open Settings before a reminder can go live.'
              : notificationState === 'provisional'
                ? 'Alerts arrive quietly. Open Settings to enable sound.'
                : isNotificationEnabled
                ? 'Reminders can open the app when it is time to check in.'
                : "We’ll ask when you save your first checkpoint."
          }
          onPress={notificationDenied || notificationState === 'provisional' ? onOpenNotificationSettings : undefined}
          title="Notifications"
        />
        {Platform.OS === 'android' && exactAlarmState !== 'unsupported' ? (
          <PermissionRow
            badge={exactTimingUnavailable ? 'Off' : 'Allowed'}
            badgeTone={exactTimingUnavailable ? 'warning' : 'success'}
            description={exactTimingUnavailable ? 'Reminders may arrive late. Tap to fix timing in Settings.' : 'Android allows precise reminder timing.'}
            onPress={exactTimingUnavailable ? onOpenExactAlarmSettings : undefined}
            title="Exact timing"
          />
        ) : null}
        <PermissionRow
          badge={cameraBadge}
          badgeTone={cameraDenied ? 'danger' : isCameraEnabled ? 'success' : 'warning'}
          description={
            cameraDenied
              ? 'Blocked in system settings. Open Settings before linking a proof code.'
              : isCameraEnabled
                ? 'Camera access is ready for scans.'
                : "Only needed if you choose to scan a code. We’ll ask then."
          }
          onPress={cameraDenied ? onOpenCameraSettings : undefined}
          title="Camera access"
        />
        <View style={styles.permissionRow}>
          <View style={styles.rowPlot}>
            <Plot size={22} status="cleared" />
          </View>
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle}>Saved on this device</Text>
            <Text style={styles.rowDescription}>
              Your checkpoints stay on your device. You can sync later if you choose. We only collect anonymous
              usage and crash reports, and you can turn that off in Settings.
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.actions}>
        <OnboardingButton
          label="Create first checkpoint"
          onPress={onContinueLocally}
        />
        <OnboardingButton
          label="Sign in before setup"
          onPress={onOptionalSignIn}
          variant="secondary"
        />
        {notificationDenied || cameraDenied ? (
          <View style={styles.controlNote}>
            <Ionicons color={colors.warning} name="information-circle-outline" size={18} />
            <Text style={styles.controlText}>
              A permission is blocked in system settings. You can fix it now, or continue and enable it when setup
              asks.
            </Text>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

function Header({
  description,
  title,
}: {
  description: string;
  title: ReactNode;
}) {
  const { styles } = useOnboardingTheme();
  return (
    <View style={styles.header}>
      <Text accessibilityRole="header" maxFontSizeMultiplier={1.6} style={styles.title}>{title}</Text>
      <Text style={styles.subtitle}>{description}</Text>
    </View>
  );
}

const PERMISSION_PLOT: Record<'success' | 'warning' | 'danger', PlotStatus> = {
  danger: 'missed',
  success: 'cleared',
  warning: 'upcoming',
};

function PermissionRow({
  badge,
  badgeTone,
  description,
  onPress,
  title,
}: {
  badge: string;
  badgeTone: 'success' | 'warning' | 'danger';
  description: string;
  onPress?: () => void;
  title: string;
}) {
  const { styles, colors } = useOnboardingTheme();
  return (
    <Pressable
      accessibilityLabel={`${title}. ${badge}. ${description}`}
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.permissionRow, pressed ? styles.pressed : null]}>
      <View style={styles.rowPlot}>
        <Plot size={22} status={PERMISSION_PLOT[badgeTone]} />
      </View>
      <View style={styles.rowCopy}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={[styles.badgeText, badgeTone === 'danger' && { color: colors.danger }]}>{badge}</Text>
        <Text style={styles.rowDescription}>{description}</Text>
      </View>
      {onPress ? <Ionicons color={colors.textSoft} name="chevron-forward" size={18} /> : null}
    </Pressable>
  );
}

function OnboardingButton({ label, onPress, variant = 'primary' }: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  return <AppButton haptic={false} label={label} onPress={onPress} variant={variant} />;
}

/** Progress as indices on a dial: filled once you have reached the page. */
function PaginationDots({
  activeStep,
  onSelectStep,
}: {
  activeStep: OnboardingStep;
  onSelectStep: (step: OnboardingStep) => void;
}) {
  const { styles } = useOnboardingTheme();
  const activeStepIndex = getStepIndex(activeStep);

  return (
    <View
      accessibilityLabel={`Onboarding step ${activeStepIndex + 1} of ${STEPS.length}`}
      accessibilityRole="tablist"
      style={styles.dots}>
      {STEPS.map((step, index) => (
        <Pressable
          accessibilityLabel={`Step ${index + 1}: ${STEP_LABELS[step]}`}
          accessibilityRole="tab"
          accessibilityState={{ selected: index === activeStepIndex }}
          hitSlop={{ bottom: 6, top: 6 }}
          key={step}
          onPress={() => onSelectStep(step)}
          style={styles.dotSlot}>
          <Plot size={14} status={index <= activeStepIndex ? 'cleared' : 'idle'} />
        </Pressable>
      ))}
    </View>
  );
}

const createStyles = (colors: AppColors, rowPadding: number, headerPadding: number) => StyleSheet.create({
  safeArea: {
    backgroundColor: colors.canvas,
    flex: 1,
  },
  pagerContent: {
    flexGrow: 1,
  },
  screen: {
    alignSelf: 'center',
    flexGrow: 1,
    gap: Spacing.xl,
    justifyContent: 'space-between',
    maxWidth: 560,
    paddingBottom: Spacing.md,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xl,
    width: '100%',
  },
  welcome: {
    gap: Spacing.lg,
    paddingTop: 0,
  },
  welcomeDial: {
    flexGrow: 1,
    minHeight: MIN_DIAL_SPACE,
  },
  welcomeCopy: {
    gap: Spacing.md,
  },
  welcomeTitle: {
    fontSize: 44,
    letterSpacing: -1.6,
    lineHeight: 47,
  },
  brand: {
    ...TextPresets.label,
    color: colors.textSoft,
    fontSize: 15,
  },
  header: {
    gap: Spacing.md,
    paddingTop: headerPadding,
  },
  title: {
    color: colors.text,
    fontFamily: Fonts.sans,
    fontSize: 36,
    fontWeight: '600',
    letterSpacing: -1.2,
    lineHeight: 40,
  },
  subtitle: {
    ...TextPresets.body,
    color: colors.textSoft,
    fontSize: 17,
    lineHeight: 24,
    maxWidth: 420,
  },
  howList: {},
  howRow: {
    alignItems: 'center',
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.lg,
    paddingVertical: rowPadding,
  },
  howNumber: {
    // A fixed box: the clock pulls a leading 1 to the margin, which would drag the copy with it.
    width: 48,
  },
  rowCopy: {
    flex: 1,
    gap: 3,
    minWidth: 0,
  },
  rowTitle: {
    color: colors.text,
    flexShrink: 1,
    fontFamily: Fonts.sans,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  rowDescription: {
    ...TextPresets.body,
    color: colors.textSoft,
    fontSize: 15,
    lineHeight: 21,
  },
  circles: {
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 3,
    paddingTop: Spacing.lg,
  },
  permissionList: {},
  permissionRow: {
    alignItems: 'flex-start',
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.lg,
    paddingVertical: rowPadding,
  },
  rowPlot: {
    alignItems: 'center',
    width: 18,
  },
  badgeText: {
    ...TextPresets.label,
    color: colors.text,
    fontSize: 15,
    fontWeight: '500',
  },
  actions: {
    gap: Spacing.sm,
  },
  controlNote: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingTop: Spacing.xs,
  },
  controlText: {
    ...TextPresets.body,
    color: colors.text,
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.7,
  },
  progressFooter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dots: {
    flexDirection: 'row',
  },
  dotSlot: {
    alignItems: 'center',
    height: 44,
    justifyContent: 'center',
    width: 32,
  },
});

const onboardingStyles = {
  regular: {
    light: createStyles(getAppColors('light'), Spacing.lg, Spacing.xl),
    dark: createStyles(getAppColors('dark'), Spacing.lg, Spacing.xl),
  },
  short: {
    light: createStyles(getAppColors('light'), Spacing.sm + 2, 0),
    dark: createStyles(getAppColors('dark'), Spacing.sm + 2, 0),
  },
};

function useOnboardingTheme() {
  const scheme = useColorScheme() ?? 'light';
  // Short phones get tighter rows, so the button under them is not cut in half.
  const isShort = useWindowDimensions().height < 700;
  return { styles: onboardingStyles[isShort ? 'short' : 'regular'][scheme], colors: getAppColors(scheme) };
}
