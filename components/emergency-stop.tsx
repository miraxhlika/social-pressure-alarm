import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  AppState,
  I18nManager,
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
  FadeIn,
  FadeInDown,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { AppButton } from '@/components/ui/app-button';
import { GlassMaterial } from '@/components/ui/glass-surface';
import { SpinnerText } from '@/components/ui/spinner';
import { emergencyStopTiming, settleTiming } from '@/constants/motion';
import { ClockDisplay, Fonts, Radius, Spacing, TextPresets, getAppColors, withAlpha } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  EMERGENCY_STOP_MS,
  EmergencyStopEvent,
  EmergencyStopState,
  StopNote,
  UnsavedReason,
  getStopAnnouncement,
  getStopHaptic,
  getStopSecondsLeft,
  stepEmergencyStop,
} from '@/lib/emergency-stop-plan';
import { haptics } from '@/lib/haptics';

const MAX_FONT_SCALE = 1.5;
const TICK_MS = 100;
/** Ten seconds is long for a sleepy hand, so the finger may wander a little. */
const HOLD_MAX_DISTANCE = 80;
const STATUS_LINE_HEIGHT = 20;

const NOTE_COPY: Record<StopNote, string> = {
  'let-go': 'You let go, so nothing changed.',
  cancelled: 'Cancelled. Nothing changed.',
  'left-app': 'You left the app, so nothing changed.',
  'still-on': 'The alarm couldn’t be turned off. Try again, or press Stop when it rings.',
};

const UNSAVED_COPY: Record<UnsavedReason, string> = {
  'not-saved':
    'It won’t ring again for this run, but the miss couldn’t be saved. You can still check in. If you don’t, it counts as missed when the window closes.',
  'no-checkpoint':
    'It won’t ring again for this run. The checkpoint didn’t load, so nothing was recorded yet.',
};

export type EmergencyStopSaveResult = 'saved' | 'already-saving' | UnsavedReason;

type EmergencyStopProps = {
  /** False when the checkpoint itself couldn't be read, so there may be nothing to record. */
  canRecord: boolean;
  /** Keeps the space without the control, so nothing moves when the run opens. */
  isHidden: boolean;
  isMissShared: boolean;
  /** Ends every ring of this run. False only when iOS would not do it. */
  onEndRings: () => Promise<boolean>;
  onOpenChange: (isOpen: boolean) => void;
  /** Runs once the rings have ended. Leaves the screen itself when it worked. */
  onSave: () => Promise<EmergencyStopSaveResult>;
  prefersCountdown: boolean;
  reduceMotion: boolean;
};

/** Fills over the ten seconds, behind the label. */
function StopFill({ progress }: { progress: SharedValue<number> }) {
  const colors = getAppColors(useColorScheme());
  const fillStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.get() }] }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: withAlpha(colors.danger, '40'),
          transformOrigin: I18nManager.isRTL ? 'right center' : 'left center',
        },
        fillStyle,
      ]}
    />
  );
}

function HoldButton({
  isStopping,
  label,
  onHeld,
  onLetGo,
  onPress,
  onUseCountdown,
  progress,
  reduceMotion,
}: {
  isStopping: boolean;
  label: string;
  onHeld: () => void;
  onLetGo: () => void;
  onPress: () => void;
  onUseCountdown: () => void;
  progress: SharedValue<number>;
  reduceMotion: boolean;
}) {
  const colors = getAppColors(useColorScheme());
  const isPressed = useSharedValue(0);
  const isHoldDone = useSharedValue(0);

  const holdGesture = useMemo(() => {
    // Runs once per press, however many of the callbacks below report that it ended.
    const release = () => {
      'worklet';
      if (isPressed.get() === 0) return;
      isPressed.set(0);
      if (isHoldDone.get() === 0) scheduleOnRN(onLetGo);
    };

    return Gesture.LongPress()
      .minDuration(EMERGENCY_STOP_MS)
      .maxDistance(HOLD_MAX_DISTANCE)
      .shouldCancelWhenOutside(false)
      .onBegin(() => {
        isPressed.set(1);
        isHoldDone.set(0);
        if (!reduceMotion) {
          progress.set(0);
          progress.set(withTiming(1, emergencyStopTiming));
        }
        scheduleOnRN(onPress);
      })
      .onStart(() => {
        isHoldDone.set(1);
        scheduleOnRN(onHeld);
      })
      // As in the check-in button: on iOS 26 a press that ends early never reaches onFinalize.
      .onTouchesUp(release)
      .onTouchesCancelled(release)
      .onFinalize(release);
  }, [onLetGo, onHeld, isHoldDone, isPressed, progress, reduceMotion, onPress]);

  return (
    <GestureDetector gesture={holdGesture}>
      <Animated.View
        accessibilityActions={[{ name: 'activate', label: 'Use a countdown instead' }]}
        accessibilityHint="If you can’t hold, activate this to use a countdown instead."
        accessibilityLabel="Hold for 10 seconds to stop the alarm"
        accessibilityRole="button"
        accessible
        onAccessibilityAction={onUseCountdown}
        pointerEvents={isStopping ? 'none' : 'auto'}
        style={[styles.stopButton, { backgroundColor: colors.primarySurface }]}>
        <StopFill progress={progress} />
        <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.stopButtonText, { color: colors.text }]}>
          {label}
        </Text>
      </Animated.View>
    </GestureDetector>
  );
}

/**
 * Ends the alarm without checking in. A quiet line at the bottom opens a sheet that says what will
 * happen, and only ten seconds of holding, or a countdown, does it.
 *
 * The sheet is part of the screen instead of a `Modal`, which iOS can refuse to show while another closes.
 */
export function EmergencyStop({
  canRecord,
  isHidden,
  isMissShared,
  onEndRings,
  onOpenChange,
  onSave,
  prefersCountdown,
  reduceMotion,
}: EmergencyStopProps) {
  const colors = getAppColors(useColorScheme());
  const insets = useSafeAreaInsets();
  const { fontScale, height } = useWindowDimensions();
  const [state, setState] = useState<EmergencyStopState>({ phase: 'closed' });
  const [secondsLeft, setSecondsLeft] = useState(EMERGENCY_STOP_MS / 1000);
  // Read by handlers and timers, which can run several times before the screen redraws.
  const stateRef = useRef(state);
  const actionsRef = useRef({ onEndRings, onOpenChange, onSave });
  const copyRef = useRef<ViewInstance>(null);
  const triggerRef = useRef<ViewInstance>(null);
  const progress = useSharedValue(0);

  useEffect(() => {
    actionsRef.current = { onEndRings, onOpenChange, onSave };
  }, [onEndRings, onOpenChange, onSave]);

  const send = useCallback(
    (event: EmergencyStopEvent) => {
      const step = (nextEvent: EmergencyStopEvent) => {
        const previous = stateRef.current;
        const next = stepEmergencyStop(previous, nextEvent);

        if (next === previous) {
          return false;
        }

        stateRef.current = next;
        setState(next);

        if ((previous.phase === 'closed') !== (next.phase === 'closed')) {
          actionsRef.current.onOpenChange(next.phase !== 'closed');
        }

        if (next.phase === 'ready' || next.phase === 'closed') {
          setSecondsLeft(EMERGENCY_STOP_MS / 1000);
          cancelAnimation(progress);
          progress.set(reduceMotion ? 0 : withTiming(0, settleTiming));
        } else if (next.phase === 'stopping') {
          progress.set(1);
        }

        if (next.phase === 'ready' && next.note) {
          AccessibilityInfo.announceForAccessibility(NOTE_COPY[next.note]);
        }

        return true;
      };

      const stop = async () => {
        haptics.heavy();
        const isOff = await actionsRef.current.onEndRings().catch(() => false);

        if (!isOff) {
          haptics.error();
          step({ type: 'rings-still-on' });
          return;
        }

        step({ type: 'rings-ended' });
        AccessibilityInfo.announceForAccessibility('The alarm is off.');
        const result = await actionsRef.current.onSave().catch(() => 'not-saved' as const);

        if (result === 'already-saving') {
          step({ type: 'already-saving' });
        } else if (result !== 'saved') {
          haptics.warning();
          step({ type: 'not-saved', reason: result });
          AccessibilityInfo.announceForAccessibility(UNSAVED_COPY[result]);
        }
      };

      if (step(event) && stateRef.current.phase === 'stopping') {
        void stop();
      }
    },
    [progress, reduceMotion]
  );

  const isOpen = state.phase !== 'closed';
  const isRunning = state.phase === 'running';
  const startedAtMs = isRunning ? state.startedAtMs : null;
  const isCountdown = (state.phase === 'ready' || state.phase === 'running' || state.phase === 'stopping') && state.way === 'countdown';

  useEffect(() => {
    if (startedAtMs === null) {
      return;
    }

    let shown = EMERGENCY_STOP_MS / 1000;
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') {
        return;
      }

      const now = Date.now();
      const left = getStopSecondsLeft(stateRef.current, now);

      if (left !== shown && stateRef.current.phase === 'running') {
        shown = left;
        setSecondsLeft(left);
        haptics[getStopHaptic(left)]();
        const announcement = stateRef.current.way === 'countdown' ? getStopAnnouncement(left) : null;

        if (announcement) {
          AccessibilityInfo.announceForAccessibility(announcement);
        }
        if (reduceMotion) {
          progress.set(1 - (left * 1000) / EMERGENCY_STOP_MS);
        }
      }

      send({ type: 'tick', atMs: now });
    }, TICK_MS);

    return () => clearInterval(timer);
  }, [progress, reduceMotion, send, startedAtMs]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (appState) => {
      if (appState !== 'active') {
        send({ type: 'leave-app' });
      }
    });
    return () => subscription.remove();
  }, [send]);

  // VoiceOver starts at what this does, and goes back to where it came from.
  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const trigger = triggerRef.current;
    if (copyRef.current) AccessibilityInfo.sendAccessibilityEvent(copyRef.current, 'focus');
    return () => {
      if (trigger) AccessibilityInfo.sendAccessibilityEvent(trigger, 'focus');
    };
  }, [isOpen]);

  const startHold = useCallback(() => {
    haptics.tap();
    send({ type: 'start', atMs: Date.now() });
  }, [send]);
  const endHold = useCallback(() => send({ type: 'end' }), [send]);
  const finishHold = useCallback(() => {
    if (AppState.currentState === 'active') {
      send({ type: 'hold-done' });
    }
  }, [send]);

  const handleCountdownPress = () => {
    if (isRunning) {
      haptics.selection();
      send({ type: 'end' });
      return;
    }

    haptics.tap();
    if (!reduceMotion) {
      cancelAnimation(progress);
      progress.set(0);
      progress.set(withTiming(1, emergencyStopTiming));
    }
    send({ type: 'start', atMs: Date.now() });
    AccessibilityInfo.announceForAccessibility('Stopping the alarm in 10 seconds. Double tap to cancel.');
  };

  const close = () => {
    haptics.selection();
    send({ type: 'close' });
  };

  const isOff = state.phase === 'saving' || state.phase === 'unsaved';
  const title = isOff ? 'The alarm is off' : 'Emergency stop';
  const body = state.phase === 'saving'
    ? 'Saving this run as missed'
    : state.phase === 'unsaved'
      ? UNSAVED_COPY[state.reason]
      : canRecord
        ? `This ends the alarm without checking in, and records this run as missed.${isMissShared ? ' Your circle will see the miss.' : ''}`
        : 'This ends the alarm without checking in. The checkpoint hasn’t loaded, so the miss may not be recorded.';
  const status = state.phase === 'stopping'
    ? 'Stopping the alarm'
    : isRunning
      ? isCountdown ? 'You can still cancel.' : 'Let go to cancel.'
      : state.phase === 'ready' && state.note
        ? NOTE_COPY[state.note]
        : isCountdown
          ? 'You can cancel until it reaches zero.'
          : 'Letting go early cancels it.';
  const countdownLabel = isRunning ? 'Cancel' : 'Start 10-second countdown';
  // Two lines at the largest size, always there, so the button never slides out from under a finger.
  const statusHeight = STATUS_LINE_HEIGHT * 2 * Math.min(fontScale, MAX_FONT_SCALE);

  return (
    <>
      <View style={styles.strip}>
        {isHidden ? null : (
          <Pressable
            accessibilityHint="Shows how to end the alarm without checking in. Nothing stops yet."
            accessibilityRole="button"
            onPress={() => {
              haptics.selection();
              send({ type: 'open', way: prefersCountdown ? 'countdown' : 'hold' });
            }}
            ref={triggerRef}
            style={({ pressed }) => [styles.trigger, pressed && styles.pressed]}>
            <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.triggerText, { color: colors.textSoft }]}>
              Emergency stop
            </Text>
          </Pressable>
        )}
      </View>

      {isOpen ? (
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={() => send({ type: 'close' })}
          style={styles.overlay}>
          <Animated.View
            accessibilityElementsHidden
            entering={reduceMotion ? undefined : FadeIn.duration(160)}
            importantForAccessibility="no-hide-descendants"
            style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]}>
            {/* A stray touch may close it, but never cut short a countdown. */}
            <Pressable disabled={state.phase !== 'ready'} onPress={close} style={StyleSheet.absoluteFill} />
          </Animated.View>

          <Animated.View
            entering={reduceMotion ? undefined : FadeInDown.duration(220)}
            style={[
              styles.sheet,
              {
                marginBottom: Math.max(Spacing.sm, insets.bottom),
                maxHeight: height - insets.top - Math.max(Spacing.sm, insets.bottom) - Spacing.sm,
              },
            ]}>
            <GlassMaterial material="sheet" radius={Radius.xl} />

            <ScrollView alwaysBounceVertical={false} style={styles.copyScroll}>
              <View accessible accessibilityLabel={`${title}. ${body}`} accessibilityRole="header" ref={copyRef} style={styles.copy}>
                <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.title, { color: colors.text }]}>{title}</Text>
                {state.phase === 'saving' ? (
                  <SpinnerText label={body} maxFontSizeMultiplier={MAX_FONT_SCALE} textStyle={styles.body} />
                ) : (
                  <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.body, { color: colors.textSoft }]}>{body}</Text>
                )}
              </View>
            </ScrollView>

            {isOff ? null : (
              <>
                <View
                  accessibilityLabel={`${secondsLeft} seconds left`}
                  accessible
                  style={styles.readout}>
                  <Text maxFontSizeMultiplier={1.1} style={[styles.seconds, { color: isRunning ? colors.text : colors.textSoft }]}>
                    {secondsLeft}
                  </Text>
                  <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.secondsLabel, { color: colors.textSoft }]}>
                    {secondsLeft === 1 ? 'second' : 'seconds'}
                  </Text>
                </View>

                {isCountdown ? (
                  <Pressable
                    accessibilityLabel={isRunning ? 'Cancel the countdown' : countdownLabel}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: state.phase === 'stopping' }}
                    disabled={state.phase === 'stopping'}
                    onPress={handleCountdownPress}
                    style={({ pressed }) => [
                      styles.stopButton,
                      { backgroundColor: colors.primarySurface },
                      pressed && styles.pressed,
                    ]}>
                    <StopFill progress={progress} />
                    <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.stopButtonText, { color: colors.text }]}>
                      {countdownLabel}
                    </Text>
                  </Pressable>
                ) : (
                  <HoldButton
                    isStopping={state.phase === 'stopping'}
                    label={isRunning ? 'Keep holding…' : 'Hold for 10 seconds'}
                    onHeld={finishHold}
                    onLetGo={endHold}
                    onPress={startHold}
                    onUseCountdown={() => send({ type: 'choose-countdown' })}
                    progress={progress}
                    reduceMotion={reduceMotion}
                  />
                )}

                <View style={{ minHeight: statusHeight }}>
                  {state.phase === 'stopping' ? (
                    <SpinnerText
                      label={status}
                      maxFontSizeMultiplier={MAX_FONT_SCALE}
                      style={styles.statusBusy}
                      textStyle={styles.status}
                    />
                  ) : (
                    <Text
                      maxFontSizeMultiplier={MAX_FONT_SCALE}
                      style={[
                        styles.status,
                        { color: state.phase === 'ready' && state.note === 'still-on' ? colors.danger : colors.textSoft },
                      ]}>
                      {status}
                    </Text>
                  )}
                </View>

                {isCountdown ? null : (
                  <Pressable
                    accessibilityRole="button"
                    disabled={state.phase !== 'ready'}
                    onPress={() => {
                      haptics.selection();
                      send({ type: 'choose-countdown' });
                    }}
                    style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
                    <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={[styles.linkText, { color: colors.accent }]}>
                      Can’t hold? Use a countdown
                    </Text>
                  </Pressable>
                )}
              </>
            )}

            {/* Lands where the thumb opened the sheet, so a second tap there only closes it. */}
            {state.phase === 'saving' ? null : (
              <AppButton
                disabled={state.phase === 'stopping'}
                label={isOff ? 'OK' : 'Go back'}
                maxFontSizeMultiplier={MAX_FONT_SCALE}
                onPress={() => send({ type: 'close' })}
                style={[styles.closeButton, { backgroundColor: colors.ring }]}
                variant="secondary"
              />
            )}
          </Animated.View>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  strip: {
    alignItems: 'center',
    minHeight: 44,
  },
  trigger: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: Spacing.xl,
  },
  triggerText: {
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.7,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
  },
  sheet: {
    alignSelf: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.xl,
    gap: Spacing.md,
    maxWidth: 584,
    overflow: 'hidden',
    padding: Spacing.lg + 4,
    width: '96%',
  },
  copyScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  copy: {
    gap: Spacing.sm,
  },
  title: {
    fontFamily: Fonts.sans,
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.35,
    lineHeight: 27,
  },
  body: {
    ...TextPresets.body,
    lineHeight: 22,
  },
  readout: {
    alignItems: 'baseline',
    alignSelf: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  seconds: {
    ...ClockDisplay,
    fontSize: 56,
    lineHeight: 62,
    minWidth: 72,
    textAlign: 'right',
  },
  // As wide as "seconds", so the figures hold still when it becomes "second".
  secondsLabel: {
    ...TextPresets.body,
    minWidth: 68,
  },
  stopButton: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.xl,
    justifyContent: 'center',
    minHeight: 76,
    overflow: 'hidden',
    paddingHorizontal: Spacing.lg,
  },
  stopButtonText: {
    fontFamily: Fonts.sans,
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: -0.3,
    lineHeight: 26,
    textAlign: 'center',
  },
  status: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: STATUS_LINE_HEIGHT,
    textAlign: 'center',
  },
  statusBusy: {
    justifyContent: 'center',
  },
  link: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  linkText: {
    fontFamily: Fonts.sans,
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 21,
    textAlign: 'center',
  },
  closeButton: {
    alignSelf: 'stretch',
    flexShrink: 0,
  },
});
