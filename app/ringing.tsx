import { Ionicons } from '@expo/vector-icons';
import { BarcodeScanningResult, useCameraPermissions } from 'expo-camera';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityActionEvent,
  AccessibilityInfo,
  AppState,
  I18nManager,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import {
  ProofCodeCamera,
  ProofReticleState,
  ProofScannerReticle,
} from '@/components/proof-code-camera';
import { AppButton } from '@/components/ui/app-button';
import { AppCard } from '@/components/ui/app-card';
import { GlassBackdrop, GlassMaterial, GlassSurface } from '@/components/ui/glass-surface';
import { LoadingBlock } from '@/components/ui/loading-block';
import {
  HOLD_TO_CONFIRM_DURATION_MS,
  checklistSpring,
  dockSpring,
  pressInTiming,
} from '@/constants/motion';
import {
  AppColors,
  ClockType,
  Fonts,
  Radius,
  Spacing,
  TextPresets,
  getAppColors,
  withAlpha,
} from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  createNextAlarmDateForSchedule,
  formatAlarmRuntimeTime,
  getAlarmById,
  getAlarmDeadlineTimestamp,
  getAlarmPhase,
  hydrateAlarmRuntimeForCurrentUser,
  readAlarmStore,
  resolveAlarm,
  updateAlarm,
} from '@/lib/alarms';
import { getRepeatRule } from '@/lib/alarm-schedule';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { getCheckpointLiveCopy, getCheckpointTemplate } from '@/lib/checkpoint-templates';
import { readCheckedItemIds, saveCheckedItemIds } from '@/lib/checklist-progress';
import { canCheckInEarly, getEarlyCheckInLead } from '@/lib/early-check-in';
import { haptics } from '@/lib/haptics';
import { endCheckpointActivity, startOrUpdateCheckpointActivity } from '@/lib/live-activity';
import {
  cancelAlarmNotificationAsync,
  cancelAlarmNotificationsForAlarmAsync,
  cancelCheckpointSnoozeAsync,
  scheduleAlarmNotificationAsync,
  scheduleCheckpointSnoozeAsync,
} from '@/lib/notifications';
import { markRingingVisible } from '@/lib/ringing-presence';
import { PROOF_CODE_BARCODE_TYPES, SCANNER_DISTANCE_HINT } from '@/lib/scanner-camera';
import { clearAlarmSnooze, getAvailableSnoozeMinutes, recordAlarmSnooze } from '@/lib/snooze';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm, ChecklistItem } from '@/types/alarm';

type CountdownTone = 'primary' | 'warning' | 'danger';

const SCAN_DEDUPE_WINDOW_MS = 3000;
const PRACTICE_TO_FIRST_REMINDER_BUFFER_MS = 15 * 60 * 1000;
const TIMER_RING_SIZE = 252;
const TIMER_RING_SEGMENT_COUNT = 72;
const TIMER_RING_SEGMENT_RADIUS = 122;
// The clock and the buttons have to stay on screen together, so the text around them can only grow so far.
const TIMER_MAX_FONT_SCALE = 1.15;
const TITLE_MAX_FONT_SCALE = 1.2;
const HEADER_MAX_FONT_SCALE = 1.3;
const ACTION_MAX_FONT_SCALE = 1.5;
const LOCK_ON_TRANSITION_MS = 360;
const LOCK_ON_REDUCED_TRANSITION_MS = 120;

const HALO_CADENCE_MS: Record<CountdownTone, number> = {
  primary: 2200,
  warning: 1350,
  danger: 740,
};

function waitMs(durationMs: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, durationMs);
  });
}

async function scheduleNextRecurringAlarm(alarm: Alarm) {
  const now = new Date();
  const normalNextDate = createNextAlarmDateForSchedule(
    alarm.hour,
    alarm.minute,
    getRepeatRule(alarm),
    now
  );
  const nextDate = alarm.isPracticeRun
    ? createNextAlarmDateForSchedule(
        alarm.hour,
        alarm.minute,
        getRepeatRule(alarm),
        new Date(now.getTime() + PRACTICE_TO_FIRST_REMINDER_BUFFER_MS)
      )
    : normalNextDate;
  const nextScheduled = await scheduleAlarmNotificationAsync(alarm, {
    scheduledFor: nextDate.toISOString(),
  });

  try {
    await updateAlarm({
      ...alarm,
      isPracticeRun: undefined,
      isActive: true,
      notificationIds: nextScheduled.notificationIds,
      notificationRegistrations: nextScheduled.notificationRegistrations,
      scheduledFor: nextScheduled.scheduledFor,
      notificationStrategyKey: nextScheduled.strategyKey,
    });
  } catch (error) {
    await cancelAlarmNotificationAsync(nextScheduled.notificationIds).catch(() => null);
    throw error;
  }

  return {
    deferredAfterPractice:
      alarm.isPracticeRun === true && nextDate.getTime() !== normalNextDate.getTime(),
    scheduledFor: nextScheduled.scheduledFor,
  };
}

function getCriticalThreshold(gracePeriodSeconds: number) {
  return Math.min(15, Math.ceil(gracePeriodSeconds * 0.2));
}

function getCountdownTone(
  remainingSeconds: number | null,
  gracePeriodSeconds: number
): CountdownTone {
  if (remainingSeconds === null) {
    return 'primary';
  }

  if (remainingSeconds <= getCriticalThreshold(gracePeriodSeconds)) {
    return 'danger';
  }

  if (remainingSeconds <= Math.ceil(gracePeriodSeconds * 0.5)) {
    return 'warning';
  }

  return 'primary';
}

function getToneAccent(tone: CountdownTone, colors: AppColors) {
  if (tone === 'danger') {
    return colors.danger;
  }

  if (tone === 'warning') {
    return colors.warning;
  }

  return colors.primary;
}

function formatRemainingClock(seconds: number | null, fallbackSeconds: number) {
  const safeSeconds = Math.max(0, seconds ?? fallbackSeconds);
  const minutes = Math.floor(safeSeconds / 60);
  const remainderSeconds = safeSeconds % 60;

  return `${minutes.toString().padStart(2, '0')}:${remainderSeconds.toString().padStart(2, '0')}`;
}

function CircularTimerRing({
  activeColor,
  progress,
  trackColor,
}: {
  activeColor: string;
  progress: number;
  trackColor: string;
}) {
  const activeSegmentCount = Math.ceil(TIMER_RING_SEGMENT_COUNT * progress);
  const center = TIMER_RING_SIZE / 2;

  return (
    <View style={styles.circularTimerRing}>
      {Array.from({ length: TIMER_RING_SEGMENT_COUNT }).map((_, index) => {
        const angle = -90 + (index * 360) / TIMER_RING_SEGMENT_COUNT;
        const radians = (angle * Math.PI) / 180;

        return (
          <View
            key={index}
            style={[
              styles.timerRingSegment,
              {
                backgroundColor: index < activeSegmentCount ? activeColor : trackColor,
                left: center + Math.cos(radians) * TIMER_RING_SEGMENT_RADIUS - 1,
                top: center + Math.sin(radians) * TIMER_RING_SEGMENT_RADIUS - 4,
                transform: [{ rotate: `${angle + 90}deg` }],
              },
            ]}
          />
        );
      })}
    </View>
  );
}

function AmbientTimerHalo({
  active,
  colors,
  reduceMotion,
  tone,
}: {
  active: boolean;
  colors: AppColors;
  reduceMotion: boolean;
  tone: CountdownTone;
}) {
  const breath = useSharedValue(0);
  const wave = useSharedValue(0);

  const haloAccent = getToneAccent(tone, colors);
  const outerTint =
    tone === 'danger'
      ? withAlpha(colors.danger, '28')
      : tone === 'warning'
        ? withAlpha(colors.warning, '24')
        : withAlpha(colors.glow, '26');
  const innerGradient: readonly [string, string] =
    tone === 'danger'
      ? [withAlpha(colors.danger, '38'), withAlpha(colors.primaryStrong, '14')]
      : tone === 'warning'
        ? [withAlpha(colors.warning, '32'), withAlpha(colors.glow, '12')]
        : [withAlpha(colors.primary, '24'), withAlpha(colors.glow, '10')];

  const staticOpacity = tone === 'danger' ? 0.85 : tone === 'warning' ? 0.68 : 0.52;

  useEffect(() => {
    cancelAnimation(breath);
    cancelAnimation(wave);

    if (!active || reduceMotion) {
      breath.set(0.35);
      wave.set(0);
      return;
    }

    const halfCycle = HALO_CADENCE_MS[tone];
    breath.set(
      withRepeat(
        withSequence(
          withTiming(1, { duration: halfCycle, easing: Easing.inOut(Easing.sin) }),
          withTiming(0, { duration: halfCycle, easing: Easing.inOut(Easing.sin) })
        ),
        -1,
        false
      )
    );

    if (tone === 'danger') {
      wave.set(0);
      wave.set(
        withRepeat(
          withSequence(
            withTiming(1, { duration: 1200, easing: Easing.out(Easing.cubic) }),
            withTiming(0, { duration: 0 })
          ),
          -1,
          false
        )
      );
    } else {
      wave.set(0);
    }

    return () => {
      cancelAnimation(breath);
      cancelAnimation(wave);
    };
  }, [active, breath, reduceMotion, tone, wave]);

  const outerHaloStyle = useAnimatedStyle(() => {
    if (reduceMotion) {
      return {
        opacity: staticOpacity,
        transform: [{ scale: 1 }],
      };
    }

    const progress = breath.get();
    const maxScale = tone === 'danger' ? 1.1 : tone === 'warning' ? 1.07 : 1.045;
    const minOpacity = tone === 'danger' ? 0.45 : tone === 'warning' ? 0.36 : 0.26;
    const maxOpacity = tone === 'danger' ? 0.92 : tone === 'warning' ? 0.72 : 0.54;

    return {
      opacity: interpolate(progress, [0, 1], [minOpacity, maxOpacity]),
      transform: [{ scale: interpolate(progress, [0, 1], [0.95, maxScale]) }],
    };
  });

  const innerHaloStyle = useAnimatedStyle(() => {
    if (reduceMotion) {
      return {
        opacity: staticOpacity,
        transform: [{ scale: 1 }],
      };
    }

    const progress = breath.get();
    const maxScale = tone === 'danger' ? 1.06 : tone === 'warning' ? 1.045 : 1.03;

    return {
      opacity: interpolate(progress, [0, 1], [0.45, 0.95]),
      transform: [{ scale: interpolate(progress, [0, 1], [0.97, maxScale]) }],
    };
  });

  const criticalWaveStyle = useAnimatedStyle(() => {
    const progress = wave.get();
    return {
      opacity:
        !reduceMotion && active && tone === 'danger'
          ? interpolate(progress, [0, 0.22, 1], [0, 0.48, 0])
          : 0,
      transform: [{ scale: interpolate(progress, [0, 1], [0.96, 1.18]) }],
    };
  });

  return (
    <View pointerEvents="none" style={styles.ambientHaloStage}>
      <Animated.View
        style={[
          styles.ambientHaloOuter,
          { backgroundColor: outerTint },
          outerHaloStyle,
        ]}
      />
      <Animated.View style={[styles.ambientHaloInner, innerHaloStyle]}>
        <LinearGradient
          colors={innerGradient}
          end={{ x: 0.85, y: 0.9 }}
          start={{ x: 0.15, y: 0.1 }}
          style={StyleSheet.absoluteFillObject}
        />
      </Animated.View>
      <Animated.View
        style={[
          styles.timerBurstRing,
          { borderColor: haloAccent },
          criticalWaveStyle,
        ]}
      />
    </View>
  );
}

function CountdownUrgencyBar({
  colors,
  progress,
  reduceMotion,
  tone,
}: {
  colors: AppColors;
  progress: number;
  reduceMotion: boolean;
  tone: CountdownTone;
}) {
  const animatedProgress = useSharedValue(progress);

  useEffect(() => {
    const clamped = Math.max(0.02, Math.min(1, progress));
    if (reduceMotion) {
      animatedProgress.set(clamped);
    } else {
      animatedProgress.set(
        withTiming(clamped, { duration: 420, easing: Easing.out(Easing.cubic) })
      );
    }
  }, [animatedProgress, progress, reduceMotion]);

  const fillGradient: readonly [string, string] =
    tone === 'danger'
      ? [colors.danger, colors.primaryStrong]
      : tone === 'warning'
        ? [colors.warning, colors.primary]
        : [colors.primary, colors.primaryStrong];

  const barStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(0.02, Math.min(1, animatedProgress.get())) }],
  }));

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.urgencyBarTrack,
        {
          backgroundColor: withAlpha(
            tone === 'danger'
              ? colors.danger
              : tone === 'warning'
                ? colors.warning
                : colors.primary,
            '20'
          ),
        },
      ]}>
      <Animated.View
        style={[
          styles.urgencyBarFill,
          {
            transformOrigin: I18nManager.isRTL ? 'right center' : 'left center',
          },
          barStyle,
        ]}>
        <LinearGradient
          colors={fillGradient}
          end={{ x: 1, y: 0.5 }}
          start={{ x: 0, y: 0.5 }}
          style={StyleSheet.absoluteFillObject}
        />
      </Animated.View>
    </View>
  );
}

function ChecklistItemRow({
  colors,
  disabled,
  isChecked,
  item,
  onToggle,
  reduceMotion,
}: {
  colors: AppColors;
  disabled: boolean;
  isChecked: boolean;
  item: ChecklistItem;
  onToggle: (itemId: string) => void;
  reduceMotion: boolean;
}) {
  const iconScale = useSharedValue(1);
  const checkedTint = useSharedValue(isChecked ? 1 : 0);
  const rowScale = useSharedValue(1);
  const wasCheckedRef = useRef(isChecked);

  useEffect(() => {
    const prevChecked = wasCheckedRef.current;
    wasCheckedRef.current = isChecked;

    if (reduceMotion) {
      iconScale.set(1);
      rowScale.set(1);
      checkedTint.set(isChecked ? 1 : 0);
      return;
    }

    checkedTint.set(withTiming(isChecked ? 1 : 0, { duration: 200, easing: Easing.out(Easing.cubic) }));

    if (isChecked && !prevChecked) {
      iconScale.set(
        withSequence(
          withTiming(0.76, { duration: 65, easing: Easing.out(Easing.quad) }),
          withSpring(1.18, checklistSpring),
          withSpring(1, dockSpring)
        )
      );
      rowScale.set(
        withSequence(
          withTiming(0.982, { duration: 60, easing: Easing.out(Easing.quad) }),
          withSpring(1, checklistSpring)
        )
      );
    } else if (!isChecked && prevChecked) {
      iconScale.set(
        withSequence(
          withTiming(0.88, { duration: 60, easing: Easing.out(Easing.quad) }),
          withSpring(1, dockSpring)
        )
      );
    }
  }, [checkedTint, iconScale, isChecked, reduceMotion, rowScale]);

  const rowAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: rowScale.get() }],
  }));

  const tintOverlayStyle = useAnimatedStyle(() => ({
    opacity: checkedTint.get(),
  }));

  const iconAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: iconScale.get() }],
  }));

  const labelAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(checkedTint.get(), [0, 1], [1, 0.68]),
  }));

  return (
    <Animated.View style={[styles.checklistRowShell, rowAnimatedStyle]}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.checklistRowTint,
          { backgroundColor: withAlpha(colors.success, '16') },
          tintOverlayStyle,
        ]}
      />
      <Pressable
        accessibilityLabel={item.label}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: isChecked, disabled }}
        disabled={disabled}
        onPress={() => onToggle(item.id)}
        style={({ pressed }) => [styles.checklistRow, pressed && styles.pressed]}>
        <Animated.View style={iconAnimatedStyle}>
          <Ionicons
            color={isChecked ? colors.success : colors.textSoft}
            name={isChecked ? 'checkmark-circle' : 'ellipse-outline'}
            size={24}
          />
        </Animated.View>
        <Animated.Text
          style={[
            styles.checklistLabel,
            { color: isChecked ? colors.textSoft : colors.text },
            isChecked && styles.checklistLabelChecked,
            labelAnimatedStyle,
          ]}>
          {item.label}
        </Animated.Text>
      </Pressable>
    </Animated.View>
  );
}

function HoldToConfirmButton({
  actionForeground,
  actionGradient,
  busy,
  disabled,
  isInstantAccessibleMode,
  label,
  onConfirm,
  onEarlyRelease,
  onHoldingChange,
  resetKey,
}: {
  actionForeground: string;
  actionGradient: readonly [string, string];
  busy: boolean;
  disabled: boolean;
  isInstantAccessibleMode: boolean;
  label: string;
  onConfirm: () => void;
  onEarlyRelease: () => void;
  onHoldingChange: (holding: boolean) => void;
  resetKey: number;
}) {
  const holdProgress = useSharedValue(0);
  const pressScale = useSharedValue(1);
  const completedSV = useSharedValue(0);
  const tickTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearTickTimers = useCallback(() => {
    for (const timer of tickTimersRef.current) {
      clearTimeout(timer);
    }
    tickTimersRef.current = [];
  }, []);

  useEffect(() => {
    clearTickTimers();
    cancelAnimation(holdProgress);
    cancelAnimation(pressScale);
    completedSV.set(0);
    holdProgress.set(0);
    pressScale.set(1);
    onHoldingChange(false);
  }, [clearTickTimers, completedSV, holdProgress, onHoldingChange, pressScale, resetKey]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        clearTickTimers();
        cancelAnimation(holdProgress);
        completedSV.set(0);
        holdProgress.set(0);
        pressScale.set(1);
        onHoldingChange(false);
      }
    });

    return () => {
      clearTickTimers();
      sub.remove();
    };
  }, [clearTickTimers, completedSV, holdProgress, onHoldingChange, pressScale]);

  const handleHoldBegin = useCallback(() => {
    clearTickTimers();
    onHoldingChange(true);
    haptics.tap();

    const firstTick = setTimeout(() => {
      if (AppState.currentState === 'active') {
        haptics.selection();
      }
    }, Math.round(HOLD_TO_CONFIRM_DURATION_MS * 0.33));

    const secondTick = setTimeout(() => {
      if (AppState.currentState === 'active') {
        haptics.medium();
      }
    }, Math.round(HOLD_TO_CONFIRM_DURATION_MS * 0.67));

    tickTimersRef.current = [firstTick, secondTick];
  }, [clearTickTimers, onHoldingChange]);

  const handleHoldLockIn = useCallback(() => {
    clearTickTimers();
    onHoldingChange(false);

    if (AppState.currentState !== 'active') {
      return;
    }

    haptics.success();
    onConfirm();
  }, [clearTickTimers, onConfirm, onHoldingChange]);

  const handleHoldFinalize = useCallback(
    (didComplete: boolean) => {
      clearTickTimers();
      onHoldingChange(false);

      if (!didComplete) {
        onEarlyRelease();
      }
    },
    [clearTickTimers, onEarlyRelease, onHoldingChange]
  );

  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === 'activate' && !disabled) {
        haptics.success();
        onConfirm();
      }
    },
    [disabled, onConfirm]
  );

  const holdGesture = useMemo(
    () =>
      Gesture.LongPress()
        .enabled(!disabled && !isInstantAccessibleMode)
        .minDuration(HOLD_TO_CONFIRM_DURATION_MS)
        .maxDistance(28)
        .shouldCancelWhenOutside(true)
        .onBegin(() => {
          completedSV.set(0);
          pressScale.set(withTiming(0.974, pressInTiming));
          holdProgress.set(0);
          holdProgress.set(
            withTiming(1, {
              duration: HOLD_TO_CONFIRM_DURATION_MS,
              easing: Easing.out(Easing.quad),
            })
          );
          scheduleOnRN(handleHoldBegin);
        })
        .onStart(() => {
          completedSV.set(1);
          pressScale.set(
            withSequence(withSpring(1.024, checklistSpring), withSpring(1, dockSpring))
          );
          scheduleOnRN(handleHoldLockIn);
        })
        .onFinalize(() => {
          const didComplete = completedSV.get() === 1;
          if (!didComplete) {
            holdProgress.set(
              withTiming(0, { duration: 150, easing: Easing.out(Easing.quad) })
            );
            pressScale.set(withSpring(1, dockSpring));
          }
          scheduleOnRN(handleHoldFinalize, didComplete);
        }),
    [
      completedSV,
      disabled,
      handleHoldBegin,
      handleHoldFinalize,
      handleHoldLockIn,
      holdProgress,
      isInstantAccessibleMode,
      pressScale,
    ]
  );

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.get() }],
  }));

  const fillAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(holdProgress.get(), [0, 0.04, 1], [0, 1, 1]),
    transform: [{ scaleX: holdProgress.get() }],
  }));

  if (isInstantAccessibleMode) {
    return (
      <Pressable
        accessibilityActions={[{ name: 'activate', label: 'Confirm checkpoint' }]}
        accessibilityHint={disabled ? 'Tick every checklist item first' : 'Tap to confirm checkpoint'}
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ busy, disabled }}
        disabled={disabled}
        onAccessibilityAction={handleAccessibilityAction}
        onPress={() => {
          haptics.success();
          onConfirm();
        }}
        style={({ pressed }) => [
          styles.activePrimaryButton,
          styles.holdPillButton,
          { opacity: disabled ? 0.55 : 1 },
          pressed && styles.pressed,
        ]}>
        <LinearGradient colors={actionGradient} style={StyleSheet.absoluteFillObject} />
        <View style={styles.scanButtonIcon}>
          <Ionicons color={actionForeground} name="checkmark-circle-outline" size={22} />
        </View>
        <Text maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE} style={[styles.activePrimaryButtonText, { color: actionForeground }]}>{label}</Text>
      </Pressable>
    );
  }

  return (
    <GestureDetector gesture={holdGesture}>
      <Animated.View
        accessible
        accessibilityActions={[{ name: 'activate', label: 'Confirm checkpoint' }]}
        accessibilityHint={
          disabled ? 'Tick every checklist item first' : 'Press and hold briefly to confirm'
        }
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ busy, disabled }}
        onAccessibilityAction={handleAccessibilityAction}
        style={[
          styles.activePrimaryButton,
          styles.holdPillButton,
          { opacity: disabled ? 0.55 : 1 },
          containerAnimatedStyle,
        ]}>
        <LinearGradient colors={actionGradient} style={StyleSheet.absoluteFillObject} />
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: withAlpha(actionForeground, '2B'),
              borderEndColor: withAlpha(actionForeground, 'D4'),
              borderEndWidth: 2,
              transformOrigin: I18nManager.isRTL ? 'right center' : 'left center',
            },
            fillAnimatedStyle,
          ]}
        />
        <View style={styles.scanButtonIcon}>
          <Ionicons color={actionForeground} name="checkmark-circle-outline" size={22} />
        </View>
        <Text maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE} style={[styles.activePrimaryButtonText, { color: actionForeground }]}>{label}</Text>
      </Animated.View>
    </GestureDetector>
  );
}

function isNotYetDue(alarm: Alarm, now = Date.now()) {
  return getAlarmPhase(alarm, now) === 'scheduled' && !canCheckInEarly(alarm, now);
}

export default function RingingScreen() {
  const router = useRouter();
  const { alert } = useAppDialog();
  const params = useLocalSearchParams<{ alarmId?: string; autoOpenScanner?: string }>();
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const { reduceMotion } = useMaterialPreferences();
  const isDark = colorScheme === 'dark';
  const urgentBackground = colors.canvas;
  const urgentText = colors.text;
  const urgentTextSoft = colors.textSoft;
  const actionForeground = colors.primaryText;
  const actionGradient = [colors.primary, colors.primaryStrong] as const;

  const [alarm, setAlarm] = useState<Alarm | null>(null);
  const [isLoadingAlarm, setIsLoadingAlarm] = useState(true);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  /** Set while the run has not opened yet and is being checked in early. */
  const [opensInSeconds, setOpensInSeconds] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scanEnabled, setScanEnabled] = useState(true);
  const [isScannerVisible, setIsScannerVisible] = useState(false);
  const [isTorchEnabled, setIsTorchEnabled] = useState(false);
  const [checkedItemIds, setCheckedItemIds] = useState<Set<string>>(() => new Set());
  const [showHoldHint, setShowHoldHint] = useState(false);
  const [isHolding, setIsHolding] = useState(false);
  const [holdResetKey, setHoldResetKey] = useState(0);
  const [isScreenReaderEnabled, setIsScreenReaderEnabled] = useState(false);
  const [reticleState, setReticleState] = useState<ProofReticleState>('searching');
  const [rejectTrigger, setRejectTrigger] = useState(0);
  const [completionStatus, setCompletionStatus] = useState<'idle' | 'saving' | 'confirmed'>('idle');
  const [permission, requestPermission, getPermission] = useCameraPermissions();

  const hasResolvedRef = useRef(false);
  const hasRequestedPermissionRef = useRef(false);
  const retryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScannedPayloadRef = useRef<{ payload: string; scannedAt: number } | null>(null);
  const validScanInFlightRef = useRef(false);
  const criticalHapticFiredRef = useRef(false);
  const hasAutoOpenedScannerRef = useRef(false);
  const restoredItemIdsRef = useRef<string[]>([]);
  // Read by the tap handler, so quick taps build on each other before the screen redraws.
  const checkedItemIdsRef = useRef<Set<string>>(new Set());

  const checklistBadgeScale = useSharedValue(1);
  const prevChecklistCompleteRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isScreenReaderEnabled()
      .then((enabled) => {
        if (mounted) {
          setIsScreenReaderEnabled(enabled);
        }
      })
      .catch(() => null);

    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setIsScreenReaderEnabled);
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    setIsLoadingAlarm(true);
    const loadAlarm = async () => {
      if (!params.alarmId) return null;
      await hydrateAlarmRuntimeForCurrentUser().catch(() => null);
      const result = await getAlarmById(params.alarmId);
      const itemIds = result ? await readCheckedItemIds(result).catch(() => []) : [];
      // Applied with the rest of the screen's reset, once this checkpoint is on screen.
      if (mounted) restoredItemIdsRef.current = itemIds;
      return result;
    };
    void loadAlarm()
      .then((result) => {
        if (!mounted) return;
        // A stale or hand-typed link can land here before the run starts. Confirming then would
        // record a clear for a check-in that has not opened, so show the checkpoint instead.
        if (result && isNotYetDue(result)) {
          router.replace(`/checkpoint/${result.id}`);
          return;
        }
        setAlarm(result);
      })
      .catch(() => {
        if (mounted) setAlarm(null);
      })
      .finally(() => {
        if (mounted) setIsLoadingAlarm(false);
      });
    return () => {
      mounted = false;
    };
  }, [params.alarmId, router]);

  useEffect(() => {
    return () => {
      if (retryTimeoutRef.current) {
        clearTimeout(retryTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    hasResolvedRef.current = false;
    hasRequestedPermissionRef.current = false;
    criticalHapticFiredRef.current = false;
    lastScannedPayloadRef.current = null;
    validScanInFlightRef.current = false;
    setScanEnabled(true);
    setScanError('');
    setIsScannerVisible(false);
    setIsTorchEnabled(false);
    checkedItemIdsRef.current = new Set(restoredItemIdsRef.current);
    setCheckedItemIds(checkedItemIdsRef.current);
    setShowHoldHint(false);
    setIsHolding(false);
    setHoldResetKey((k) => k + 1);
    setReticleState('searching');
    setRejectTrigger(0);
    setCompletionStatus('idle');
    hasAutoOpenedScannerRef.current = false;
  }, [alarm?.id]);

  useEffect(() => {
    if (
      !alarm ||
      params.autoOpenScanner !== '1' ||
      hasAutoOpenedScannerRef.current ||
      alarm.completionMethod !== 'scan' ||
      (alarm.checklistItems?.length ?? 0) > 0
    ) {
      return;
    }

    hasAutoOpenedScannerRef.current = true;
    setScanError('');
    setScanEnabled(true);
    setReticleState('searching');
    setIsScannerVisible(true);
  }, [alarm, params.autoOpenScanner]);

  const deadline = useMemo(() => {
    if (!alarm) {
      return null;
    }

    return getAlarmDeadlineTimestamp(alarm);
  }, [alarm]);

  useFocusEffect(useCallback(() => (alarm ? markRingingVisible(alarm) : undefined), [alarm]));

  // Mirror the live grace countdown onto the Lock Screen / Dynamic Island.
  useEffect(() => {
    if (alarm) {
      void startOrUpdateCheckpointActivity(alarm);
    }
  }, [alarm]);

  const liveCopy = useMemo(() => getCheckpointLiveCopy(alarm ?? {}), [alarm]);
  const placeObjectLabel = alarm?.placeObject?.trim() || alarm?.label || 'the saved place or object';
  const isConfirmCheckpoint = alarm?.completionMethod === 'confirm';
  const isInstantAccessibleMode = reduceMotion || isScreenReaderEnabled;
  const checklistItems = useMemo(() => alarm?.checklistItems ?? [], [alarm?.checklistItems]);
  const checkedItemCount = checklistItems.filter((item) => checkedItemIds.has(item.id)).length;
  const isChecklistComplete = checkedItemCount === checklistItems.length;

  useEffect(() => {
    const justCompleted =
      checklistItems.length > 0 && isChecklistComplete && !prevChecklistCompleteRef.current;
    prevChecklistCompleteRef.current = isChecklistComplete;

    if (justCompleted && !reduceMotion) {
      checklistBadgeScale.set(
        withSequence(withSpring(1.16, checklistSpring), withSpring(1, dockSpring))
      );
    } else if (reduceMotion) {
      checklistBadgeScale.set(1);
    }
  }, [checklistBadgeScale, checklistItems.length, isChecklistComplete, reduceMotion]);

  const checklistBadgeStyle = useAnimatedStyle(() => ({
    transform: [{ scale: checklistBadgeScale.get() }],
  }));

  const toggleChecklistItem = useCallback(
    (itemId: string) => {
      const nextIds = new Set(checkedItemIdsRef.current);

      if (nextIds.delete(itemId)) {
        haptics.selection();
      } else {
        nextIds.add(itemId);

        if (checklistItems.length > 0 && nextIds.size === checklistItems.length) {
          haptics.medium();
        } else {
          haptics.selection();
        }
      }

      checkedItemIdsRef.current = nextIds;
      setCheckedItemIds(nextIds);

      // Saved from the tap itself: snoozing right after it closes the screen before the next redraw.
      if (alarm) {
        void saveCheckedItemIds(alarm, [...nextIds]);
      }
    },
    [alarm, checklistItems.length]
  );

  useEffect(() => {
    if (!alarm || !deadline) {
      return;
    }

    const updateRemainingSeconds = () => {
      const now = Date.now();
      const lead = getEarlyCheckInLead(alarm, now);
      setRemainingSeconds(Math.max(0, Math.ceil((deadline - now) / 1000)));
      setOpensInSeconds(lead === null ? null : Math.ceil(lead / 1000));
    };

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        updateRemainingSeconds();
      }
    });
    updateRemainingSeconds();

    const interval = setInterval(updateRemainingSeconds, 1000);
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [alarm, deadline]);

  useEffect(() => {
    if (
      !alarm ||
      !isScannerVisible ||
      !permission ||
      permission.granted ||
      permission.canAskAgain === false ||
      hasRequestedPermissionRef.current
    ) {
      return;
    }

    hasRequestedPermissionRef.current = true;
    void requestPermission();
  }, [alarm, isScannerVisible, permission, requestPermission]);

  // Coming back from Settings does not refresh the permission by itself.
  useEffect(() => {
    if (!isScannerVisible) {
      return;
    }

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void getPermission().catch(() => null);
      }
    });
    return () => subscription.remove();
  }, [getPermission, isScannerVisible]);

  useEffect(() => {
    if (permission?.granted) {
      setScanEnabled(true);
      setScanError('');
    }
  }, [permission?.granted]);

  const handleCompletion = useCallback(
    async (options?: { minTransitionMs?: number; skipSuccessHaptic?: boolean }) => {
      if (!alarm || isSubmitting || hasResolvedRef.current || !isChecklistComplete) {
        return;
      }

      hasResolvedRef.current = true;
      setIsSubmitting(true);
      setScanError('');
      setCompletionStatus('saving');
      const confirmedAt = new Date().toISOString();
      const startedAt = Date.now();
      let accepted = false;

      try {
        if (alarm.repeatSchedule === 'once') {
          await cancelAlarmNotificationsForAlarmAsync(alarm.id, alarm.notificationIds);
        }
        await cancelCheckpointSnoozeAsync(alarm.id).catch(() => null);
        await clearAlarmSnooze(alarm.id).catch(() => null);
        const resolvedAlarm = await resolveAlarm(alarm.id, 'confirmed', {
          scheduledFor: alarm.scheduledFor,
          capturedAt: confirmedAt,
        });
        let practiceDeferredUntil: string | undefined;

        if (!resolvedAlarm) {
          router.replace({
            pathname: '/missed',
            params: {
              alarmId: alarm.id,
            },
          });
          return;
        }

        accepted = true;
        void endCheckpointActivity(alarm.id);
        const store = await readAlarmStore();
        const successEntry = store.successHistory.find(
          (entry) => entry.alarmId === alarm.id && entry.confirmedAt === confirmedAt
        );
        if (successEntry) {
          setCompletionStatus('confirmed');
          if (!options?.skipSuccessHaptic) {
            haptics.success();
          }
        }
        const isFirstClear = store.successHistory.length === 1;
        await trackAnalyticsEvent('checkpoint_cleared', {
          checkpointId: alarm.id,
          useCaseType: alarm.useCaseType,
          repeatSchedule: alarm.repeatSchedule,
          gracePeriodSeconds: alarm.gracePeriodSeconds,
          completionMethod: alarm.completionMethod,
          checklistItemCount: checklistItems.length,
          timeToClearSeconds: successEntry?.timeToScanSeconds,
        });

        if (isFirstClear) {
          await trackAnalyticsEvent('demo_checkpoint_cleared', {
            checkpointId: alarm.id,
            useCaseType: alarm.useCaseType,
            timeToClearSeconds: successEntry?.timeToScanSeconds,
          });
        }

        if (
          alarm.repeatSchedule !== 'once' &&
          resolvedAlarm &&
          (resolvedAlarm.isPracticeRun || !alarm.notificationRegistrations?.length)
        ) {
          const nextRun = await scheduleNextRecurringAlarm(resolvedAlarm).catch(
            async (error: unknown) => {
              await alert({
                description:
                  error instanceof Error
                    ? `This clear was saved, but the next reminder was not scheduled. ${error.message}`
                    : 'This clear was saved, but the next reminder could not be scheduled.',
                icon: 'notifications-off-outline',
                title: 'Next checkpoint paused',
                tone: 'warning',
              });
              return null;
            }
          );

          if (nextRun?.deferredAfterPractice) {
            practiceDeferredUntil = nextRun.scheduledFor;
          }
        }

        const minTransitionMs = options?.minTransitionMs ?? 0;
        if (minTransitionMs > 0) {
          const elapsed = Date.now() - startedAt;
          if (elapsed < minTransitionMs) {
            await waitMs(minTransitionMs - elapsed);
          }
        }

        router.replace({
          pathname: '/success',
          params: {
            alarmId: alarm.id,
            label: alarm.label,
            confirmedAt,
            ...(practiceDeferredUntil ? { practiceDeferredUntil } : {}),
          },
        });
      } catch (error) {
        if (accepted) {
          router.replace({ pathname: '/success', params: { alarmId: alarm.id, confirmedAt } });
          return;
        }
        setCompletionStatus('idle');
        setReticleState('searching');
        setHoldResetKey((k) => k + 1);
        hasResolvedRef.current = false;
        validScanInFlightRef.current = false;
        setScanEnabled(true);

        const errorMessage =
          error instanceof Error ? error.message : 'The checkpoint could not be confirmed.';

        await alert({
          description: errorMessage,
          icon: 'alert-circle-outline',
          title: 'Unable to confirm checkpoint',
          tone: 'danger',
        });
      } finally {
        setIsSubmitting(false);
      }
    },
    [alarm, alert, checklistItems.length, isChecklistComplete, isSubmitting, router]
  );

  const handleConfirmLockIn = useCallback(() => {
    setShowHoldHint(false);
    void handleCompletion({ skipSuccessHaptic: true });
  }, [handleCompletion]);

  const handleEarlyHoldRelease = useCallback(() => {
    setShowHoldHint(true);
  }, []);

  const handleHoldingChange = useCallback((holding: boolean) => {
    setIsHolding(holding);
    if (holding) {
      setShowHoldHint(false);
    }
  }, []);

  const isEarly = opensInSeconds !== null;
  // Before the run opens there is nothing to put off: its own reminder is still to come.
  const snoozeMinutes = isEarly ? 0 : getAvailableSnoozeMinutes(remainingSeconds);

  const handleSnooze = useCallback(async () => {
    if (!alarm || !deadline || isSubmitting || hasResolvedRef.current || snoozeMinutes < 1) {
      return;
    }

    haptics.selection();
    setIsSubmitting(true);

    try {
      const until = await scheduleCheckpointSnoozeAsync(alarm, snoozeMinutes * 60, deadline);
      await recordAlarmSnooze(alarm, until);
      await trackAnalyticsEvent('checkpoint_snoozed', {
        checkpointId: alarm.id,
        useCaseType: alarm.useCaseType,
        completionMethod: alarm.completionMethod,
        snoozeMinutes,
      });
      router.replace('/');
    } catch (error) {
      await alert({
        description: error instanceof Error ? error.message : 'The reminder could not be scheduled.',
        icon: 'notifications-off-outline',
        title: 'Reminder not set',
        tone: 'warning',
      });
    } finally {
      setIsSubmitting(false);
    }
  }, [alarm, alert, deadline, isSubmitting, router, snoozeMinutes]);

  const handleMissedAlarm = useCallback(async () => {
    if (!alarm || isSubmitting || hasResolvedRef.current) {
      return;
    }

    hasResolvedRef.current = true;
    setIsSubmitting(true);

    try {
      if (alarm.repeatSchedule === 'once') {
        await cancelAlarmNotificationsForAlarmAsync(alarm.id, alarm.notificationIds);
      }
      await cancelCheckpointSnoozeAsync(alarm.id).catch(() => null);
      await clearAlarmSnooze(alarm.id).catch(() => null);
      const resolvedAlarm = await resolveAlarm(alarm.id, 'missed', {
        scheduledFor: alarm.scheduledFor,
        capturedAt: new Date().toISOString(),
      });
      void endCheckpointActivity(alarm.id);
      const store = await readAlarmStore();
      await trackAnalyticsEvent('checkpoint_missed', {
        checkpointId: alarm.id,
        useCaseType: alarm.useCaseType,
        repeatSchedule: alarm.repeatSchedule,
        gracePeriodSeconds: alarm.gracePeriodSeconds,
        failureCount: store.failureHistory.length,
      });

      if (store.failureHistory.length === 1) {
        await trackAnalyticsEvent('first_miss', {
          checkpointId: alarm.id,
          useCaseType: alarm.useCaseType,
          repeatSchedule: alarm.repeatSchedule,
          gracePeriodSeconds: alarm.gracePeriodSeconds,
        });
      }

      if (
        alarm.repeatSchedule !== 'once' &&
        resolvedAlarm &&
        (resolvedAlarm.isPracticeRun || !alarm.notificationRegistrations?.length)
      ) {
        await scheduleNextRecurringAlarm(resolvedAlarm).catch(async (error: unknown) => {
          await alert({
            description:
              error instanceof Error
                ? `This miss was saved, but the next reminder was not scheduled. ${error.message}`
                : 'This miss was saved, but the next reminder could not be scheduled.',
            icon: 'notifications-off-outline',
            title: 'Next checkpoint paused',
            tone: 'warning',
          });
        });
      }

      router.replace({
        pathname: '/missed',
        params: {
          alarmId: alarm.id,
        },
      });
    } catch (error) {
      hasResolvedRef.current = false;

      const errorMessage =
        error instanceof Error ? error.message : 'The missed checkpoint could not be recorded.';

      await alert({
        description: errorMessage,
        icon: 'alert-circle-outline',
        title: 'Unable to record missed checkpoint',
        tone: 'danger',
      });
    } finally {
      setIsSubmitting(false);
    }
  }, [alarm, alert, isSubmitting, router]);

  const handleStartScanner = useCallback(async () => {
    if (isSubmitting) {
      return;
    }

    haptics.medium();
    setIsScannerVisible(true);
    setScanError('');
    setReticleState('searching');
    lastScannedPayloadRef.current = null;

    if (permission?.granted) {
      setScanEnabled(true);
      return;
    }

    // Without access the scanner shows the camera sheet, which explains why and
    // offers the next step. `scanError` is only for a code that did not match.
    if (permission?.canAskAgain === false) {
      setScanEnabled(false);
      return;
    }

    hasRequestedPermissionRef.current = true;
    const response = await requestPermission();
    setScanEnabled(response.granted);
  }, [isSubmitting, permission?.canAskAgain, permission?.granted, requestPermission]);

  const handleCameraAccess = useCallback(() => {
    if (permission?.canAskAgain === false) {
      haptics.selection();
      void Linking.openSettings().catch(() => null);
      return;
    }

    void handleStartScanner();
  }, [handleStartScanner, permission?.canAskAgain]);

  const handleRetryScan = useCallback(() => {
    if (retryTimeoutRef.current) {
      clearTimeout(retryTimeoutRef.current);
    }

    haptics.selection();
    setScanError('');
    setReticleState('searching');
    lastScannedPayloadRef.current = null;
    setIsScannerVisible(true);
    setScanEnabled(true);
  }, []);

  const handleToggleTorch = useCallback(() => {
    haptics.tap();
    setIsTorchEnabled((currentValue) => !currentValue);
  }, []);

  const handleBarcodeScanned = useCallback(
    async ({ data }: BarcodeScanningResult) => {
      if (!alarm || !scanEnabled || isSubmitting || hasResolvedRef.current) {
        return;
      }

      const scannedAt = Date.now();
      const previousScan = lastScannedPayloadRef.current;

      if (
        previousScan &&
        previousScan.payload === data &&
        scannedAt - previousScan.scannedAt < SCAN_DEDUPE_WINDOW_MS
      ) {
        lastScannedPayloadRef.current = { ...previousScan, scannedAt };
        return;
      }

      lastScannedPayloadRef.current = { payload: data, scannedAt };
      setScanEnabled(false);

      if (data !== alarm.expectedQrPayload) {
        setScanError(liveCopy.wrongCodeDescription);
        setReticleState('rejected');
        setRejectTrigger((count) => count + 1);
        haptics.error();

        if (retryTimeoutRef.current) {
          clearTimeout(retryTimeoutRef.current);
        }

        retryTimeoutRef.current = null;
        return;
      }

      validScanInFlightRef.current = true;
      setReticleState('locked');
      haptics.success();
      await handleCompletion({
        minTransitionMs: reduceMotion ? LOCK_ON_REDUCED_TRANSITION_MS : LOCK_ON_TRANSITION_MS,
        skipSuccessHaptic: true,
      });
    },
    [alarm, handleCompletion, isSubmitting, liveCopy.wrongCodeDescription, reduceMotion, scanEnabled]
  );

  useEffect(() => {
    if (alarm && remainingSeconds === 0 && !isSubmitting && !validScanInFlightRef.current) {
      void handleMissedAlarm();
    }
  }, [alarm, handleMissedAlarm, isSubmitting, remainingSeconds]);

  const gracePeriodSeconds = alarm?.gracePeriodSeconds ?? 60;
  const countdownTone = getCountdownTone(remainingSeconds, gracePeriodSeconds);
  const toneAccent = getToneAccent(countdownTone, colors);
  const countdownProgressRatio = Math.max(
    0,
    Math.min(1, (remainingSeconds ?? gracePeriodSeconds) / gracePeriodSeconds)
  );
  const isCameraReady = permission?.granted === true;
  const cameraStatusLabel = !isCameraReady
    ? 'Camera needed'
    : reticleState === 'locked'
      ? 'Matched'
      : scanEnabled
        ? 'Ready to scan'
        : 'Reading';
  const permissionTitle =
    permission?.status === 'denied' ? 'Camera access is off' : liveCopy.permissionTitle;
  const permissionMessage =
    permission?.canAskAgain === false
      ? `${liveCopy.permissionDescription} Turn it on in Settings to continue.`
      : liveCopy.permissionDescription;

  useEffect(() => {
    if (!alarm) {
      return;
    }

    if (
      !hasResolvedRef.current &&
      countdownTone === 'danger' &&
      remainingSeconds !== null &&
      remainingSeconds > 0 &&
      !criticalHapticFiredRef.current
    ) {
      criticalHapticFiredRef.current = true;
      haptics.warning();
    }

    if (countdownTone !== 'danger') {
      criticalHapticFiredRef.current = false;
    }
  }, [alarm, countdownTone, remainingSeconds]);

  const completionMessage =
    completionStatus === 'saving'
      ? 'Confirming…'
      : completionStatus === 'confirmed'
        ? 'Checked in'
        : null;

  const confirmActionLabel =
    completionMessage ??
    (!isChecklistComplete
      ? 'Tick every item first'
      : isInstantAccessibleMode
        ? 'Confirm check-in'
        : isHolding
          ? 'Keep holding…'
          : 'Hold to confirm');

  const scanActionLabel =
    completionMessage ?? (!isChecklistComplete ? 'Tick every item first' : 'Scan proof code');

  if (isLoadingAlarm || !alarm) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.canvas }]}>
        <GlassBackdrop />
        <View style={styles.emptyWrap}>
          {isLoadingAlarm ? (
            <LoadingBlock layout="compact" title="Loading checkpoint" />
          ) : (
            <AppCard elevated style={styles.emptyCard}>
              <Text style={[TextPresets.title, { color: colors.text }]}>Checkpoint not found</Text>
              <Text style={[TextPresets.body, { color: colors.muted }]}>
                This checkpoint may have been deleted or already resolved.
              </Text>
              <AppButton label="Back to checkpoints" onPress={() => router.replace('/alarms')} />
            </AppCard>
          )}
        </View>
      </SafeAreaView>
    );
  }

  const liveInstructionCopy = isConfirmCheckpoint
    ? getCheckpointTemplate(alarm.useCaseType).confirmPrompt
    : countdownTone === 'danger'
      ? liveCopy.criticalDescription
      : countdownTone === 'warning'
        ? liveCopy.warningDescription
        : liveCopy.description;

  const eyebrowLabel = isEarly
    ? 'AHEAD OF TIME'
    : countdownTone === 'danger'
      ? 'FINAL CALL'
      : countdownTone === 'warning'
        ? 'RUNNING SHORT'
        : 'TIME TO CHECK IN';

  const activeTimeColor =
    countdownTone === 'danger'
      ? colors.danger
      : countdownTone === 'warning'
        ? colors.warning
        : urgentText;

  if (!isScannerVisible) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: urgentBackground }]}>
        {/* Outside the padded screen, so it also covers the status bar and home indicator areas. */}
        <GlassBackdrop />
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <View style={styles.activeScreen}>
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.activeContent}
            showsVerticalScrollIndicator={false}
            style={styles.activeScroll}>
            <View style={styles.activeHeader}>
              <GlassSurface material="control" style={styles.livePill}>
                <View style={[styles.liveDot, { backgroundColor: toneAccent }]} />
                <Text maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE} style={[styles.livePillText, { color: urgentText }]}>{isEarly ? 'EARLY CHECK-IN' : 'CHECKPOINT LIVE'}</Text>
              </GlassSurface>
              <View style={styles.windowPill}>
                <Ionicons color={urgentTextSoft} name="timer-outline" size={14} />
                <Text maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE} style={[styles.windowPillText, { color: urgentTextSoft }]}>
                  {Math.ceil(gracePeriodSeconds / 60)} MIN WINDOW
                </Text>
              </View>
            </View>

            <View style={styles.activeHeroCopy}>
              <Text maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE} style={[styles.activeEyebrow, { color: toneAccent }]}>{eyebrowLabel}</Text>
              <Text
                adjustsFontSizeToFit
                maxFontSizeMultiplier={TITLE_MAX_FONT_SCALE}
                minimumFontScale={0.7}
                numberOfLines={3}
                style={[styles.activeTitle, { color: urgentText }]}>
                {alarm.label}
              </Text>
              <Text
                maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE}
                style={[styles.activeDescription, { color: urgentTextSoft }]}>
                {liveInstructionCopy}
              </Text>
            </View>

            <View
              style={[
                styles.timerContainer,
                checklistItems.length > 0 && styles.timerContainerCompact,
              ]}>
              <View
                style={[styles.timerStage, checklistItems.length > 0 && styles.timerStageCompact]}>
                <AmbientTimerHalo
                  active={completionStatus === 'idle' && (remainingSeconds ?? 0) > 0}
                  colors={colors}
                  reduceMotion={reduceMotion}
                  tone={countdownTone}
                />
                <View pointerEvents="none" style={styles.timerAura}>
                  <CircularTimerRing
                    activeColor={toneAccent}
                    progress={countdownProgressRatio}
                    trackColor={colors.border}
                  />
                </View>
                <View style={styles.timerOrb}>
                  <GlassSurface
                    tone={
                      countdownTone === 'danger'
                        ? 'danger'
                        : countdownTone === 'warning'
                          ? 'warning'
                          : 'primary'
                    }
                    style={styles.timerOrbInner}>
                    <Text maxFontSizeMultiplier={TIMER_MAX_FONT_SCALE} style={[styles.timerLabel, { color: urgentTextSoft }]}>{isEarly ? 'OPENS IN' : 'TIME REMAINING'}</Text>
                    <Text
                      accessibilityLabel={
                        isEarly
                          ? `Opens in ${opensInSeconds} seconds. You can check in now.`
                          : `${remainingSeconds ?? alarm.gracePeriodSeconds} seconds left`
                      }
                      accessibilityLiveRegion="none"
                      adjustsFontSizeToFit
                      maxFontSizeMultiplier={TIMER_MAX_FONT_SCALE}
                      numberOfLines={1}
                      style={[styles.activeTime, { color: activeTimeColor }]}>
                      {formatRemainingClock(opensInSeconds ?? remainingSeconds, alarm.gracePeriodSeconds)}
                    </Text>
                  </GlassSurface>
                </View>
              </View>

              <CountdownUrgencyBar
                colors={colors}
                progress={countdownProgressRatio}
                reduceMotion={reduceMotion}
                tone={countdownTone}
              />
            </View>

            {checklistItems.length > 0 ? (
              <GlassSurface material="sheet" style={styles.checklistPanel}>
                <View style={styles.checklistHeader}>
                  <Text style={[styles.checklistTitle, { color: urgentText }]}>Before you finish</Text>
                  <Animated.View
                    style={[
                      styles.checklistCountPill,
                      {
                        backgroundColor: isChecklistComplete
                          ? colors.successSurface
                          : withAlpha(colors.border, '44'),
                      },
                      checklistBadgeStyle,
                    ]}>
                    <Text
                      style={[
                        styles.checklistCount,
                        { color: isChecklistComplete ? colors.success : urgentTextSoft },
                      ]}>
                      {checkedItemCount}/{checklistItems.length}
                    </Text>
                  </Animated.View>
                </View>
                {checklistItems.map((item) => (
                  <ChecklistItemRow
                    colors={colors}
                    disabled={isSubmitting}
                    isChecked={checkedItemIds.has(item.id)}
                    item={item}
                    key={item.id}
                    onToggle={toggleChecklistItem}
                    reduceMotion={reduceMotion}
                  />
                ))}
              </GlassSurface>
            ) : null}
          </ScrollView>

          <View style={styles.activeActions}>
            <LinearGradient
              colors={[withAlpha(urgentBackground, '00'), withAlpha(urgentBackground, 'E6')]}
              pointerEvents="none"
              style={styles.activeActionsFade}
            />
            {isConfirmCheckpoint ? (
              <HoldToConfirmButton
                actionForeground={actionForeground}
                actionGradient={actionGradient}
                busy={completionStatus === 'saving'}
                disabled={isSubmitting || !isChecklistComplete}
                isInstantAccessibleMode={isInstantAccessibleMode}
                label={confirmActionLabel}
                onConfirm={handleConfirmLockIn}
                onEarlyRelease={handleEarlyHoldRelease}
                onHoldingChange={handleHoldingChange}
                resetKey={holdResetKey}
              />
            ) : (
              <Pressable
                accessibilityHint={!isChecklistComplete ? 'Tick every checklist item first' : undefined}
                accessibilityLabel={scanActionLabel}
                accessibilityRole="button"
                accessibilityState={{
                  busy: completionStatus === 'saving',
                  disabled: isSubmitting || !isChecklistComplete,
                }}
                disabled={isSubmitting || !isChecklistComplete}
                onPress={() => {
                  void handleStartScanner();
                }}
                style={({ pressed }) => [
                  styles.activePrimaryButton,
                  { opacity: isSubmitting || !isChecklistComplete ? 0.55 : 1 },
                  pressed && styles.pressed,
                ]}>
                <LinearGradient colors={actionGradient} style={StyleSheet.absoluteFillObject} />
                <View style={styles.scanButtonIcon}>
                  <Ionicons color={actionForeground} name="scan-outline" size={22} />
                </View>
                <Text maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE} style={[styles.activePrimaryButtonText, { color: actionForeground }]}>
                  {scanActionLabel}
                </Text>
              </Pressable>
            )}

            {snoozeMinutes >= 1 ? (
              <Pressable
                accessibilityHint="Sends one more reminder before the window closes. It does not count as done."
                accessibilityRole="button"
                disabled={isSubmitting}
                onPress={() => {
                  void handleSnooze();
                }}
                style={({ pressed }) => [
                  styles.snoozeButton,
                  { borderColor: colors.border, opacity: isSubmitting ? 0.55 : 1 },
                  pressed && styles.pressed,
                ]}>
                <Ionicons color={urgentText} name="time-outline" size={18} />
                <Text maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE} style={[styles.snoozeButtonText, { color: urgentText }]}>
                  Remind me in {snoozeMinutes} min
                </Text>
              </Pressable>
            ) : null}

            <View style={styles.activeLockRow}>
              <Ionicons
                color={urgentTextSoft}
                name={isConfirmCheckpoint ? 'information-circle-outline' : 'lock-closed-outline'}
                size={13}
              />
              <Text maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE} style={[styles.activeLockText, { color: urgentTextSoft }]}>
                {showHoldHint
                  ? 'Keep holding for a moment to confirm.'
                  : isEarly
                    ? `Checking in now counts for ${formatAlarmRuntimeTime(alarm)}. You won’t be reminded again.`
                  : isConfirmCheckpoint
                    ? 'Only counts once you check in. Snoozing does not.'
                    : 'Only the linked code can clear this checkpoint'}
              </Text>
            </View>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: urgentBackground }]}>
      <StatusBar style="light" />
      <View style={styles.scannerScreen}>
        {isCameraReady ? (
          <ProofCodeCamera
            barcodeTypes={PROOF_CODE_BARCODE_TYPES}
            enableTorch={isTorchEnabled}
            onBarcodeScanned={scanEnabled ? handleBarcodeScanned : undefined}
            style={styles.camera}
          />
        ) : (
          <View style={styles.permissionState}>
            <GlassBackdrop />
            <GlassSurface material="sheet" style={styles.permissionSheet}>
              <Text style={[styles.permissionTitle, { color: urgentText }]}>
                {permissionTitle}
              </Text>
              <Text style={[styles.permissionDescription, { color: urgentTextSoft }]}>
                {permissionMessage}
              </Text>
              <AppButton
                disabled={isSubmitting}
                label={permission?.canAskAgain === false ? 'Open settings' : 'Allow camera'}
                onPress={handleCameraAccess}
                textStyle={styles.primaryButtonText}
              />
            </GlassSurface>
          </View>
        )}

        {isCameraReady ? (
          <ProofScannerReticle rejectTrigger={rejectTrigger} state={reticleState} />
        ) : null}

        <View style={styles.scannerTopBar}>
          <Pressable
            accessibilityLabel="Close scanner"
            accessibilityRole="button"
            onPress={() => {
              haptics.selection();
              setIsScannerVisible(false);
              setScanError('');
              setReticleState('searching');
              setScanEnabled(true);
            }}
            style={({ pressed }) => [styles.scannerIconButton, pressed && styles.pressed]}>
            <GlassMaterial camera material="control" radius={Radius.pill} />
            <Ionicons color="#F7FAFC" name="close" size={26} />
          </Pressable>
          <GlassSurface camera material="control" style={styles.scannerTitleWrap}>
            <View style={styles.scannerTitleRow}>
              <Text style={styles.scannerTitle}>Scan proof code</Text>
              <View
                style={[
                  styles.scannerTimerBadge,
                  {
                    backgroundColor:
                      countdownTone === 'danger'
                        ? withAlpha(colors.danger, '40')
                        : countdownTone === 'warning'
                          ? withAlpha(colors.warning, '38')
                          : 'rgba(255, 255, 255, 0.14)',
                  },
                ]}>
                <Text
                  style={[
                    styles.scannerTimerText,
                    {
                      color:
                        countdownTone === 'danger'
                          ? '#FFD5D5'
                          : countdownTone === 'warning'
                            ? '#FFE5B4'
                            : '#FAF2E6',
                    },
                  ]}>
                  {formatRemainingClock(remainingSeconds, alarm.gracePeriodSeconds)}
                </Text>
              </View>
            </View>
            <Text accessibilityLiveRegion="polite" numberOfLines={1} style={styles.scannerSubtitle}>
              {completionMessage ?? `${placeObjectLabel} · ${cameraStatusLabel}`}
            </Text>
          </GlassSurface>
          <Pressable
            accessibilityLabel={isTorchEnabled ? 'Turn flash off' : 'Turn flash on'}
            accessibilityRole="button"
            accessibilityState={{ selected: isTorchEnabled }}
            disabled={!isCameraReady}
            onPress={handleToggleTorch}
            style={({ pressed }) => [
              styles.scannerIconButton,
              !isCameraReady && styles.disabledIcon,
              pressed && styles.pressed,
            ]}>
            <GlassMaterial camera material="control" radius={Radius.pill} />
            <Ionicons
              color={isTorchEnabled ? '#FFBE90' : '#F7FAFC'}
              name={isTorchEnabled ? 'flash' : 'flash-outline'}
              size={22}
            />
          </Pressable>
        </View>

        {isCameraReady && !scanError ? (
          <GlassSurface
            camera
            material="control"
            pointerEvents="none"
            style={styles.instructionSurface}>
            <Text style={styles.scannerHint}>
              {reticleState === 'locked'
                ? 'Proof matched — locking in…'
                : completionMessage ?? SCANNER_DISTANCE_HINT}
            </Text>
          </GlassSurface>
        ) : null}

        {scanError ? (
          <GlassSurface material="sheet" tone="danger" style={styles.wrongCodeSheet}>
            <View style={styles.wrongCodeHeader}>
              <View style={[styles.wrongCodeIcon, { backgroundColor: colors.danger }]}>
                <Text style={styles.wrongCodeIconText}>!</Text>
              </View>
              <View style={styles.wrongCodeCopy}>
                <Text style={[styles.wrongCodeTitle, { color: colors.danger }]}>Wrong code</Text>
                <Text style={[styles.wrongCodeBody, { color: colors.textSoft }]}>
                  This code does not match the required checkpoint.
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.requiredCard,
                { borderColor: colors.border, backgroundColor: colors.card },
              ]}>
              <View style={styles.requiredLeading}>
                <Ionicons color={colors.primary} name="location-outline" size={20} />
              </View>
              <View style={styles.requiredCopy}>
                <Text style={[styles.requiredLabel, { color: colors.textSoft }]}>
                  REQUIRED TARGET
                </Text>
                <Text numberOfLines={1} style={[styles.requiredValue, { color: colors.text }]}>
                  {placeObjectLabel}
                </Text>
                <Text style={[styles.requiredHint, { color: colors.textSoft }]}>
                  Scan the exact code linked to this checkpoint.
                </Text>
              </View>
            </View>

            <View style={styles.wrongCodeActions}>
              <AppButton
                icon="refresh"
                label="Scan again"
                onPress={handleRetryScan}
                size="compact"
                style={styles.wrongCodePrimaryAction}
              />
              {isCameraReady && !isTorchEnabled ? (
                <AppButton
                  icon="flash-outline"
                  label="Flash"
                  onPress={() => {
                    handleToggleTorch();
                    handleRetryScan();
                  }}
                  size="compact"
                  variant="secondary"
                />
              ) : null}
            </View>
          </GlassSurface>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  pressed: {
    opacity: 0.82,
  },
  activeScreen: {
    backgroundColor: 'transparent',
    flex: 1,
    overflow: 'hidden',
    paddingBottom: Spacing.lg,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.md,
    position: 'relative',
  },
  activeScroll: {
    flex: 1,
  },
  activeContent: {
    flexGrow: 1,
    gap: 12,
    paddingBottom: Spacing.xl,
    width: '100%',
  },
  activeHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 38,
  },
  livePill: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  liveDot: {
    borderRadius: Radius.pill,
    height: 7,
    width: 7,
  },
  livePillText: {
    fontFamily: Fonts.rounded,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1,
    lineHeight: 13,
  },
  windowPill: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  windowPillText: {
    fontFamily: Fonts.rounded,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
    lineHeight: 13,
  },
  activeHeroCopy: {
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.md,
    paddingTop: 2,
  },
  activeEyebrow: {
    fontFamily: Fonts.rounded,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.4,
    lineHeight: 15,
  },
  activeTitle: {
    fontFamily: Fonts.serif,
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: -0.9,
    lineHeight: 42,
    textAlign: 'center',
  },
  activeTime: {
    ...ClockType,
    fontSize: 48,
    fontWeight: '900',
    letterSpacing: -1.2,
    lineHeight: 58,
    textAlign: 'center',
  },
  activeDescription: {
    ...TextPresets.body,
    fontSize: 13,
    lineHeight: 19,
    maxWidth: 300,
    textAlign: 'center',
  },
  timerContainer: {
    alignItems: 'center',
    gap: 6,
  },
  timerContainerCompact: {
    gap: 2,
  },
  timerStage: {
    alignItems: 'center',
    height: 270,
    justifyContent: 'center',
    position: 'relative',
    width: 270,
  },
  timerStageCompact: {
    height: 216,
    transform: [{ scale: 0.8 }],
  },
  ambientHaloStage: {
    alignItems: 'center',
    height: 312,
    justifyContent: 'center',
    position: 'absolute',
    width: 312,
  },
  ambientHaloOuter: {
    borderRadius: 156,
    height: 306,
    position: 'absolute',
    width: 306,
  },
  ambientHaloInner: {
    borderRadius: 136,
    height: 268,
    overflow: 'hidden',
    position: 'absolute',
    width: 268,
  },
  urgencyBarTrack: {
    borderRadius: Radius.pill,
    height: 5,
    overflow: 'hidden',
    width: 184,
  },
  urgencyBarFill: {
    borderRadius: Radius.pill,
    height: '100%',
    overflow: 'hidden',
    width: '100%',
  },
  checklistPanel: {
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: 4,
    paddingHorizontal: 14,
    paddingVertical: 12,
    width: '100%',
  },
  checklistHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 4,
  },
  checklistTitle: {
    flexShrink: 1,
    fontFamily: Fonts.rounded,
    fontSize: 13,
    fontWeight: '900',
    lineHeight: 18,
  },
  checklistCountPill: {
    borderRadius: Radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  checklistCount: {
    ...ClockType,
    fontSize: 12,
    fontWeight: '800',
    lineHeight: 16,
  },
  checklistRowShell: {
    borderRadius: Radius.sm,
    overflow: 'hidden',
    position: 'relative',
  },
  checklistRowTint: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: Radius.sm,
  },
  checklistRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    minHeight: 44,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  checklistLabel: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  checklistLabelChecked: {
    textDecorationLine: 'line-through',
  },
  snoozeButton: {
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 52,
    paddingHorizontal: 18,
  },
  snoozeButtonText: {
    fontFamily: Fonts.rounded,
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 20,
  },
  timerBurstRing: {
    borderRadius: TIMER_RING_SIZE / 2,
    borderWidth: 2,
    height: TIMER_RING_SIZE,
    position: 'absolute',
    width: TIMER_RING_SIZE,
  },
  timerAura: {
    height: 252,
    position: 'absolute',
    width: 252,
  },
  circularTimerRing: {
    height: TIMER_RING_SIZE,
    position: 'relative',
    width: TIMER_RING_SIZE,
  },
  timerRingSegment: {
    borderRadius: Radius.pill,
    height: 8,
    position: 'absolute',
    width: 2,
  },
  timerOrb: {
    borderRadius: 116,
    height: 226,
    overflow: 'hidden',
    width: 226,
  },
  timerOrbInner: {
    alignItems: 'center',
    borderRadius: 116,
    flex: 1,
    gap: 5,
    justifyContent: 'center',
    padding: Spacing.lg,
  },
  timerLabel: {
    fontFamily: Fonts.rounded,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.25,
    lineHeight: 14,
  },
  activeActions: {
    gap: 11,
    paddingTop: Spacing.sm,
    width: '100%',
  },
  activeActionsFade: {
    height: Spacing.xl,
    left: 0,
    position: 'absolute',
    right: 0,
    top: -Spacing.xl,
  },
  activePrimaryButton: {
    alignItems: 'center',
    borderRadius: 20,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'center',
    minHeight: 72,
    overflow: 'hidden',
    paddingHorizontal: 18,
  },
  holdPillButton: {
    borderRadius: Radius.pill,
  },
  activePrimaryButtonText: {
    fontFamily: Fonts.rounded,
    fontSize: 16,
    fontWeight: '900',
    lineHeight: 20,
  },
  scanButtonIcon: {
    alignItems: 'center',
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  activeLockRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs,
    justifyContent: 'center',
  },
  activeLockText: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
    textAlign: 'center',
  },
  scannerScreen: {
    backgroundColor: '#0D1726',
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  scannerTopBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: Spacing.lg,
    position: 'absolute',
    right: Spacing.lg,
    top: Spacing.md,
  },
  scannerIconButton: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  disabledIcon: {
    opacity: 0.35,
  },
  scannerTitleWrap: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    flex: 1,
    gap: 2,
    marginHorizontal: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  scannerTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
    justifyContent: 'center',
  },
  scannerTimerBadge: {
    borderRadius: Radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  scannerTimerText: {
    ...ClockType,
    fontSize: 12,
    fontWeight: '800',
    lineHeight: 16,
  },
  scannerTitle: {
    color: '#F7FAFC',
    fontFamily: Fonts.rounded,
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 19,
    textAlign: 'center',
  },
  scannerSubtitle: {
    color: '#C6CED8',
    fontFamily: Fonts.sans,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 15,
    textAlign: 'center',
  },
  instructionSurface: {
    bottom: Spacing.xl,
    left: Spacing.xl,
    padding: Spacing.lg,
    position: 'absolute',
    right: Spacing.xl,
  },
  scannerHint: {
    ...TextPresets.label,
    color: '#FAF2E6',
    textAlign: 'center',
  },
  wrongCodeSheet: {
    borderRadius: 24,
    borderWidth: 1,
    bottom: Spacing.lg,
    gap: Spacing.md,
    left: Spacing.lg,
    padding: Spacing.lg,
    position: 'absolute',
    right: Spacing.lg,
  },
  wrongCodeHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  wrongCodeIcon: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    height: 34,
    justifyContent: 'center',
    marginTop: 1,
    width: 34,
  },
  wrongCodeIconText: {
    color: '#FFFFFF',
    fontFamily: Fonts.rounded,
    fontSize: 21,
    fontWeight: '900',
    lineHeight: 24,
  },
  wrongCodeCopy: {
    flex: 1,
    gap: 2,
  },
  wrongCodeTitle: {
    fontFamily: Fonts.rounded,
    fontSize: 18,
    fontWeight: '900',
    lineHeight: 23,
  },
  wrongCodeBody: {
    ...TextPresets.body,
    fontSize: 13,
    lineHeight: 18,
  },
  requiredCard: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    padding: Spacing.md,
  },
  requiredLeading: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 24,
  },
  requiredCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  requiredLabel: {
    ...TextPresets.eyebrow,
  },
  requiredValue: {
    ...TextPresets.label,
    flex: 1,
  },
  requiredHint: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  wrongCodeActions: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  wrongCodePrimaryAction: {
    flex: 1,
  },
  emptyWrap: {
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.xl,
  },
  emptyCard: {
    gap: Spacing.md,
  },
  permissionSheet: {
    alignSelf: 'stretch',
    gap: Spacing.md,
    padding: Spacing.xl,
  },
  permissionState: {
    alignItems: 'flex-start',
    flex: 1,
    gap: Spacing.md,
    justifyContent: 'center',
    padding: Spacing.xl,
  },
  permissionTitle: {
    ...TextPresets.title,
  },
  permissionDescription: {
    ...TextPresets.body,
    maxWidth: 320,
  },
  camera: {
    ...StyleSheet.absoluteFillObject,
  },
  primaryButtonText: {
    fontFamily: Fonts.rounded,
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
});
