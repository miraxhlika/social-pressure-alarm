import { AppButton } from '@/components/ui/app-button';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { GlassBackdrop, GlassMaterial, GlassSurface } from '@/components/ui/glass-surface';
import { Ionicons } from '@expo/vector-icons';
import { useCameraPermissions } from 'expo-camera';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AppState,
  I18nManager,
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
} from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { dockSpring, revealTiming } from '@/constants/motion';
import { AppColors, Colors, Fonts, Radius, Spacing, getAppColors, withAlpha } from '@/constants/theme';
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
const STEP_SLOT_WIDTH = 24;
const STEP_GAP = 8;
const STEP_STRIDE = STEP_SLOT_WIDTH + STEP_GAP;
const HOW_STEP_STAGGER_MS = 70;
const ONBOARDING_HERO_IMAGE = require('../assets/Onboarding_Screen.png');

const HOW_STEPS = [
  {
    icon: 'calendar-outline',
    number: '1',
    title: 'Schedule checkpoint',
    description: "Set when you'll check in. We'll remind you.",
  },
  {
    icon: 'location-outline',
    number: '2',
    title: 'Do the thing',
    description: 'Get up, head out, or start. Tick off a checklist if you made one.',
  },
  {
    icon: 'qr-code-outline',
    number: '3',
    title: 'Check in',
    description: 'Confirm in the app, or scan a code you placed somewhere for a stricter check.',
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
  const pagerRef = useRef<ScrollView | null>(null);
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
        <GlassBackdrop />
        <StatusBar style="auto" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <GlassBackdrop />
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
        <WelcomeStep
          width={width}
          onNext={() => navigateToStep('how')}
          onSkipIntro={() => navigateToStep('permissions')}
        />
        <HowItWorksStep
          isActive={activeStep === 'how'}
          onNext={() => navigateToStep('permissions')}
          width={width}
        />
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
      </ScrollView>
      <View style={styles.progressFooter}>
        <PaginationDots activeStep={activeStep} onSelectStep={navigateToStep} />
      </View>
    </SafeAreaView>
  );
}

function WelcomeStep({ onNext, onSkipIntro, width }: { onNext: () => void; onSkipIntro: () => void; width: number }) {
  const { styles, colors } = useOnboardingTheme();
  const { height: windowHeight } = useWindowDimensions();
  // On short phones (iPhone SE) the width-driven art pushes "Skip intro" below the fold; size it by height there.
  const compactArtStyle =
    windowHeight < 700 ? { height: Math.round(windowHeight * 0.33), width: undefined } : null;
  return (
    <ScrollView style={{ width }} contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false}>
      <View style={styles.wordmark}>
        <Ionicons color={colors.primary} name="alarm-outline" size={18} />
        <Text style={styles.brand}>Checkpoint Alarm</Text>
      </View>
      <Header
        title={
          <>
            Don’t dismiss it.{'\n'}Check in.
          </>
        }
        description="Reminders that ask you to check in, with an optional code to scan when you need it stricter."
      />

      <View style={[styles.heroArt, compactArtStyle]}>
        <GlassMaterial tone="primary" radius={Radius.xl} />
        <View style={styles.artInset}>
          <Image
            accessibilityLabel="Illustration of a QR code, barcode, checkpoint pin, and shield on a winding path"
            contentFit="cover"
            contentPosition="center"
            source={ONBOARDING_HERO_IMAGE}
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            colors={[withAlpha(colors.glow, '48'), withAlpha(colors.glow, '10'), withAlpha(colors.glow, '6B')]}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
        </View>
      </View>

      <View style={styles.actions}>
        <OnboardingButton icon="chevron-forward" label="Get started" onPress={onNext} />
        <OnboardingButton label="Skip intro" onPress={onSkipIntro} variant="secondary" />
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
      <Header title="How it works" description="Three simple steps to follow through." />

      <GlassSurface material="sheet" style={styles.howList}>
        {HOW_STEPS.map((step, index) => (
          <HowStepCard
            index={index}
            isActive={isActive}
            isLast={index === HOW_STEPS.length - 1}
            key={step.number}
            step={step}
          />
        ))}
      </GlassSurface>

      <GlassSurface tone="muted" style={styles.worksWithCard}>
        <View>
          <Text style={styles.worksLabel}>Optional stricter check</Text>
          <Text style={styles.worksBody}>QR codes and barcodes</Text>
        </View>
        <View style={styles.codeSamples}>
          <MiniQr />
          <MiniBarcode />
        </View>
      </GlassSurface>

      <View style={styles.actions}>
        <OnboardingButton icon="chevron-forward" label="Continue" onPress={onNext} />
      </View>
    </ScrollView>
  );
}

function HowStepCard({
  index,
  isActive,
  isLast,
  step,
}: {
  index: number;
  isActive: boolean;
  isLast: boolean;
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
    <Animated.View style={[styles.howRow, isLast && styles.howRowLast, cardStyle]}>
      <View style={styles.howIcon}>
        {step.number === '3' ? <StepProofIcon /> : <Ionicons color={colors.primary} name={step.icon} size={43} />}
      </View>
      <View style={styles.rowCopy}>
        <View style={styles.titleRow}>
          <View style={styles.numberBadge}>
            <Text style={styles.numberText}>{step.number}</Text>
          </View>
          <Text style={styles.rowTitle}>{step.title}</Text>
        </View>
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
  const notificationBadge = exactTimingUnavailable
    ? 'Timing setup'
    : isNotificationEnabled
      ? 'Ready'
      : notificationDenied
        ? 'Blocked'
        : 'When you save';
  const cameraBadge = isCameraEnabled ? 'Ready' : cameraDenied ? 'Blocked' : 'When you scan';
  const requirementMessage =
    notificationDenied || cameraDenied
      ? 'A permission is blocked in system settings. You can fix it now, or continue and enable it when setup asks.'
      : 'No account needed. Camera and notifications are requested only when you need them.';

  return (
    <ScrollView style={{ width }} contentContainerStyle={styles.screen} showsVerticalScrollIndicator={false}>
      <Header
        title={
          <>
            Local-first.{'\n'}Ask later.
          </>
        }
        description="Start without an account. Permissions are requested in context, not up front."
      />

      <GlassSurface material="sheet" style={styles.permissionList}>
        <PermissionRow
          badge={notificationBadge}
          badgeTone={notificationDenied ? 'danger' : isNotificationEnabled && !exactTimingUnavailable ? 'success' : 'warning'}
          description={
            notificationDenied
              ? 'Blocked in system settings. Open Settings before a reminder can go live.'
              : exactTimingUnavailable
                ? 'Allow exact alarm timing in Android settings to prevent system delays.'
                : isNotificationEnabled
                ? 'Reminders can open the app when it is time to check in.'
                : "We'll ask when you save your first checkpoint."
          }
          icon="notifications-outline"
          onPress={notificationDenied ? onOpenNotificationSettings : exactTimingUnavailable ? onOpenExactAlarmSettings : undefined}
          title="Notifications"
        />
        <PermissionRow
          badge={cameraBadge}
          badgeTone={cameraDenied ? 'danger' : isCameraEnabled ? 'success' : 'warning'}
          description={
            cameraDenied
              ? 'Blocked in system settings. Open Settings before linking a proof code.'
              : isCameraEnabled
                ? 'Camera access is ready for scans.'
                : "Only needed if you choose to scan a code. We'll ask then."
          }
          icon="camera-outline"
          onPress={cameraDenied ? onOpenCameraSettings : undefined}
          title="Camera access"
        />
        <View style={styles.localCard}>
          <View style={styles.permissionIcon}>
            <Ionicons color={colors.primary} name="lock-closed" size={29} />
          </View>
          <View style={styles.rowCopy}>
            <Text style={styles.rowTitle}>Local-first by default</Text>
            <Text style={styles.rowDescription}>Your data stays on your device. You can sync later if you choose.</Text>
          </View>
        </View>
      </GlassSurface>

      <View style={styles.actions}>
        <OnboardingButton
          icon="chevron-forward"
          label="Create first checkpoint"
          onPress={onContinueLocally}
        />
        <OnboardingButton
          icon="person"
          iconPosition="left"
          label="Sign in before setup"
          onPress={onOptionalSignIn}
          variant="secondary"
        />
        <View style={[styles.controlNote, notificationDenied || cameraDenied ? styles.requirementNote : null]}>
          <Ionicons
            color={notificationDenied || cameraDenied ? colors.warning : colors.textSoft}
            name={notificationDenied || cameraDenied ? 'information-circle-outline' : 'shield-checkmark-outline'}
            size={18}
          />
          <Text
            style={[
              styles.controlText,
              notificationDenied || cameraDenied ? styles.requirementText : null,
            ]}>
            {requirementMessage}
          </Text>
        </View>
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
      <Text style={styles.title}>{title}</Text>
      <View style={styles.rule} />
      <Text style={styles.subtitle}>{description}</Text>
    </View>
  );
}

function PermissionRow({
  badge,
  badgeTone,
  description,
  icon,
  onPress,
  title,
}: {
  badge: string;
  badgeTone: 'success' | 'warning' | 'danger';
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress?: () => void;
  title: string;
}) {
  const { styles, colors } = useOnboardingTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.permissionRow, pressed ? styles.pressed : null]}>
      <View style={styles.permissionIcon}>
        <Ionicons color={colors.primary} name={icon} size={29} />
      </View>
      <View style={styles.rowCopy}>
        <View style={styles.permissionTitleRow}>
          <Text numberOfLines={1} style={styles.rowTitle}>
            {title}
          </Text>
          <View style={[styles.badge, styles[`${badgeTone}Badge`]]}>
            <Text style={[styles.badgeText, styles[`${badgeTone}BadgeText`]]}>{badge}</Text>
          </View>
        </View>
        <Text style={styles.rowDescription}>{description}</Text>
      </View>
      {onPress ? <Ionicons color={colors.textSoft} name="chevron-forward" size={18} /> : null}
    </Pressable>
  );
}

function OnboardingButton({ icon, iconPosition = 'right', label, onPress, variant = 'primary' }: {
  icon?: keyof typeof Ionicons.glyphMap;
  iconPosition?: 'left' | 'right';
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
}) {
  return (
    <AppButton
      haptic={false}
      icon={icon}
      label={label}
      onPress={onPress}
      variant={variant}
      style={{ flexDirection: iconPosition === 'right' ? 'row-reverse' : 'row' }}
    />
  );
}

function PaginationDots({
  activeStep,
  onSelectStep,
}: {
  activeStep: OnboardingStep;
  onSelectStep: (step: OnboardingStep) => void;
}) {
  const { styles } = useOnboardingTheme();
  const { reduceMotion } = useMaterialPreferences();
  const activeStepIndex = getStepIndex(activeStep);
  const progress = useSharedValue(activeStepIndex);

  useEffect(() => {
    cancelAnimation(progress);
    progress.set(reduceMotion ? activeStepIndex : withSpring(activeStepIndex, dockSpring));

    return () => cancelAnimation(progress);
  }, [activeStepIndex, progress, reduceMotion]);

  const activePillStyle = useAnimatedStyle(() => {
    const rtlSign = I18nManager.isRTL ? -1 : 1;
    const translateX = progress.get() * STEP_STRIDE * rtlSign;
    return {
      transform: [{ translateX }],
    };
  });

  return (
    <View
      accessibilityLabel={`Onboarding step ${activeStepIndex + 1} of ${STEPS.length}`}
      accessibilityRole="tablist"
      style={styles.dots}>
      <Animated.View pointerEvents="none" style={[styles.activePill, activePillStyle]} />
      {STEPS.map((step, index) => (
        <PaginationStepDot
          index={index}
          isActive={index === activeStepIndex}
          key={step}
          onPress={() => onSelectStep(step)}
          progress={progress}
          step={step}
        />
      ))}
    </View>
  );
}

function PaginationStepDot({
  index,
  isActive,
  onPress,
  progress,
  step,
}: {
  index: number;
  isActive: boolean;
  onPress: () => void;
  progress: ReturnType<typeof useSharedValue<number>>;
  step: OnboardingStep;
}) {
  const { styles } = useOnboardingTheme();
  const dotStyle = useAnimatedStyle(() => {
    const distance = Math.min(1, Math.abs(progress.get() - index));
    return {
      opacity: 0.25 + distance * 0.65,
      transform: [{ scale: 0.72 + distance * 0.28 }],
    };
  });

  return (
    <Pressable
      accessibilityLabel={`Step ${index + 1}: ${STEP_LABELS[step]}`}
      accessibilityRole="tab"
      accessibilityState={{ selected: isActive }}
      hitSlop={8}
      onPress={onPress}
      style={styles.dotSlot}>
      <Animated.View style={[styles.dot, dotStyle]} />
    </Pressable>
  );
}

function StepProofIcon() {
  const { styles } = useOnboardingTheme();
  return (
    <View style={styles.stepProofIcon}>
      <QrCodeGlyph variant="step" />
      <BarcodeGlyph variant="step" />
    </View>
  );
}

function MiniQr() {
  const { styles } = useOnboardingTheme();
  return (
    <View style={styles.miniQr}>
      <QrCodeGlyph variant="mini" />
    </View>
  );
}

function MiniBarcode() {
  const { styles } = useOnboardingTheme();
  return (
    <View style={styles.miniBarcode}>
      <BarcodeGlyph variant="mini" />
    </View>
  );
}

function QrCodeGlyph({ variant }: { variant: 'mini' | 'step' }) {
  const { styles } = useOnboardingTheme();
  const cellStyle = variant === 'step' ? styles.qrCellStep : styles.qrCellMini;

  return (
    <View style={[styles.qrCodeGlyph, variant === 'step' ? styles.qrCodeStep : styles.qrCodeMini]}>
      {Array.from({ length: 49 }).map((_, index) => {
        const row = Math.floor(index / 7);
        const col = index % 7;

        return <View key={index} style={[cellStyle, isQrCellOn(row, col) ? styles.qrBitOn : null]} />;
      })}
    </View>
  );
}

function BarcodeGlyph({ variant }: { variant: 'mini' | 'step' }) {
  const { styles } = useOnboardingTheme();
  const bars = variant === 'step' ? STEP_BARCODE_BARS : MINI_BARCODE_BARS;

  return (
    <View style={[styles.barcodeGlyph, variant === 'step' ? styles.barcodeStep : styles.barcodeMini]}>
      {bars.map((bar, index) => (
        <View
          key={`${bar.height}-${bar.width}-${index}`}
          style={[styles.barcodeGlyphBar, { height: bar.height, width: bar.width }]}
        />
      ))}
    </View>
  );
}

function isQrCellOn(row: number, col: number) {
  const inTopLeft = row <= 2 && col <= 2;
  const inTopRight = row <= 2 && col >= 4;
  const inBottomLeft = row >= 4 && col <= 2;
  const inFinder = inTopLeft || inTopRight || inBottomLeft;

  if (inFinder) {
    return !((row === 1 && col === 1) || (row === 1 && col === 5) || (row === 5 && col === 1));
  }

  return QR_DETAIL_CELLS.some(([detailRow, detailCol]) => detailRow === row && detailCol === col);
}

const QR_DETAIL_CELLS = [
  [0, 3],
  [1, 3],
  [2, 3],
  [3, 0],
  [3, 2],
  [3, 4],
  [3, 6],
  [4, 3],
  [4, 4],
  [5, 3],
  [5, 5],
  [6, 3],
  [6, 5],
] as const;
const STEP_BARCODE_BARS = [
  { height: 15, width: 2 },
  { height: 9, width: 1 },
  { height: 16, width: 3 },
  { height: 11, width: 1 },
  { height: 17, width: 2 },
  { height: 13, width: 3 },
  { height: 8, width: 1 },
  { height: 16, width: 2 },
  { height: 10, width: 1 },
] as const;
const MINI_BARCODE_BARS = [
  { height: 23, width: 2 },
  { height: 13, width: 1 },
  { height: 25, width: 3 },
  { height: 17, width: 1 },
  { height: 27, width: 2 },
  { height: 20, width: 3 },
  { height: 12, width: 1 },
  { height: 25, width: 2 },
  { height: 15, width: 1 },
] as const;

const createStyles = (colors: AppColors) => StyleSheet.create({
  safeArea: {
    backgroundColor: colors.canvas,
    flex: 1,
  },
  pagerContent: {
    flexGrow: 1,
  },
  screen: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    justifyContent: 'space-between',
    gap: Spacing.lg,
    padding: Spacing.xl,
    paddingBottom: Spacing.md,
  },
  progressFooter: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: Spacing.sm,
    paddingTop: Spacing.xs,
  },
  wordmark: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, justifyContent: 'center' },
  brand: { fontFamily: Fonts.rounded, color: colors.primary, fontWeight: '700', fontSize: 14 },
  header: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingTop: Spacing.md,
  },
  title: {
    color: colors.text,
    fontFamily: Fonts.serif,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.7,
    lineHeight: 36,
    textAlign: 'center',
  },
  rule: {
    backgroundColor: colors.primary,
    borderRadius: Radius.pill,
    height: 2,
    width: 45,
  },
  subtitle: {
    color: colors.textSoft,
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 22,
    maxWidth: 260,
    textAlign: 'center',
  },
  heroArt: {
    alignItems: 'center',
    alignSelf: 'center',
    aspectRatio: 1.12,
    width: '100%',
    maxWidth: 350,
    borderRadius: Radius.xl,
    overflow: 'hidden',
    padding: 5,
  },
  artInset: {
    flex: 1,
    alignSelf: 'stretch',
    borderRadius: Radius.xl - 5,
    overflow: 'hidden',
  },
  qrBitOn: {
    backgroundColor: colors.primary,
  },
  actions: {
    gap: Spacing.md,
  },
  pressed: {
    opacity: 0.86,
    transform: [{ scale: 0.995 }],
  },
  howList: {
    paddingHorizontal: Spacing.lg,
  },
  howRow: {
    alignItems: 'center',
    borderBottomColor: colors.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.lg,
    minHeight: 94,
    paddingVertical: Spacing.md,
  },
  howRowLast: {
    borderBottomWidth: 0,
  },
  howIcon: {
    alignItems: 'center',
    backgroundColor: colors.primarySurface,
    borderRadius: 17,
    height: 58,
    justifyContent: 'center',
    width: 58,
  },
  stepProofIcon: {
    alignItems: 'center',
    gap: 4,
    justifyContent: 'center',
  },
  rowCopy: {
    flex: 1,
    gap: 6,
    minWidth: 0,
  },
  titleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  numberBadge: {
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: Radius.pill,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  numberText: {
    color: colors.primaryText,
    fontFamily: Fonts.rounded,
    fontSize: 13,
    fontWeight: '800',
  },
  rowTitle: {
    color: colors.text,
    flex: 1,
    flexShrink: 1,
    fontFamily: Fonts.rounded,
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 20,
  },
  rowDescription: {
    color: colors.textSoft,
    flexShrink: 1,
    fontFamily: Fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  worksWithCard: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.lg,
  },
  worksLabel: {
    color: colors.text,
    fontFamily: Fonts.rounded,
    fontSize: 13,
    fontWeight: '800',
    lineHeight: 18,
  },
  worksBody: {
    color: colors.textSoft,
    fontFamily: Fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  codeSamples: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  miniQr: {
    alignItems: 'center',
    backgroundColor: colors.elevated,
    borderColor: colors.border,
    borderRadius: 8,
    borderWidth: 1,
    height: 44,
    justifyContent: 'center',
    padding: 6,
    width: 44,
  },
  miniBarcode: {
    alignItems: 'center',
    backgroundColor: colors.elevated,
    borderColor: colors.border,
    borderRadius: 8,
    borderWidth: 1,
    height: 44,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  qrCodeGlyph: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  qrCodeStep: {
    height: 40,
    width: 40,
  },
  qrCodeMini: {
    height: 28,
    width: 28,
  },
  qrCellStep: {
    backgroundColor: 'transparent',
    height: 5.7,
    width: 5.7,
  },
  qrCellMini: {
    backgroundColor: colors.elevated,
    height: 4,
    width: 4,
  },
  barcodeGlyph: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: 2.5,
  },
  barcodeStep: {
    height: 20,
  },
  barcodeMini: {
    height: 28,
  },
  barcodeGlyphBar: {
    backgroundColor: colors.primary,
    borderRadius: 1,
  },
  dots: {
    alignItems: 'center',
    alignSelf: 'center',
    flexDirection: 'row',
    gap: STEP_GAP,
    justifyContent: 'center',
    position: 'relative',
  },
  dotSlot: {
    alignItems: 'center',
    height: 24,
    justifyContent: 'center',
    width: STEP_SLOT_WIDTH,
  },
  dot: {
    backgroundColor: colors.borderStrong,
    borderRadius: Radius.pill,
    height: 8,
    width: 8,
  },
  activePill: {
    backgroundColor: colors.primary,
    borderRadius: Radius.pill,
    height: 8,
    position: 'absolute',
    start: 0,
    top: 8,
    width: STEP_SLOT_WIDTH,
  },
  permissionList: {
    paddingHorizontal: Spacing.lg,
  },
  permissionRow: {
    alignItems: 'center',
    borderBottomColor: colors.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 94,
    paddingVertical: Spacing.md,
  },
  permissionIcon: {
    alignItems: 'center',
    backgroundColor: colors.primarySurface,
    borderRadius: 13,
    height: 56,
    justifyContent: 'center',
    width: 56,
  },
  permissionTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  badge: {
    borderRadius: Radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  badgeText: {
    fontFamily: Fonts.rounded,
    fontSize: 10,
    fontWeight: '800',
    lineHeight: 13,
  },
  successBadge: {
    backgroundColor: colors.successSurface,
  },
  successBadgeText: {
    color: colors.success,
  },
  warningBadge: {
    backgroundColor: colors.warningSurface,
  },
  warningBadgeText: {
    color: colors.warning,
  },
  dangerBadge: {
    backgroundColor: colors.dangerSurface,
  },
  dangerBadgeText: {
    color: colors.danger,
  },
  localCard: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 87,
    paddingVertical: Spacing.md,
  },
  controlNote: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
    justifyContent: 'center',
    paddingTop: Spacing.xs,
  },
  requirementNote: {
    alignItems: 'flex-start',
  },
  controlText: {
    color: colors.textSoft,
    flexShrink: 1,
    fontFamily: Fonts.sans,
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
    textAlign: 'center',
  },
  requirementText: {
    color: colors.text,
    textAlign: 'left',
  },
});

const onboardingStyles = { light: createStyles(Colors.light), dark: createStyles(Colors.dark) };

function useOnboardingTheme() {
  const scheme = useColorScheme() ?? 'light';
  return { styles: onboardingStyles[scheme], colors: getAppColors(scheme) };
}
