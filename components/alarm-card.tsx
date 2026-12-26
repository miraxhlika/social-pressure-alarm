import { Ionicons } from '@expo/vector-icons';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AccessibilityActionEvent, useWindowDimensions, Pressable, Switch, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  FadeIn,
  FadeOut,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { AlarmMark } from '@/components/alarm-mark';
import { AppButton } from '@/components/ui/app-button';
import { ClockText } from '@/components/ui/clock-text';
import { StatusPill } from '@/components/ui/status-pill';
import { settleTiming, swipeSpring } from '@/constants/motion';
import { Radius, Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  formatAlarmRuntimeTime,
  formatRepeatSchedule,
  formatScheduledFor,
  getAlarmPhase,
} from '@/lib/alarms';
import type { ShownAttention } from '@/lib/attention-choice-plan';
import { getProof } from '@/lib/checkpoint-completion';
import { STEPS_TO_WALK } from '@/lib/checkpoint-steps-plan';
import { formatGracePeriodLabel, getEnteredPlace } from '@/lib/checkpoint-templates';
import { formatScheduleDateLabel } from '@/lib/create-schedule-plan';
import { haptics } from '@/lib/haptics';
import { getCheckpointSocialLabel, isCheckpointShared } from '@/lib/social/settings';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm } from '@/types/alarm';

type SwipeSide = 'right' | 'left' | null;

type AlarmCardProps = {
  alarm: Alarm;
  /** Passed in, so the row follows a change of alarm access in Settings. */
  attention: ShownAttention;
  notificationsEnabled: boolean;
  circleName?: string;
  isSwipeOpen?: boolean;
  justSaved?: boolean;
  isOnBreak?: boolean;
  onNextRun?: (alarm: Alarm, enabled: boolean) => void;
  onEdit: (alarm: Alarm) => void;
  onDetails: (alarm: Alarm) => void;
  onOpen: (alarm: Alarm) => void;
  onReschedule: (alarm: Alarm) => void;
  onReuse: (alarm: Alarm) => void;
  onDelete: (alarm: Alarm) => void;
  onSwipeOpenChange?: (alarmId: string, isOpen: boolean) => void;
  swipeDisabled?: boolean;
};

const RIGHT_ACTION_OPEN_X = 122;
const LEFT_ACTIONS_OPEN_X = 168;
const RIGHT_DETENT_THRESHOLD = 54;
const LEFT_DETENT_THRESHOLD = 66;
const OVERSHOOT_RESISTANCE = 0.22;

const receiptIn = FadeIn.duration(settleTiming.duration).easing(settleTiming.easing);
const receiptOut = FadeOut.duration(settleTiming.duration).easing(settleTiming.easing);

const STATUS_COPY = {
  inactive: 'Cleared',
  missed: 'Missed',
  ringing: 'Check in now',
  scheduled: 'Scheduled',
  unscheduled: 'Draft',
} as const;

const STATUS_TONES = {
  inactive: 'default',
  missed: 'danger',
  ringing: 'warning',
  scheduled: 'primary',
  unscheduled: 'default',
} as const;

function getPrimaryActionLabel(phase: keyof typeof STATUS_COPY) {
  return phase === 'missed' || phase === 'inactive'
    ? 'Reschedule'
    : phase === 'ringing'
      ? 'Open live run'
      : 'Edit';
}

function getPrimaryActionIcon(phase: keyof typeof STATUS_COPY): keyof typeof Ionicons.glyphMap {
  return phase === 'missed' || phase === 'inactive'
    ? 'calendar-outline'
    : phase === 'ringing'
      ? 'flash-outline'
      : 'create-outline';
}

function getStatusLabel(alarm: Alarm, phase: keyof typeof STATUS_COPY) {
  if (phase === 'inactive') {
    return alarm.lastOutcome === 'confirmed' ? 'Cleared' : 'Paused';
  }

  return STATUS_COPY[phase];
}

function getStatusTone(alarm: Alarm, phase: keyof typeof STATUS_COPY) {
  if (phase === 'inactive' && alarm.lastOutcome === 'confirmed') {
    return 'success' as const;
  }

  return STATUS_TONES[phase];
}

function getMethodLabel(alarm: Alarm, place: string | undefined) {
  if (alarm.completionMethod === 'scan') {
    const code = alarm.proofCodeType === 'barcode' ? 'Barcode' : 'QR code';
    return place ? `${code} at ${place}` : code;
  }

  switch (getProof(alarm)) {
    case 'walk':
      return `Walk ${STEPS_TO_WALK} steps`;
    case 'tag':
      return place ? `Tag at ${place}` : 'Tap a tag';
  }

  const checklistCount = alarm.checklistItems?.length ?? 0;
  return checklistCount > 0 ? `${checklistCount}-step checklist` : 'Confirm';
}

function AlarmCardComponent({
  alarm,
  attention,
  notificationsEnabled,
  circleName,
  isSwipeOpen,
  justSaved,
  onNextRun,
  isOnBreak,
  onDelete,
  onDetails,
  onEdit,
  onOpen,
  onReschedule,
  onReuse,
  onSwipeOpenChange,
  swipeDisabled = false,
}: AlarmCardProps) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const largeText = useWindowDimensions().fontScale >= 1.3;
  const isSwipeEnabled = !reduceMotion && !swipeDisabled;
  const phase = getAlarmPhase(alarm);
  const statusLabel = getStatusLabel(alarm, phase);
  const statusTone = getStatusTone(alarm, phase);
  const sharesToCircle = isCheckpointShared(alarm.socialSettings);
  const primaryActionLabel = getPrimaryActionLabel(phase);
  const primaryActionIcon = getPrimaryActionIcon(phase);
  const accountabilityLabel = getCheckpointSocialLabel(alarm.socialSettings, circleName);

  const [openSide, setOpenSide] = useState<SwipeSide>(null);
  const openSideRef = useRef<SwipeSide>(null);
  const translateX = useSharedValue(0);
  const startX = useSharedValue(0);
  const detentFired = useSharedValue(false);

  const fireDetentHaptic = useCallback(() => {
    haptics.selection();
  }, []);

  const syncOpenSide = useCallback(
    (nextSide: SwipeSide) => {
      const previous = openSideRef.current;
      openSideRef.current = nextSide;
      setOpenSide(nextSide);
      if ((previous !== null) !== (nextSide !== null)) {
        onSwipeOpenChange?.(alarm.id, nextSide !== null);
      }
    },
    [alarm.id, onSwipeOpenChange]
  );

  const closeSwipe = useCallback(() => {
    translateX.set(reduceMotion ? 0 : withSpring(0, swipeSpring));
    if (openSideRef.current !== null) {
      openSideRef.current = null;
      setOpenSide(null);
      onSwipeOpenChange?.(alarm.id, false);
    }
  }, [alarm.id, onSwipeOpenChange, reduceMotion, translateX]);

  useEffect(() => {
    if (!isSwipeEnabled) {
      translateX.set(0);
      if (openSideRef.current !== null) {
        openSideRef.current = null;
        setOpenSide(null);
      }
      return;
    }

    if (isSwipeOpen === false && openSideRef.current !== null) {
      translateX.set(withSpring(0, swipeSpring));
      openSideRef.current = null;
      setOpenSide(null);
    }
  }, [isSwipeEnabled, isSwipeOpen, translateX]);

  const primaryAction = useCallback(() => {
    if (phase === 'missed' || phase === 'inactive') {
      onReschedule(alarm);
      return;
    }

    if (phase === 'ringing') {
      onOpen(alarm);
      return;
    }

    onEdit(alarm);
  }, [alarm, onEdit, onOpen, onReschedule, phase]);

  const handleDetailsPress = useCallback(() => {
    if (openSideRef.current !== null) {
      haptics.selection();
      closeSwipe();
      return;
    }

    haptics.selection();
    onDetails(alarm);
  }, [alarm, closeSwipe, onDetails]);

  const handleSwipePrimaryPress = useCallback(() => {
    haptics.tap();
    closeSwipe();
    primaryAction();
  }, [closeSwipe, primaryAction]);

  const handleReusePress = useCallback(() => {
    haptics.selection();
    closeSwipe();
    onReuse(alarm);
  }, [alarm, closeSwipe, onReuse]);

  const handleDeletePress = useCallback(() => {
    haptics.tap();
    closeSwipe();
    onDelete(alarm);
  }, [alarm, closeSwipe, onDelete]);

  const handleAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      switch (event.nativeEvent.actionName) {
        case 'primary':
          primaryAction();
          break;
        case 'duplicate':
          onReuse(alarm);
          break;
        case 'delete':
          onDelete(alarm);
          break;
      }
    },
    [alarm, onDelete, onReuse, primaryAction]
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(isSwipeEnabled)
        .activeOffsetX([-14, 14])
        .failOffsetY([-10, 10])
        .onStart(() => {
          startX.set(translateX.get());
          detentFired.set(false);
        })
        .onUpdate((event) => {
          const origin = startX.get();
          const raw = origin + event.translationX;
          let nextX = raw;

          if (raw > RIGHT_ACTION_OPEN_X) {
            nextX = RIGHT_ACTION_OPEN_X + (raw - RIGHT_ACTION_OPEN_X) * OVERSHOOT_RESISTANCE;
          } else if (raw < -LEFT_ACTIONS_OPEN_X) {
            nextX = -LEFT_ACTIONS_OPEN_X + (raw + LEFT_ACTIONS_OPEN_X) * OVERSHOOT_RESISTANCE;
          }

          translateX.set(nextX);

          if (
            !detentFired.get() &&
            Math.abs(origin) < 8 &&
            (nextX >= RIGHT_DETENT_THRESHOLD || nextX <= -LEFT_DETENT_THRESHOLD)
          ) {
            detentFired.set(true);
            scheduleOnRN(fireDetentHaptic);
          }
        })
        .onEnd((event) => {
          const origin = startX.get();
          const raw = origin + event.translationX;
          const projected = raw + event.velocityX * 0.08;

          if (Math.abs(origin) < 8) {
            if (projected >= RIGHT_DETENT_THRESHOLD) {
              translateX.set(withSpring(RIGHT_ACTION_OPEN_X, swipeSpring));
              scheduleOnRN(syncOpenSide, 'right');
              return;
            }

            if (projected <= -LEFT_DETENT_THRESHOLD) {
              translateX.set(withSpring(-LEFT_ACTIONS_OPEN_X, swipeSpring));
              scheduleOnRN(syncOpenSide, 'left');
              return;
            }

            translateX.set(withSpring(0, swipeSpring));
            scheduleOnRN(syncOpenSide, null);
            return;
          }

          if (origin > 0) {
            if (projected < RIGHT_ACTION_OPEN_X * 0.5) {
              translateX.set(withSpring(0, swipeSpring));
              scheduleOnRN(syncOpenSide, null);
            } else {
              translateX.set(withSpring(RIGHT_ACTION_OPEN_X, swipeSpring));
              scheduleOnRN(syncOpenSide, 'right');
            }
            return;
          }

          if (projected > -LEFT_ACTIONS_OPEN_X * 0.5) {
            translateX.set(withSpring(0, swipeSpring));
            scheduleOnRN(syncOpenSide, null);
          } else {
            translateX.set(withSpring(-LEFT_ACTIONS_OPEN_X, swipeSpring));
            scheduleOnRN(syncOpenSide, 'left');
          }
        }),
    [detentFired, fireDetentHaptic, isSwipeEnabled, startX, syncOpenSide, translateX]
  );

  const cardSlideStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() }],
  }));

  const rightSwipeTrayStyle = useAnimatedStyle(() => {
    const progress = interpolate(
      translateX.get(),
      [10, RIGHT_ACTION_OPEN_X],
      [0, 1],
      Extrapolation.CLAMP
    );
    return {
      opacity: progress,
      transform: [
        { scale: interpolate(progress, [0, 1], [0.88, 1], Extrapolation.CLAMP) },
        { translateX: interpolate(progress, [0, 1], [-10, 0], Extrapolation.CLAMP) },
      ],
    };
  });

  const leftSwipeTrayStyle = useAnimatedStyle(() => {
    const progress = interpolate(
      -translateX.get(),
      [10, LEFT_ACTIONS_OPEN_X],
      [0, 1],
      Extrapolation.CLAMP
    );
    return {
      opacity: progress,
      transform: [
        { scale: interpolate(progress, [0, 1], [0.88, 1], Extrapolation.CLAMP) },
        { translateX: interpolate(progress, [0, 1], [10, 0], Extrapolation.CLAMP) },
      ],
    };
  });

  const place = getEnteredPlace(alarm);
  const showsNextRunSwitch = Boolean(onNextRun) && phase === 'scheduled' && alarm.repeatSchedule !== 'once';
  const nextRunCopy = isOnBreak
    ? `On break · back ${formatScheduledFor(alarm.scheduledFor)}`
    : alarm.isActive
      ? `Next ${formatScheduledFor(alarm.scheduledFor)}`
      : 'Not scheduled';
  // A one-time run says which day it is on. VoiceOver hears that in the next run.
  const daysCopy = alarm.repeatSchedule === 'once' && alarm.isActive && alarm.scheduledFor && phase === 'scheduled'
    ? formatScheduleDateLabel(new Date(alarm.scheduledFor))
    : formatRepeatSchedule(alarm);
  const noAlert = alarm.isActive && attention !== 'alarm' && (!notificationsEnabled || attention === 'not-set');
  const attentionCopy = noAlert
    ? 'No alert set'
    : attention === 'alarm' ? 'Alarm' : attention === 'reminder' ? null : 'Reminder for now';
  const setupCopy = [
    // A ringing one has its mark next to the days.
    attention === 'alarm' ? null : attentionCopy,
    getMethodLabel(alarm, place),
    formatGracePeriodLabel(alarm.gracePeriodSeconds),
    sharesToCircle ? accountabilityLabel : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const cardSurface = (
    <View style={[styles.row, { backgroundColor: colors.canvas, borderBottomColor: colors.line }]}>
      {justSaved ? (
        <Animated.View
          accessible={false}
          pointerEvents="none"
          entering={reduceMotion ? undefined : receiptIn}
          exiting={reduceMotion ? undefined : receiptOut}
          style={[styles.savedWash, { backgroundColor: colors.successSurface }]}
        />
      ) : null}

      <View style={[styles.main, largeText && styles.stacked]}>
        <Pressable
          accessibilityActions={[
            { name: 'primary', label: primaryActionLabel },
            { name: 'duplicate', label: `Duplicate ${alarm.label}` },
            { name: 'delete', label: `Delete ${alarm.label}` },
          ]}
          accessibilityHint="Opens schedule, proof, and result details."
          accessibilityLabel={[
            alarm.label,
            formatAlarmRuntimeTime(alarm),
            formatRepeatSchedule(alarm),
            attentionCopy,
            statusLabel,
            nextRunCopy,
          ]
            .filter(Boolean)
            .join(', ')}
          accessibilityRole="button"
          onAccessibilityAction={handleAccessibilityAction}
          onPress={handleDetailsPress}
          style={({ pressed }) => [
            styles.detailsLink,
            largeText && styles.detailsLinkStacked,
            pressed && styles.contentPressed,
          ]}>
          <View style={styles.timeLine}>
            <ClockText
              color={phase === 'scheduled' && !isOnBreak ? colors.text : phase === 'ringing' ? colors.text : colors.muted}
              maxFontSizeMultiplier={1.4}
              numberOfLines={1}
              size={46}
              weight="light">
              {formatAlarmRuntimeTime(alarm)}
            </ClockText>
            <Text numberOfLines={largeText || attention === 'alarm' ? undefined : 1} style={[styles.repeatText, { color: colors.textSoft }]}>
              {daysCopy}
              {attention === 'alarm' ? (
                <>
                  {'\u00A0 '}
                  <AlarmMark color={colors.textSoft} />
                </>
              ) : null}
            </Text>
          </View>
          <Text numberOfLines={largeText ? undefined : 2} style={[styles.label, { color: colors.text }]}>
            {alarm.label}
          </Text>
          <Text
            numberOfLines={largeText ? undefined : 2}
            style={[styles.metaText, { color: noAlert ? colors.danger : colors.textSoft }]}>
            {setupCopy}
          </Text>
          {phase === 'scheduled' ? (
            isOnBreak ? (
              <Text style={[styles.metaText, { color: colors.warning }]}>{nextRunCopy}</Text>
            ) : null
          ) : (
            <View style={styles.status}>
              <StatusPill label={statusLabel} tone={statusTone} />
            </View>
          )}
        </Pressable>

        <View style={[styles.controls, largeText && styles.controlsStacked]}>
          {showsNextRunSwitch ? (
            <Switch
              accessibilityLabel={`Next run for ${alarm.label}`}
              accessibilityHint={isOnBreak ? 'Resume the regular schedule' : 'Skip the next run'}
              value={!isOnBreak}
              trackColor={{ false: colors.track, true: colors.switchOn }}
              onValueChange={enabled => onNextRun?.(alarm, enabled)}
            />
          ) : phase !== 'scheduled' ? (
            <AppButton
              accessibilityLabel={`${primaryActionLabel} ${alarm.label}`}
              label={phase === 'ringing' ? 'Check in' : primaryActionLabel}
              onPress={primaryAction}
              size="compact"
              variant={phase === 'ringing' ? 'signal' : 'secondary'}
            />
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`More options for ${alarm.label}`}
            hitSlop={4}
            onPress={() => Alert.alert(alarm.label, undefined, [
              { text: 'Edit', onPress: () => onEdit(alarm) },
              { text: 'Duplicate', onPress: handleReusePress },
              { text: 'Delete', style: 'destructive', onPress: handleDeletePress },
              { text: 'Cancel', style: 'cancel' },
            ])}
            style={({ pressed }) => [styles.moreButton, pressed && styles.pressed]}>
            <Ionicons color={colors.textSoft} name="ellipsis-horizontal" size={20} />
          </Pressable>
        </View>
      </View>
    </View>
  );

  if (!isSwipeEnabled) {
    return cardSurface;
  }

  return (
    <View style={styles.swipeContainer}>
      <Animated.View
        accessibilityElementsHidden={openSide !== 'right'}
        importantForAccessibility={openSide === 'right' ? 'auto' : 'no-hide-descendants'}
        pointerEvents={openSide === 'right' ? 'auto' : 'none'}
        style={[styles.leftTray, rightSwipeTrayStyle]}>
        <Pressable
          accessibilityLabel={`${primaryActionLabel} ${alarm.label}`}
          accessibilityRole="button"
          onPress={handleSwipePrimaryPress}
          style={({ pressed }) => [
            styles.swipePrimaryPill,
            {
              backgroundColor: colors.primary,
            },
            pressed && styles.pressed,
          ]}>
          <Ionicons color={colors.primaryText} name={primaryActionIcon} size={22} />
          <Text numberOfLines={2} style={[styles.swipePrimaryLabel, { color: colors.primaryText }]}>
            {primaryActionLabel}
          </Text>
        </Pressable>
      </Animated.View>

      <Animated.View
        accessibilityElementsHidden={openSide !== 'left'}
        importantForAccessibility={openSide === 'left' ? 'auto' : 'no-hide-descendants'}
        pointerEvents={openSide === 'left' ? 'auto' : 'none'}
        style={[styles.rightTray, leftSwipeTrayStyle]}>
        <Pressable
          accessibilityLabel={`Duplicate ${alarm.label}`}
          accessibilityRole="button"
          onPress={handleReusePress}
          style={({ pressed }) => [
            styles.swipeSecondaryPill,
            {
              backgroundColor: colors.primarySurface,
            },
            pressed && styles.pressed,
          ]}>
          <Ionicons color={colors.text} name="copy-outline" size={20} />
          <Text style={[styles.swipeSecondaryLabel, { color: colors.text }]}>Duplicate</Text>
        </Pressable>
        <Pressable
          accessibilityLabel={`Delete ${alarm.label}`}
          accessibilityRole="button"
          onPress={handleDeletePress}
          style={({ pressed }) => [
            styles.swipeSecondaryPill,
            {
              backgroundColor: colors.dangerSurface,
            },
            pressed && styles.pressed,
          ]}>
          <Ionicons color={colors.danger} name="trash-outline" size={20} />
          <Text style={[styles.swipeSecondaryLabel, { color: colors.danger }]}>Delete</Text>
        </Pressable>
      </Animated.View>

      <GestureDetector gesture={panGesture}>
        <Animated.View style={cardSlideStyle}>{cardSurface}</Animated.View>
      </GestureDetector>
    </View>
  );
}

export const AlarmCard = memo(AlarmCardComponent);

const styles = StyleSheet.create({
  swipeContainer: {
    position: 'relative',
  },
  leftTray: {
    ...StyleSheet.absoluteFill,
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingVertical: Spacing.md,
  },
  rightTray: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs + 2,
    justifyContent: 'flex-end',
    paddingVertical: Spacing.md,
  },
  swipePrimaryPill: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    gap: 6,
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: Spacing.sm,
    width: 112,
  },
  swipePrimaryLabel: {
    ...TextPresets.label,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
  },
  swipeSecondaryPill: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    gap: 5,
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xs,
    width: 76,
  },
  swipeSecondaryLabel: {
    ...TextPresets.label,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
  },
  savedWash: {
    ...StyleSheet.absoluteFill,
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    bottom: Spacing.xs,
    left: -Spacing.sm,
    right: -Spacing.sm,
    top: Spacing.xs,
  },
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.lg,
  },
  main: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  detailsLink: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  detailsLinkStacked: {
    alignSelf: 'stretch',
    flex: 0,
  },
  contentPressed: {
    opacity: 0.6,
  },
  stacked: {
    flexDirection: 'column',
  },
  timeLine: {
    alignItems: 'baseline',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm + 2,
  },
  repeatText: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  label: {
    ...TextPresets.label,
    fontSize: 18,
    letterSpacing: -0.3,
    lineHeight: 24,
  },
  metaText: {
    ...TabularType,
    fontSize: 15,
    lineHeight: 20,
  },
  status: {
    marginTop: Spacing.xs,
  },
  controls: {
    alignItems: 'flex-end',
    alignSelf: 'stretch',
    gap: Spacing.xs,
    justifyContent: 'space-between',
    paddingTop: 10,
  },
  controlsStacked: {
    alignItems: 'center',
    flexDirection: 'row',
    paddingTop: 0,
  },
  moreButton: {
    alignItems: 'flex-end',
    height: 44,
    justifyContent: 'center',
    marginBottom: -12,
    paddingRight: 2,
    width: 44,
  },
  pressed: {
    opacity: 0.6,
  },
});
