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
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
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
import { EmergencyStop, EmergencyStopSaveResult } from '@/components/emergency-stop';
import { WalkPrompt } from '@/components/walk-prompt';
import { AppButton } from '@/components/ui/app-button';
import { AppCard } from '@/components/ui/app-card';
import { GlassMaterial, GlassSurface } from '@/components/ui/glass-surface';
import { RollingClock } from '@/components/ui/clock-text';
import { CountdownDial } from '@/components/ui/countdown-dial';
import { Plot } from '@/components/ui/plot';
import { LoadingBlock } from '@/components/ui/loading-block';
import { Spinner } from '@/components/ui/spinner';
import {
  HOLD_TO_CONFIRM_DURATION_MS,
  checklistSpring,
  dockSpring,
  pressInTiming,
} from '@/constants/motion';
import {
  AppColors,
  ClockType,
  TabularType,
  Fonts,
  Gutter,
  Radius,
  Spacing,
  TextPresets,
  Colors, getAppColors,
  withAlpha,
} from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useShownSteps, useWalkedSteps } from '@/hooks/use-walked-steps';
import { endRingsForRun, getAttentionOnThisPhone, getNextRingInRun, silenceRings } from '@/lib/alarm-engine';
import {
  createNextAlarmDateForSchedule,
  formatAlarmRuntimeTime,
  getAlarmById,
  getAlarmDeadlineTimestamp,
  getAlarmPhase,
  hydrateAlarmRuntimeForCurrentUser,
  readAlarmStore,
  readLocalAlarmStore,
  resolveAlarm,
  updateAlarm,
} from '@/lib/alarms';
import { getRepeatRule } from '@/lib/alarm-schedule';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { cancelSystemAlarm, listSystemAlarms, silenceSystemAlarm } from '@/lib/checkpoint-alarm';
import { getProof } from '@/lib/checkpoint-completion';
import { STEPS_TO_WALK, getCatchUpMs, hasWalkedEnough } from '@/lib/checkpoint-steps-plan';
import { closeTagSheet, isTagReaderAvailable, readTag } from '@/lib/checkpoint-tag';
import { getTagCheckIn } from '@/lib/checkpoint-tag-plan';
import { getCheckpointLiveCopy, getCheckpointTemplate, getUnscannedPrompt } from '@/lib/checkpoint-templates';
import { readCheckedItemIds, saveCheckedItemIds } from '@/lib/checklist-progress';
import { canCheckInEarly, getEarlyCheckInLead } from '@/lib/early-check-in';
import { pickRingsToStop } from '@/lib/emergency-stop-plan';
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
import { waitAtMost } from '@/lib/social/connection-plan';
import { isOutcomeShared } from '@/lib/social/settings';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm, ChecklistItem, FailureHistoryEntry, ShownProofMethod } from '@/types/alarm';

type CountdownTone = 'primary' | 'warning' | 'danger';

const SCAN_DEDUPE_WINDOW_MS = 3000;
const PRACTICE_TO_FIRST_REMINDER_BUFFER_MS = 15 * 60 * 1000;
const TIMER_MAX_FONT_SCALE = 1.15;
const TITLE_MAX_FONT_SCALE = 1.2;
const HEADER_MAX_FONT_SCALE = 1.3;
const ACTION_MAX_FONT_SCALE = 1.5;
const LOCK_ON_TRANSITION_MS = 360;
const LOCK_ON_REDUCED_TRANSITION_MS = 120;
/** The full ring stays in view for a moment before the screen moves on. */
const WALKED_PAUSE_MS = 600;
/** Ending the rings is work on this phone only, so past this something is wrong. */
const END_RINGS_WAIT_MS = 1500;
const END_RINGS_RECHECK_MS = 300;
const LOCAL_READ_WAIT_MS = 1000;
const NEXT_RING_READ_INTERVAL_MS = 5000;
const HOLD_HINT_MS = 4000;
/** About how wide the longest ring line is at the normal text size. */
const RING_LINE_WIDTH = 300;

function waitMs(durationMs: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, durationMs);
  });
}

/** What is known about this checkpoint's real alarms on this phone. */
type RunRings = {
  isAlarm: boolean;
  /** Also true for rings left from before the choice or the access changed. */
  canStop: boolean;
  nextRingAtMs: number | null;
};

const NO_RINGS: RunRings = { isAlarm: false, canStop: false, nextRingAtMs: null };

function hasRingsToStop(alarmId: string, run: Alarm | null) {
  try {
    const { cancelIds, silenceIds } = pickRingsToStop(listSystemAlarms(), alarmId, run, Date.now());
    return cancelIds.length + silenceIds.length > 0;
  } catch {
    return false;
  }
}

function readRunRings(alarm: Alarm): RunRings {
  const isAlarm = getAttentionOnThisPhone(alarm) === 'alarm';
  return {
    isAlarm,
    canStop: isAlarm || hasRingsToStop(alarm.id, alarm),
    nextRingAtMs: isAlarm ? getNextRingInRun(alarm) : null,
  };
}

/** Ends the rings of this run, and only this run. False when iOS still holds one afterwards. */
async function endRings(alarmId: string, run: Alarm | null) {
  if (run) {
    await waitAtMost(endRingsForRun(run), END_RINGS_WAIT_MS).catch(() => null);
  }

  // Looks again at what iOS holds, because "the alarm is off" has to be true.
  try {
    const { cancelIds, silenceIds } = pickRingsToStop(listSystemAlarms(), alarmId, run, Date.now());
    let hasFailed = false;
    const attempt = (stop: (id: string) => void) => (id: string) => {
      try {
        stop(id);
      } catch {
        // Also thrown for one that is already gone.
        hasFailed = true;
      }
    };
    cancelIds.forEach(attempt(cancelSystemAlarm));
    silenceIds.forEach(attempt(silenceSystemAlarm));

    if (!hasFailed) {
      return true;
    }

    await waitMs(END_RINGS_RECHECK_MS);
    const left = pickRingsToStop(listSystemAlarms(), alarmId, run, Date.now());
    return left.cancelIds.length + left.silenceIds.length === 0;
  } catch {
    return false;
  }
}

/** Compares by moment, because an account writes the same time differently. */
function isMissOfRun(entry: FailureHistoryEntry, run: Alarm) {
  return (
    entry.alarmId === run.id &&
    new Date(entry.scheduledFor ?? '').getTime() === new Date(run.scheduledFor ?? '').getTime()
  );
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

  if (nextScheduled.isNothingSet) {
    throw new Error('iOS didn’t set the alarm, and notifications are off. Open the checkpoint and save it again.');
  }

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

function formatMinutesLeft(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes} min` : `${seconds} s`;
}

function getToneAccent(tone: CountdownTone, colors: AppColors) {
  if (tone === 'danger') {
    return colors.danger;
  }

  if (tone === 'warning') {
    return colors.warning;
  }

  return colors.accent;
}

function formatRemainingClock(seconds: number | null, fallbackSeconds: number) {
  const safeSeconds = Math.max(0, seconds ?? fallbackSeconds);
  const minutes = Math.floor(safeSeconds / 60);
  const remainderSeconds = safeSeconds % 60;

  return `${minutes.toString().padStart(2, '0')}:${remainderSeconds.toString().padStart(2, '0')}`;
}

/** Continues Today's dial: the new one starts where that one was and settles into its own place. */
function DialEntrance({ origin, children }: { origin?: string; children: React.ReactNode }) {
  const stage = useRef<ViewInstance>(null);
  const start = useSharedValue({ x: 0, y: 0, scale: 1 });
  const progress = useSharedValue(origin ? 0 : 1);
  const entrance = useAnimatedStyle(() => {
    const p = progress.get();
    const from = start.get();
    return {
      transform: [
        { translateX: from.x * (1 - p) },
        { translateY: from.y * (1 - p) },
        { scale: from.scale + (1 - from.scale) * p },
      ],
    };
  });
  useEffect(() => {
    const [centreX, centreY, dialWidth] = (origin ?? '').split(',').map(Number);
    if (!origin || ![centreX, centreY, dialWidth].every(Number.isFinite) || !stage.current) {
      progress.set(1);
      return;
    }
    stage.current.measureInWindow((x, y, width, height) => {
      if (!width) {
        progress.set(1);
        return;
      }
      start.set({ x: centreX - x - width / 2, y: centreY - y - height / 2, scale: dialWidth / width });
      progress.set(withTiming(1, { duration: 520, easing: Easing.bezier(0.3, 0, 0.1, 1) }));
    });
  }, [origin, progress, start]);

  return (
    <View ref={stage} collapsable={false}>
      <Animated.View style={entrance}>{children}</Animated.View>
    </View>
  );
}

function formatClockTime(timestamp: number, showSeconds = false) {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: 'numeric', minute: '2-digit', second: showSeconds ? '2-digit' : undefined,
  });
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

  const iconAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: iconScale.get() }],
  }));

  const labelAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(checkedTint.get(), [0, 1], [1, 0.86]),
  }));

  return (
    <Animated.View style={[styles.checklistRowShell, rowAnimatedStyle]}>
      <Pressable
        accessibilityLabel={item.label}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: isChecked, disabled }}
        disabled={disabled}
        onPress={() => onToggle(item.id)}
        style={({ pressed }) => [styles.checklistRow, { borderTopColor: colors.line }, pressed && styles.pressed]}>
        <Animated.View style={iconAnimatedStyle}>
          <Plot size={20} status={isChecked ? 'cleared' : 'upcoming'} />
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
  actionColor,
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
  actionColor: string;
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
  const isPressedSV = useSharedValue(0);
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

  const holdGesture = useMemo(() => {
    // Runs once per press, however many of the callbacks below report that it ended.
    const release = () => {
      'worklet';
      if (isPressedSV.get() === 0) return;
      isPressedSV.set(0);
      const didComplete = completedSV.get() === 1;
      if (!didComplete) {
        holdProgress.set(withTiming(0, { duration: 150, easing: Easing.out(Easing.quad) }));
        pressScale.set(withSpring(1, dockSpring));
      }
      scheduleOnRN(handleHoldFinalize, didComplete);
    };

    return Gesture.LongPress()
      .enabled(!disabled && !isInstantAccessibleMode)
      .minDuration(HOLD_TO_CONFIRM_DURATION_MS)
      .maxDistance(28)
      .shouldCancelWhenOutside(true)
      .onBegin(() => {
        isPressedSV.set(1);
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
      // On iOS 26 a press that ends early never reaches onFinalize, which left the button filled and
      // asking to keep holding. The finger lifting is reported either way.
      .onTouchesUp(release)
      .onTouchesCancelled(release)
      .onFinalize(release);
  }, [
    completedSV,
    disabled,
    handleHoldBegin,
    handleHoldFinalize,
    handleHoldLockIn,
    holdProgress,
    isInstantAccessibleMode,
    isPressedSV,
    pressScale,
  ]);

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
          pressed && styles.pressed,
        ]}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: actionColor }]} />
        {busy ? <Spinner color={actionForeground} size={22} /> : null}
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
          containerAnimatedStyle,
        ]}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: actionColor }]} />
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
        {busy ? <Spinner color={actionForeground} size={22} /> : null}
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
  const params = useLocalSearchParams<{ alarmId?: string; autoOpenScanner?: string; dial?: string }>();
  const openedAlarmId = params.alarmId;
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const { reduceMotion } = useMaterialPreferences();
  const isDark = colorScheme === 'dark';
  const { fontScale, height: windowHeight, width: windowWidth } = useWindowDimensions();
  const urgentBackground = colors.canvas;
  const urgentText = colors.text;
  const urgentTextSoft = colors.textSoft;

  const [alarm, setAlarm] = useState<Alarm | null>(null);
  /** This phone's own copy, for stopping the alarm while the rest still loads. */
  const [localAlarm, setLocalAlarm] = useState<Alarm | null>(null);
  const [rings, setRings] = useState<RunRings>(NO_RINGS);
  const [isStopOpen, setIsStopOpen] = useState(false);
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
  /** The run whose steps couldn't be saved by themselves, so a button takes over. */
  const [unsavedWalk, setUnsavedWalk] = useState('');
  const [isReadingTag, setIsReadingTag] = useState(false);
  const [tagProblem, setTagProblem] = useState('');
  const [isTagBroken, setIsTagBroken] = useState(false);
  const [permission, requestPermission, getPermission] = useCameraPermissions();

  const hasResolvedRef = useRef(false);
  /** The steps check in by themselves once per run. */
  const walkedRunRef = useRef('');
  const hasRequestedPermissionRef = useRef(false);
  const retryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScannedPayloadRef = useRef<{ payload: string; scannedAt: number } | null>(null);
  const validScanInFlightRef = useRef(false);
  const criticalHapticFiredRef = useRef(false);
  const hasAutoOpenedScannerRef = useRef(false);
  const restoredItemIdsRef = useRef<string[]>([]);
  /** The run whose alarm was ended without a check-in, so its miss says so even if saving it takes two tries. */
  const emergencyStopRef = useRef<{ alarmId: string; scheduledFor?: string; at: string } | null>(null);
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
    setLocalAlarm(null);
    setRings(NO_RINGS);
    let isLoaded = false;
    // The full load below can wait for the network. Stopping the alarm must not.
    const loadLocalAlarm = async (alarmId: string) => {
      const store = await waitAtMost(readLocalAlarmStore(), LOCAL_READ_WAIT_MS).catch(() => null);
      if (!mounted || isLoaded) return;
      const local = store?.alarms.find((candidate) => candidate.id === alarmId);
      if (!local) {
        setRings({ ...NO_RINGS, canStop: hasRingsToStop(alarmId, null) });
      } else if (getAlarmPhase(local) === 'ringing') {
        setLocalAlarm(local);
        setRings(readRunRings(local));
      }
    };
    if (params.alarmId) void loadLocalAlarm(params.alarmId);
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
        // Stopped while this was loading: that run is being saved as missed.
        if (!mounted || (hasResolvedRef.current && emergencyStopRef.current?.alarmId === params.alarmId)) return;
        // A stale or hand-typed link can land here before the run starts. Confirming then would
        // record a clear for a check-in that has not opened, so show the checkpoint instead.
        if (result && isNotYetDue(result)) {
          router.replace(`/checkpoint/${result.id}`);
          return;
        }
        setAlarm(result);
        // Together with the checkpoint, so the buttons are in place from the first frame.
        if (result) {
          isLoaded = true;
          setRings(readRunRings(result));
        }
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
    setTagProblem('');
    setIsTagBroken(false);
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

  // Nobody should have to find a code with a siren in their hand. It needs only the id, so it does not
  // wait for the checkpoint to load. Later rings still come.
  useFocusEffect(
    useCallback(() => {
      if (!openedAlarmId) return;
      const silence = () => void silenceRings(openedAlarmId).catch(() => null);
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') silence();
      });
      silence();
      return () => subscription.remove();
    }, [openedAlarmId])
  );

  // Mirror the live grace countdown onto the Lock Screen / Dynamic Island.
  useEffect(() => {
    if (alarm) {
      void startOrUpdateCheckpointActivity(alarm);
    }
  }, [alarm]);

  const liveCopy = useMemo(() => getCheckpointLiveCopy(alarm ?? {}), [alarm]);
  const placeObjectLabel = alarm?.placeObject?.trim() || alarm?.label || 'the saved place or object';
  const proof = alarm ? getProof(alarm) : 'confirm';
  const runKey = `${alarm?.id}:${alarm?.scheduledFor}`;
  const walk = useWalkedSteps({ isOn: proof === 'walk', runKey, scheduledFor: alarm?.scheduledFor });
  const shownSteps = useShownSteps(walk.steps, { reduceMotion });
  const canReadTag = proof === 'tag' && isTagReaderAvailable() && !isTagBroken;
  /** What the bottom of the screen offers. A phone that can't do what was asked gets the button. */
  const action =
    proof === 'walk'
      ? walk.mode === 'button'
        ? 'hold'
        : walk.mode
      : proof === 'tag'
        ? canReadTag
          ? 'tag'
          : 'hold'
        : proof === 'scan'
          ? 'scan'
          : 'hold';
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

    let known: RunRings | null = null;
    let readAt = 0;
    const updateRings = (force = false) => {
      const now = Date.now();
      const hasRung = known?.nextRingAtMs != null && now >= known.nextRingAtMs;
      if (known && !force && !hasRung && now - readAt < NEXT_RING_READ_INTERVAL_MS) return;
      const next = readRunRings(alarm);
      known = next;
      readAt = now;
      setRings((current) =>
        current.isAlarm === next.isAlarm &&
        current.canStop === next.canStop &&
        current.nextRingAtMs === next.nextRingAtMs
          ? current
          : next
      );
    };

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        updateRemainingSeconds();
        updateRings(true);
      }
    });
    updateRemainingSeconds();
    updateRings();

    const interval = setInterval(() => {
      updateRemainingSeconds();
      updateRings();
    }, 1000);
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
    async (options?: { minTransitionMs?: number; shownProof?: ShownProofMethod; skipSuccessHaptic?: boolean }) => {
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
        // First, so nothing below can leave the alarm ringing at someone who has checked in.
        if (rings.canStop) await endRings(alarm.id, alarm);
        if (alarm.repeatSchedule === 'once') {
          await cancelAlarmNotificationsForAlarmAsync(alarm.id, alarm.notificationIds);
        }
        await cancelCheckpointSnoozeAsync(alarm.id).catch(() => null);
        await clearAlarmSnooze(alarm.id).catch(() => null);
        const resolvedAlarm = await resolveAlarm(alarm.id, 'confirmed', {
          scheduledFor: alarm.scheduledFor,
          capturedAt: confirmedAt,
          shownProof: options?.shownProof,
        });
        let practiceDeferredUntil: string | undefined;

        if (!resolvedAlarm) {
          if (alarm.isPracticeRun) {
            router.replace({ pathname: '/success', params: { alarmId: alarm.id, mode: 'practice_expired' } });
            return;
          }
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
        if (successEntry || alarm.isPracticeRun) {
          setCompletionStatus('confirmed');
          if (!options?.skipSuccessHaptic) {
            haptics.success();
          }
        }

        if (!alarm.isPracticeRun) await trackAnalyticsEvent('checkpoint_cleared', {
          useCaseType: alarm.useCaseType,
          repeatSchedule: alarm.repeatSchedule,
          gracePeriodSeconds: alarm.gracePeriodSeconds,
          completionMethod: alarm.completionMethod,
          checklistItemCount: checklistItems.length,
          timeToClearSeconds: successEntry?.timeToScanSeconds,
        });

        if (alarm.isPracticeRun) {
          await trackAnalyticsEvent('demo_checkpoint_cleared', {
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
                    ? `This clear was saved, but the next ${rings.isAlarm ? 'alarm' : 'reminder'} was not scheduled. ${error.message}`
                    : `This clear was saved, but the next ${rings.isAlarm ? 'alarm' : 'reminder'} could not be scheduled.`,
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
            fromDial: checklistItems.length ? 'compact' : 'full',
            confirmedAt,
            mode: alarm.isPracticeRun ? 'practice' : 'confirmed',
            ...(practiceDeferredUntil ? { practiceDeferredUntil } : {}),
          },
        });
      } catch (error) {
        if (accepted) {
          router.replace({ pathname: '/success', params: { alarmId: alarm.id, confirmedAt, mode: alarm.isPracticeRun ? 'practice' : 'confirmed' } });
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
          title: 'Couldn’t confirm checkpoint',
          tone: 'danger',
        });
      } finally {
        setIsSubmitting(false);
      }
    },
    [alarm, alert, checklistItems.length, isChecklistComplete, isSubmitting, rings.canStop, rings.isAlarm, router]
  );

  const handleConfirmLockIn = useCallback(() => {
    setShowHoldHint(false);
    void handleCompletion({ skipSuccessHaptic: true });
  }, [handleCompletion]);

  const handleWalked = useCallback(async () => {
    await handleCompletion({
      minTransitionMs: WALKED_PAUSE_MS + (reduceMotion ? 0 : getCatchUpMs(shownSteps, walk.steps)),
      shownProof: 'walk',
    });

    if (!hasResolvedRef.current) {
      setUnsavedWalk(runKey);
    }
  }, [handleCompletion, reduceMotion, runKey, shownSteps, walk.steps]);

  // Opening the run early can be just a look, so steps from before that wait for a press.
  const needsWalkButton = walk.hadWalkedEarly || unsavedWalk === runKey;

  useEffect(() => {
    if (
      action !== 'walk' ||
      !hasWalkedEnough(walk.steps) ||
      !isChecklistComplete ||
      isStopOpen ||
      isSubmitting ||
      needsWalkButton ||
      walkedRunRef.current === runKey
    ) {
      return;
    }

    walkedRunRef.current = runKey;
    AccessibilityInfo.announceForAccessibility(`${STEPS_TO_WALK} steps done.`);
    void handleWalked();
  }, [action, handleWalked, isChecklistComplete, isStopOpen, isSubmitting, needsWalkButton, runKey, walk.steps]);

  const handleTapTag = useCallback(async () => {
    const tagId = alarm?.proofTagId;

    if (!tagId || isSubmitting || isReadingTag || hasResolvedRef.current) {
      return;
    }

    haptics.medium();
    setTagProblem('');
    setIsReadingTag(true);
    const reading = await readTag({
      expectedTagId: tagId,
      matched: 'That’s the one.',
      prompt: 'Hold the top of your iPhone on your tag.',
    });
    setIsReadingTag(false);
    const { isMatch, needsButton, problem } = getTagCheckIn(reading, tagId);

    if (isMatch) {
      void handleCompletion({ shownProof: 'tag' });
      return;
    }

    setIsTagBroken(needsButton);
    setTagProblem(problem ?? '');

    if (problem) {
      haptics.error();
    }
  }, [alarm, handleCompletion, isReadingTag, isSubmitting]);

  // The run can end while the sheet is open.
  useEffect(() => closeTagSheet, []);

  const handleEarlyHoldRelease = useCallback(() => {
    setShowHoldHint(true);
  }, []);

  // On an alarm the hint stands in for when it rings next, so it makes way again.
  useEffect(() => {
    if (!showHoldHint || !rings.isAlarm) {
      return;
    }

    const timer = setTimeout(() => setShowHoldHint(false), HOLD_HINT_MS);
    return () => clearTimeout(timer);
  }, [rings.isAlarm, showHoldHint]);

  const handleHoldingChange = useCallback((holding: boolean) => {
    setIsHolding(holding);
    if (holding) {
      setShowHoldHint(false);
    }
  }, []);

  const isEarly = opensInSeconds !== null;
  // Before the run opens there is nothing to put off: its own reminder is still to come.
  // An alarm rings again by itself, so it has nothing to put off either.
  const snoozeMinutes = isEarly || rings.isAlarm ? 0 : getAvailableSnoozeMinutes(remainingSeconds);

  const snoozeLabel = snoozeMinutes > 0 && deadline && remainingSeconds
    ? `Remind me at ${formatClockTime(Date.now() + snoozeMinutes * 60000)}, with ${formatMinutesLeft(remainingSeconds - snoozeMinutes * 60)} left`
    : '';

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

  /** Records the miss and leaves the screen. Throws only while the miss is not saved yet. */
  const saveMiss = useCallback(
    async (run: Alarm, missedAt = new Date().toISOString()) => {
      const stop = emergencyStopRef.current;
      const emergencyStoppedAt =
        stop?.alarmId === run.id && stop.scheduledFor === run.scheduledFor ? stop.at : undefined;
      let isSaved = false;

      try {
        if (run.repeatSchedule === 'once') {
          await cancelAlarmNotificationsForAlarmAsync(run.id, run.notificationIds).catch((error: unknown) => {
            // The alarm is off by now, so a leftover reminder is no reason to lose the record.
            if (!emergencyStoppedAt) throw error;
          });
        }
        await cancelCheckpointSnoozeAsync(run.id).catch(() => null);
        await clearAlarmSnooze(run.id).catch(() => null);
        const resolvedAlarm = await resolveAlarm(run.id, 'missed', {
          scheduledFor: run.scheduledFor,
          capturedAt: missedAt,
          ...(emergencyStoppedAt ? { emergencyStoppedAt } : {}),
        });
        // Nothing came back when the run had already been settled somewhere else.
        isSaved = resolvedAlarm !== null || !emergencyStoppedAt;
        void endCheckpointActivity(run.id);
        const store = await readAlarmStore();
        if (!isSaved && !store.failureHistory.some((entry) => isMissOfRun(entry, run))) {
          throw new Error('The miss could not be recorded.');
        }
        isSaved = true;
        if (!run.isPracticeRun) await trackAnalyticsEvent('checkpoint_missed', {
          useCaseType: run.useCaseType,
          repeatSchedule: run.repeatSchedule,
          gracePeriodSeconds: run.gracePeriodSeconds,
          failureCount: store.failureHistory.length,
        });

        if (!run.isPracticeRun && store.failureHistory.length === 1) {
          await trackAnalyticsEvent('first_miss', {
            useCaseType: run.useCaseType,
            repeatSchedule: run.repeatSchedule,
            gracePeriodSeconds: run.gracePeriodSeconds,
          });
        }

        if (
          run.repeatSchedule !== 'once' &&
          resolvedAlarm &&
          (resolvedAlarm.isPracticeRun || !run.notificationRegistrations?.length)
        ) {
          const next = rings.isAlarm ? 'alarm' : 'reminder';
          await scheduleNextRecurringAlarm(resolvedAlarm).catch(async (error: unknown) => {
            await alert({
              description:
                error instanceof Error
                  ? `This miss was saved, but the next ${next} was not scheduled. ${error.message}`
                  : `This miss was saved, but the next ${next} could not be scheduled.`,
              icon: 'notifications-off-outline',
              title: 'Next checkpoint paused',
              tone: 'warning',
            });
          });
        }
      } catch (error) {
        if (!isSaved) throw error;
      }

      if (run.isPracticeRun) {
        router.replace({ pathname: '/success', params: { alarmId: run.id, mode: 'practice_expired' } });
      } else {
        router.replace({ pathname: '/missed', params: { alarmId: run.id } });
      }
    },
    [alert, rings.isAlarm, router]
  );

  const handleMissedAlarm = useCallback(async () => {
    if (!alarm || isSubmitting || hasResolvedRef.current) {
      return;
    }

    hasResolvedRef.current = true;
    setIsSubmitting(true);

    try {
      if (rings.canStop) await endRings(alarm.id, alarm);
      await saveMiss(alarm);
    } catch (error) {
      hasResolvedRef.current = false;

      const errorMessage =
        error instanceof Error ? error.message : 'The missed checkpoint could not be recorded.';

      await alert({
        description: errorMessage,
        icon: 'alert-circle-outline',
        title: 'Couldn’t record missed checkpoint',
        tone: 'danger',
      });
    } finally {
      setIsSubmitting(false);
    }
  }, [alarm, alert, isSubmitting, rings.canStop, saveMiss]);

  const openRun = alarm ?? localAlarm;

  // Never asks whether something else is being saved: whatever this screen is doing, the alarm stops.
  const handleEndRings = useCallback(async () => {
    if (!openedAlarmId || !(await endRings(openedAlarmId, openRun))) {
      return false;
    }

    emergencyStopRef.current = {
      alarmId: openedAlarmId,
      scheduledFor: openRun?.scheduledFor,
      at: new Date().toISOString(),
    };
    setRings((current) => ({ ...current, canStop: current.isAlarm, nextRingAtMs: null }));
    return true;
  }, [openRun, openedAlarmId]);

  const handleSaveEmergencyStop = useCallback(async (): Promise<EmergencyStopSaveResult> => {
    if (hasResolvedRef.current) {
      return 'already-saving';
    }

    if (!openRun) {
      return 'no-checkpoint';
    }

    hasResolvedRef.current = true;
    setIsSubmitting(true);

    try {
      await saveMiss(openRun, emergencyStopRef.current?.at);
      return 'saved';
    } catch {
      hasResolvedRef.current = false;
      // The load may have finished in the meantime and left this run to the stop.
      setAlarm((current) => current ?? openRun);
      return 'not-saved';
    } finally {
      setIsSubmitting(false);
    }
  }, [openRun, saveMiss]);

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
    permission?.status === 'denied' ? 'Camera access is off' : 'Camera needed';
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
      AccessibilityInfo.announceForAccessibility(`Final call. ${remainingSeconds} seconds left to check in.`);
      haptics.warning();
    }

    if (countdownTone !== 'danger') {
      criticalHapticFiredRef.current = false;
    }
  }, [alarm, countdownTone, remainingSeconds]);

  const completionMessage =
    completionStatus === 'saving'
      ? 'Confirming'
      : completionStatus === 'confirmed'
        ? 'Checked in'
        : null;

  // Unlit until the checklist is done, then it lights.
  const isActionReady = isChecklistComplete || action === 'ask';
  const actionForeground = isActionReady ? colors.signalText : colors.textSoft;
  const actionColor = isActionReady ? colors.signal : colors.primarySurface;

  const itemsLeft = checklistItems.length - checkedItemCount;
  const checklistActionLabel =
    checkedItemCount === 0 ? `Tick ${itemsLeft === 1 ? 'the item' : `all ${itemsLeft}`} first` : `${itemsLeft} left to tick`;

  const confirmActionLabel =
    completionMessage ??
    (!isChecklistComplete
      ? checklistActionLabel
      : isInstantAccessibleMode
        ? 'Confirm check-in'
        : isHolding
          ? 'Keep holding…'
          : 'Hold to confirm');

  const pressAction = {
    ask: { icon: 'footsteps-outline', label: 'Count my steps', onPress: () => void walk.request() },
    scan: { icon: 'scan-outline', label: 'Scan code', onPress: () => void handleStartScanner() },
    tag: { icon: 'radio-outline', label: isReadingTag ? 'Waiting for your tag' : 'Tap your tag', onPress: () => void handleTapTag() },
    // Only when the steps didn't check in by themselves.
    walk: { icon: 'footsteps-outline', label: 'Check in', onPress: () => void handleWalked() },
  } as const;

  // One element in every view of this screen, so loading or closing the scanner never interrupts a hold.
  const emergencyStop = rings.canStop || isStopOpen ? (
    <EmergencyStop
      canRecord={openRun !== null}
      isHidden={isEarly}
      isMissShared={isOutcomeShared(openRun?.socialSettings, 'missed')}
      key="emergency-stop"
      onEndRings={handleEndRings}
      onOpenChange={setIsStopOpen}
      onSave={handleSaveEmergencyStop}
      prefersCountdown={isInstantAccessibleMode}
      reduceMotion={reduceMotion}
    />
  ) : null;

  if (isLoadingAlarm || !alarm) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.canvas }]}>
        <View key="loading" style={styles.emptyWrap}>
          {isLoadingAlarm ? (
            <LoadingBlock layout="compact" title="Loading checkpoint" />
          ) : (
            <AppCard elevated style={styles.emptyCard}>
              <Text style={[TextPresets.title, { color: colors.text }]}>Checkpoint not found</Text>
              <Text style={[TextPresets.body, { color: colors.muted }]}>
                It may have been deleted, or already finished.
              </Text>
              <AppButton label="Back to checkpoints" onPress={() => router.replace('/alarms')} />
            </AppCard>
          )}
        </View>
        {emergencyStop}
      </SafeAreaView>
    );
  }

  // Someone who planned to walk or tap has to know why there is a button, also next to a checklist.
  const fallbackReason =
    action !== 'hold' || proof === 'confirm'
      ? ''
      : proof === 'tag'
        ? tagProblem || 'This phone can’t read tags, so hold the button to check in.'
        : walk.access === 'denied'
          ? 'Step counting is off, so hold the button to check in.'
          : 'Steps can’t be counted on this phone, so hold the button to check in.';
  const plainInstruction =
    action === 'scan'
      ? countdownTone === 'danger'
        ? liveCopy.criticalDescription
        : liveCopy.description
      : action === 'hold'
        ? getCheckpointTemplate(alarm.useCaseType).confirmPrompt
        : getUnscannedPrompt(alarm);
  const pressActionLabel =
    completionMessage ??
    (!isActionReady ? checklistActionLabel : action === 'hold' ? '' : pressAction[action].label);
  const askReason = action === 'ask' ? 'Your iPhone asks before it counts your steps.' : '';
  const liveInstructionCopy =
    fallbackReason || (checklistItems.length === 0 ? `${plainInstruction} ${askReason}`.trim() : askReason);

  const eyebrowLabel = countdownTone === 'danger'
      ? 'Final call'
      : countdownTone === 'warning'
        ? 'Running short'
        : 'Time to check in';

  const activeTimeColor =
    countdownTone === 'danger'
      ? colors.danger
      : countdownTone === 'warning'
        ? colors.warning
        : urgentText;

  const ringLine = rings.nextRingAtMs !== null
    ? `Next ring set for ${formatClockTime(rings.nextRingAtMs)}.`
    : `No next ring scheduled.${deadline ? ` Check in by ${formatClockTime(deadline, gracePeriodSeconds % 60 !== 0)}.` : ''}`;

  // The snooze label already says the window keeps running, so this line only speaks up when it adds something.
  const footnote = showHoldHint
    ? 'Keep holding for a moment to confirm.'
    : isEarly
      ? `This counts for ${formatAlarmRuntimeTime(alarm)}. ${rings.isAlarm ? 'The alarm won’t ring.' : 'You won’t be reminded again.'}`
      : rings.isAlarm
        ? ringLine
        : action === 'scan'
          ? 'Only the linked code clears this checkpoint.'
          : action === 'tag'
            ? 'Only your own tag clears this checkpoint.'
            : null;

  // On an alarm this line keeps changing, so it always has room for the longest one.
  const footnoteScale = Math.min(fontScale, ACTION_MAX_FONT_SCALE);
  const footnoteLines = Math.ceil((RING_LINE_WIDTH * footnoteScale) / (windowWidth - Gutter * 2));
  const footnoteHeight = rings.isAlarm ? { minHeight: 19 * footnoteScale * footnoteLines } : null;

  // Leave the dial whole next to a checklist, and on short screens.
  const dialSize = Math.min(
    windowWidth - Spacing.lg * 2,
    windowHeight * (checklistItems.length > 0 ? 0.27 : 0.42),
    400
  );

  if (!isScannerVisible) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: urgentBackground }]}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <View key="main" style={styles.activeScreen}>
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.activeContent}
            showsVerticalScrollIndicator={false}
            style={styles.activeScroll}>
            <View style={styles.activeHeroCopy}>
              <View style={styles.liveStatus}>
                <Plot size={14} status={isEarly ? 'upcoming' : 'live'} />
                <Text maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE} style={[styles.headerText, { color: countdownTone === 'danger' ? colors.danger : urgentTextSoft }]}>
                  {alarm.isPracticeRun ? 'Practice, unscored' : isEarly ? 'Early check-in' : eyebrowLabel}
                </Text>
              </View>
              <Text
                adjustsFontSizeToFit
                maxFontSizeMultiplier={TITLE_MAX_FONT_SCALE}
                minimumFontScale={0.7}
                numberOfLines={3}
                style={[styles.activeTitle, { color: urgentText }]}>
                {alarm.label}
              </Text>
              {liveInstructionCopy ? (
                <Text
                  maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE}
                  style={[styles.activeDescription, { color: urgentTextSoft }]}>
                  {liveInstructionCopy}
                </Text>
              ) : null}
            </View>

            <View style={styles.timerContainer}>
              <DialEntrance origin={reduceMotion ? undefined : params.dial}>
                <CountdownDial
                  color={toneAccent}
                  remaining={isEarly ? 1 : countdownProgressRatio}
                  size={dialSize}
                  steps={action === 'walk' ? { count: shownSteps, goal: STEPS_TO_WALK } : undefined}>
                  {action === 'walk' ? (
                    <>
                      <Text
                        accessibilityLabel={isEarly ? undefined : `${remainingSeconds ?? alarm.gracePeriodSeconds} seconds left`}
                        maxFontSizeMultiplier={TIMER_MAX_FONT_SCALE}
                        style={[styles.timerLabel, { color: countdownTone === 'primary' ? urgentTextSoft : activeTimeColor }]}>
                        {isEarly
                          ? `due ${formatAlarmRuntimeTime(alarm)}`
                          : `${formatRemainingClock(remainingSeconds, alarm.gracePeriodSeconds)} left`}
                      </Text>
                      <RollingClock
                        accessibilityLabel={`${shownSteps} of ${STEPS_TO_WALK} steps`}
                        color={urgentText}
                        maxFontScale={1.1}
                        size={dialSize * 0.29}>
                        {String(shownSteps)}
                      </RollingClock>
                      {/* On a small phone with a checklist the ring says it, because a third line doesn't fit. */}
                      {dialSize >= 210 ? (
                        <Text
                          accessibilityElementsHidden
                          importantForAccessibility="no"
                          maxFontSizeMultiplier={TIMER_MAX_FONT_SCALE}
                          style={[styles.timerLabel, { color: urgentTextSoft }]}>
                          {dialSize >= 280 ? `of ${STEPS_TO_WALK} steps` : `of ${STEPS_TO_WALK}`}
                        </Text>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <Text maxFontSizeMultiplier={TIMER_MAX_FONT_SCALE} style={[styles.timerLabel, { color: urgentTextSoft }]}>
                        {isEarly ? 'Opens in' : 'Time left'}
                      </Text>
                      <RollingClock
                        accessibilityLabel={
                          isEarly
                            ? `Opens in ${opensInSeconds} seconds. You can check in now.`
                            : `${remainingSeconds ?? alarm.gracePeriodSeconds} seconds left`
                        }
                        color={activeTimeColor}
                        maxFontScale={1.1}
                        size={dialSize * 0.27}>
                        {formatRemainingClock(opensInSeconds ?? remainingSeconds, alarm.gracePeriodSeconds)}
                      </RollingClock>
                      <Text maxFontSizeMultiplier={TIMER_MAX_FONT_SCALE} style={[styles.timerLabel, { color: urgentTextSoft }]}>
                        {!isEarly && deadline
                          ? `until ${formatClockTime(deadline, gracePeriodSeconds % 60 !== 0)}`
                          : `due ${formatAlarmRuntimeTime(alarm)}`}
                      </Text>
                    </>
                  )}
                </CountdownDial>
              </DialEntrance>
            </View>

            {checklistItems.length > 0 ? (
              <View style={styles.checklistPanel}>
                <View style={styles.checklistHeader}>
                  <Text style={[styles.checklistTitle, { color: urgentTextSoft }]}>Before you check in</Text>
                  <Animated.View style={checklistBadgeStyle}>
                    <Text style={[styles.checklistCount, { color: isChecklistComplete ? colors.success : urgentTextSoft }]}>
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
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.activeActions}>
            <LinearGradient
              colors={[withAlpha(urgentBackground, '00'), urgentBackground]}
              pointerEvents="none"
              style={styles.actionsFade}
            />
            {tagProblem && action === 'tag' ? (
              <Text
                accessibilityLiveRegion="assertive"
                accessibilityRole="alert"
                maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE}
                style={[styles.tagProblem, { color: colors.danger }]}>
                {tagProblem}
              </Text>
            ) : null}
            {action === 'walk' && (!needsWalkButton || isSubmitting) ? (
              <WalkPrompt
                isSaving={completionStatus === 'saving'}
                itemsLeft={itemsLeft}
                savingLabel={completionMessage}
                steps={walk.steps}
              />
            ) : action === 'hold' ? (
              <HoldToConfirmButton
                actionForeground={actionForeground}
                actionColor={actionColor}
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
                accessibilityHint={!isActionReady ? 'Tick every checklist item first' : undefined}
                accessibilityLabel={pressActionLabel}
                accessibilityRole="button"
                accessibilityState={{
                  busy: completionStatus === 'saving' || isReadingTag,
                  disabled: isSubmitting || !isActionReady,
                }}
                disabled={isSubmitting || !isActionReady}
                onPress={pressAction[action].onPress}
                style={({ pressed }) => [
                  styles.activePrimaryButton,
                  { opacity: isSubmitting && completionStatus !== 'saving' ? 0.6 : 1 },
                  pressed && styles.pressed,
                ]}>
                <View style={[StyleSheet.absoluteFill, { backgroundColor: actionColor }]} />
                <View style={styles.scanButtonIcon}>
                  {completionStatus === 'saving' ? (
                    <Spinner color={actionForeground} size={22} />
                  ) : (
                    <Ionicons color={actionForeground} name={pressAction[action].icon} size={22} />
                  )}
                </View>
                <Text maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE} style={[styles.activePrimaryButtonText, { color: actionForeground }]}>
                  {pressActionLabel}
                </Text>
              </Pressable>
            )}

            {action === 'hold' && proof === 'walk' && walk.access === 'denied' ? (
              <Pressable
                accessibilityHint="Turn on Motion & Fitness there to walk instead"
                accessibilityRole="button"
                disabled={isSubmitting}
                onPress={() => {
                  haptics.selection();
                  void Linking.openSettings().catch(() => null);
                }}
                style={({ pressed }) => [styles.snoozeButton, pressed && styles.pressed]}>
                <Text maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE} style={[styles.snoozeButtonText, { color: urgentTextSoft }]}>
                  Walk instead: open Settings
                </Text>
              </Pressable>
            ) : null}

            {snoozeLabel ? (
              <Pressable
                accessibilityLabel={snoozeLabel}
                accessibilityHint="Sends one more reminder before the window closes. It does not count as done."
                accessibilityRole="button"
                disabled={isSubmitting}
                onPress={() => {
                  void handleSnooze();
                }}
                style={({ pressed }) => [
                  styles.snoozeButton,
                  { opacity: isSubmitting ? 0.55 : 1 },
                  pressed && styles.pressed,
                ]}>
                <Text maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE} style={[styles.snoozeButtonText, { color: urgentTextSoft }]}>
                  {snoozeLabel}
                </Text>
              </Pressable>
            ) : null}

            {/* Always takes up its line, so a hint never moves the button someone is reaching for. */}
            <Text
              accessibilityElementsHidden={!footnote}
              accessibilityLiveRegion="polite"
              importantForAccessibility={footnote ? 'auto' : 'no'}
              maxFontSizeMultiplier={ACTION_MAX_FONT_SCALE}
              style={[styles.activeLockText, footnoteHeight, { color: urgentTextSoft }]}>
              {footnote ?? ' '}
            </Text>
          </View>
        </View>
        {emergencyStop}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: urgentBackground }]}>
      <StatusBar style="light" />
      <View key="scanner" style={styles.scannerScreen}>
        {isCameraReady ? (
          <ProofCodeCamera
            barcodeTypes={PROOF_CODE_BARCODE_TYPES}
            enableTorch={isTorchEnabled}
            onBarcodeScanned={scanEnabled && !isStopOpen ? handleBarcodeScanned : undefined}
            style={styles.camera}
          />
        ) : (
          <View style={styles.permissionState}>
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
            <Ionicons color={Colors.dark.text} name="close" size={26} />
          </Pressable>
          <GlassSurface camera material="control" style={styles.scannerTitleWrap}>
            <View style={styles.scannerTitleRow}>
              <Text maxFontSizeMultiplier={1.3} style={styles.scannerTitle}>Scan code</Text>
              <View
                style={[
                  styles.scannerTimerBadge,
                  {
                    backgroundColor:
                      countdownTone === 'danger'
                        ? withAlpha(colors.danger, '40')
                        : countdownTone === 'warning'
                          ? withAlpha(colors.warning, '38')
                          : withAlpha(Colors.dark.text, '24'),
                  },
                ]}>
                <Text
                  maxFontSizeMultiplier={1.3}
                  style={[
                    styles.scannerTimerText,
                    {
                      color:
                        countdownTone === 'danger'
                          ? Colors.dark.danger
                          : countdownTone === 'warning'
                            ? Colors.dark.warning
                            : Colors.dark.text,
                    },
                  ]}>
                  {formatRemainingClock(remainingSeconds, alarm.gracePeriodSeconds)}
                </Text>
              </View>
            </View>
            <View style={styles.scannerStatus}>
              {completionStatus === 'saving' ? <Spinner color={Colors.dark.textSoft} size={13} /> : null}
              <Text
                accessibilityLiveRegion="polite"
                maxFontSizeMultiplier={1.3}
                numberOfLines={1}
                style={styles.scannerSubtitle}>
                {completionMessage ?? `${placeObjectLabel} · ${cameraStatusLabel}`}
              </Text>
            </View>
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
              color={isTorchEnabled ? Colors.dark.accent : Colors.dark.text}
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
                ? 'That’s the one.'
                : completionMessage ?? SCANNER_DISTANCE_HINT}
            </Text>
          </GlassSurface>
        ) : null}

        {scanError ? (
          <GlassSurface accessibilityLiveRegion="assertive" material="sheet" style={styles.wrongCodeSheet}>
            <View style={styles.wrongCodeCopy}>
              <Text accessibilityRole="header" style={[styles.wrongCodeTitle, { color: colors.text }]}>
                That’s a different code
              </Text>
              <Text style={[styles.wrongCodeBody, { color: colors.textSoft }]}>{scanError}</Text>
            </View>

            <View style={styles.wrongCodeActions}>
              <AppButton
                icon="refresh"
                label="Scan again"
                onPress={handleRetryScan}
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
                  variant="secondary"
                />
              ) : null}
            </View>
          </GlassSurface>
        ) : null}
      </View>
      {/* Below the camera, never over it. */}
      {emergencyStop}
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
    flex: 1,
    overflow: 'hidden',
    paddingBottom: Spacing.md,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.sm,
  },
  activeScroll: {
    flex: 1,
  },
  activeContent: {
    flexGrow: 1,
    gap: Spacing.lg,
    paddingBottom: Spacing.lg,
    width: '100%',
  },
  liveStatus: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: Spacing.sm,
  },
  headerText: {
    flexShrink: 1,
    fontFamily: Fonts.sans,
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 21,
  },
  activeHeroCopy: {
    alignItems: 'center',
    gap: Spacing.sm,
    paddingTop: Spacing.sm,
  },
  activeTitle: {
    fontFamily: Fonts.sans,
    fontSize: 34,
    fontWeight: '600',
    letterSpacing: -0.9,
    lineHeight: 40,
    textAlign: 'center',
  },
  activeDescription: {
    ...TextPresets.body,
    fontSize: 17,
    lineHeight: 23,
    maxWidth: 320,
    textAlign: 'center',
  },
  timerContainer: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'center',
  },
  timerLabel: {
    ...TabularType,
    fontSize: 16,
    fontWeight: '500',
    lineHeight: 21,
  },
  checklistPanel: {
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
    fontFamily: Fonts.sans,
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 21,
  },
  checklistCount: {
    ...ClockType,
    fontSize: 18,
    lineHeight: 22,
  },
  checklistRowShell: {},
  checklistRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    minHeight: 50,
    paddingVertical: 4,
  },
  checklistLabel: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 17,
    lineHeight: 22,
  },
  checklistLabelChecked: {},
  snoozeButton: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 18,
  },
  snoozeButtonText: {
    flexShrink: 1,
    fontFamily: Fonts.sans,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 22,
    textAlign: 'center',
  },
  // The checklist runs under the buttons, so its last row fades out where it would be cut.
  actionsFade: {
    height: Spacing.xl,
    left: 0,
    position: 'absolute',
    right: 0,
    top: -Spacing.xl,
  },
  activeActions: {
    gap: Spacing.sm,
    width: '100%',
  },
  activePrimaryButton: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.xl,
    flexDirection: 'row',
    gap: Spacing.sm,
    justifyContent: 'center',
    minHeight: 76,
    overflow: 'hidden',
    paddingHorizontal: 18,
  },
  activePrimaryButtonText: {
    fontFamily: Fonts.sans,
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: -0.3,
    lineHeight: 26,
  },
  tagProblem: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
    marginBottom: Spacing.sm,
    textAlign: 'center',
  },
  scanButtonIcon: {
    alignItems: 'center',
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  activeLockText: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
  },
  scannerScreen: {
    backgroundColor: Colors.dark.background,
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
    height: 44,
    justifyContent: 'center',
    width: 44,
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
    fontSize: 13,
    lineHeight: 17,
  },
  scannerTitle: {
    color: Colors.dark.text,
    fontFamily: Fonts.sans,
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 21,
    textAlign: 'center',
  },
  scannerStatus: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
  },
  scannerSubtitle: {
    flexShrink: 1,
    color: Colors.dark.textSoft,
    fontFamily: Fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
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
    color: Colors.dark.text,
    textAlign: 'center',
  },
  wrongCodeSheet: {
    bottom: Spacing.lg,
    gap: Spacing.lg,
    left: Spacing.lg,
    padding: Spacing.xl - 4,
    position: 'absolute',
    right: Spacing.lg,
  },
  wrongCodeCopy: {
    gap: Spacing.xs,
  },
  wrongCodeTitle: {
    fontFamily: Fonts.sans,
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: -0.3,
    lineHeight: 26,
  },
  wrongCodeBody: {
    ...TextPresets.body,
    lineHeight: 22,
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
    ...StyleSheet.absoluteFill,
  },
  primaryButtonText: {
    fontFamily: Fonts.sans,
    fontSize: 17,
    fontWeight: '600',
  },
});
