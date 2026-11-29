import { Ionicons } from '@expo/vector-icons';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityActionEvent, Pressable, StyleSheet, Text, View } from 'react-native';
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

import { AppButton } from '@/components/ui/app-button';
import { AppCard } from '@/components/ui/app-card';
import { StatusPill } from '@/components/ui/status-pill';
import { settleTiming, swipeSpring } from '@/constants/motion';
import {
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
  formatAlarmRuntimeTime,
  formatRepeatSchedule,
  formatScheduledFor,
  getAlarmPhase,
} from '@/lib/alarms';
import { formatGracePeriodLabel } from '@/lib/checkpoint-templates';
import { haptics } from '@/lib/haptics';
import { getCheckpointSocialLabel, isCheckpointShared } from '@/lib/social/settings';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Alarm } from '@/types/alarm';

type SwipeSide = 'right' | 'left' | null;

type AlarmCardProps = {
  alarm: Alarm;
  circleName?: string;
  isSwipeOpen?: boolean;
  justSaved?: boolean;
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

function getCompletionMethodMeta(alarm: Alarm): {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
} {
  if (alarm.completionMethod === 'scan') {
    return alarm.proofCodeType === 'barcode'
      ? { icon: 'barcode-outline', label: 'Barcode' }
      : { icon: 'qr-code-outline', label: 'QR scan' };
  }

  const checklistCount = alarm.checklistItems?.length ?? 0;
  return {
    icon: 'checkmark-done-outline',
    label: checklistCount > 0 ? `Confirm · ${checklistCount}` : 'Confirm',
  };
}

function AlarmCardComponent({
  alarm,
  circleName,
  isSwipeOpen,
  justSaved,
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
  const isSwipeEnabled = !reduceMotion && !swipeDisabled;
  const phase = getAlarmPhase(alarm);
  const statusLabel = getStatusLabel(alarm, phase);
  const statusTone = getStatusTone(alarm, phase);
  const sharesToCircle = isCheckpointShared(alarm.socialSettings);
  const primaryActionLabel = getPrimaryActionLabel(phase);
  const primaryActionIcon = getPrimaryActionIcon(phase);
  const methodMeta = getCompletionMethodMeta(alarm);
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

  const showPlaceMeta =
    Boolean(alarm.placeObject) &&
    alarm.placeObject!.trim().toLocaleLowerCase() !== alarm.label.trim().toLocaleLowerCase();

  const cardSurface = (
    <AppCard elevated style={styles.card}>
      {justSaved ? (
        <Animated.View
          accessible={false}
          pointerEvents="none"
          entering={reduceMotion ? undefined : receiptIn}
          exiting={reduceMotion ? undefined : receiptOut}
          style={[styles.savedOutline, { borderColor: colors.primary }]}
        />
      ) : null}

      <Pressable
        accessibilityActions={[
          { name: 'primary', label: primaryActionLabel },
          { name: 'duplicate', label: `Duplicate ${alarm.label}` },
          { name: 'delete', label: `Delete ${alarm.label}` },
        ]}
        accessibilityHint="Opens schedule, proof, and result details."
        accessibilityLabel={`${alarm.label}, ${formatAlarmRuntimeTime(alarm)}, ${statusLabel}`}
        accessibilityRole="button"
        onAccessibilityAction={handleAccessibilityAction}
        onPress={handleDetailsPress}
        style={({ pressed }) => [styles.detailsLink, pressed && styles.contentPressed]}>
        <View style={styles.header}>
          <Text numberOfLines={1} style={[styles.label, { color: colors.text }]}>
            {alarm.label}
          </Text>
          <View style={styles.headerTrailing}>
            <StatusPill label={statusLabel} tone={statusTone} />
            <Ionicons color={colors.muted} name="chevron-forward" size={16} />
          </View>
        </View>

        <View style={styles.scheduleHero}>
          <Text style={[styles.time, { color: colors.text }]}>{formatAlarmRuntimeTime(alarm)}</Text>
          <View style={styles.scheduleCopy}>
            <Text numberOfLines={1} style={[styles.repeatText, { color: colors.textSoft }]}>
              {formatRepeatSchedule(alarm.repeatSchedule)}
            </Text>
            <Text numberOfLines={1} style={[styles.nextRunText, { color: colors.muted }]}>
              {alarm.isActive ? `Next ${formatScheduledFor(alarm.scheduledFor)}` : 'Ready to schedule again'}
            </Text>
          </View>
        </View>

        <View style={styles.metaRow}>
          <MetaChip
            backgroundColor={colors.panelMuted}
            color={colors.textSoft}
            icon={methodMeta.icon}
            text={methodMeta.label}
          />
          <MetaChip
            backgroundColor={sharesToCircle ? colors.primarySurface : colors.panelMuted}
            color={sharesToCircle ? colors.primary : colors.textSoft}
            icon={sharesToCircle ? 'people-outline' : 'lock-closed-outline'}
            text={sharesToCircle ? accountabilityLabel : 'Private'}
          />
          <MetaChip
            backgroundColor={colors.panelMuted}
            color={colors.textSoft}
            icon="timer-outline"
            text={formatGracePeriodLabel(alarm.gracePeriodSeconds)}
          />
          {showPlaceMeta ? (
            <MetaChip
              backgroundColor={colors.panelMuted}
              color={colors.textSoft}
              icon="location-outline"
              text={alarm.placeObject!}
            />
          ) : null}
        </View>
      </Pressable>

      <View style={[styles.footerRow, { borderTopColor: colors.line }]}>
        <AppButton
          icon={primaryActionIcon}
          label={primaryActionLabel}
          onPress={primaryAction}
          size="compact"
          style={styles.primaryAction}
          variant={
            phase === 'ringing'
              ? 'primary'
              : phase === 'missed' || phase === 'inactive'
                ? 'tonal'
                : 'secondary'
          }
        />

        {isSwipeEnabled ? (
          <View style={styles.compactUtilityCluster}>
            <Pressable
              accessibilityHint={`Creates a new checkpoint from ${alarm.label}.`}
              accessibilityLabel={`Duplicate ${alarm.label}`}
              accessibilityRole="button"
              onPress={handleReusePress}
              style={({ pressed }) => [
                styles.compactUtilityButton,
                { backgroundColor: colors.panelMuted, borderColor: colors.line },
                pressed && styles.pressed,
              ]}>
              <Ionicons color={colors.textSoft} name="copy-outline" size={17} />
            </Pressable>
            <Pressable
              accessibilityHint={`Deletes ${alarm.label}. This action cannot be undone.`}
              accessibilityLabel={`Delete ${alarm.label}`}
              accessibilityRole="button"
              onPress={handleDeletePress}
              style={({ pressed }) => [
                styles.compactUtilityButton,
                {
                  backgroundColor: colors.dangerSurface,
                  borderColor: withAlpha(colors.danger, '28'),
                },
                pressed && styles.pressed,
              ]}>
              <Ionicons color={colors.danger} name="trash-outline" size={17} />
            </Pressable>
          </View>
        ) : null}
      </View>

      {!isSwipeEnabled ? (
        <View style={[styles.utilityRow, { borderTopColor: colors.line }]}>
          <UtilityAction
            accessibilityHint={`Creates a new checkpoint from ${alarm.label}.`}
            accessibilityLabel={`Duplicate ${alarm.label}`}
            color={colors.textSoft}
            icon="copy-outline"
            label="Duplicate"
            onPress={handleReusePress}
          />
          <View style={[styles.utilityDivider, { backgroundColor: colors.line }]} />
          <UtilityAction
            accessibilityHint={`Deletes ${alarm.label}. This action cannot be undone.`}
            accessibilityLabel={`Delete ${alarm.label}`}
            color={colors.danger}
            icon="trash-outline"
            label="Delete"
            onPress={handleDeletePress}
          />
        </View>
      ) : null}
    </AppCard>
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
              borderColor: colors.primaryStrong,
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
              backgroundColor: colors.elevated,
              borderColor: colors.borderStrong,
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
              borderColor: withAlpha(colors.danger, '4A'),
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

function MetaChip({
  backgroundColor,
  color,
  icon,
  text,
}: {
  backgroundColor: string;
  color: string;
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
}) {
  return (
    <View style={[styles.metaChip, { backgroundColor }]}>
      <Ionicons color={color} name={icon} size={13} />
      <Text numberOfLines={1} style={[styles.metaText, { color }]}>
        {text}
      </Text>
    </View>
  );
}

function UtilityAction({
  accessibilityHint,
  accessibilityLabel,
  label,
  icon,
  onPress,
  color,
}: {
  accessibilityHint?: string;
  accessibilityLabel: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  color: string;
}) {
  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.utilityAction, pressed && styles.pressed]}>
      <Ionicons color={color} name={icon} size={17} />
      <Text style={[styles.utilityLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  swipeContainer: {
    position: 'relative',
  },
  leftTray: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  rightTray: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs + 2,
    justifyContent: 'flex-end',
    paddingVertical: 4,
  },
  swipePrimaryPill: {
    alignItems: 'center',
    borderRadius: Radius.lg,
    borderWidth: 1,
    gap: 6,
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: Spacing.sm,
    width: 112,
  },
  swipePrimaryLabel: {
    ...TextPresets.label,
    fontSize: 13,
    lineHeight: 16,
    textAlign: 'center',
  },
  swipeSecondaryPill: {
    alignItems: 'center',
    borderRadius: Radius.lg,
    borderWidth: 1,
    gap: 5,
    height: '100%',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xs,
    width: 76,
  },
  swipeSecondaryLabel: {
    ...TextPresets.label,
    fontSize: 12,
    lineHeight: 15,
    textAlign: 'center',
  },
  savedOutline: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: Radius.lg,
    borderWidth: 2,
  },
  card: {
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  detailsLink: {
    gap: Spacing.md,
  },
  contentPressed: {
    opacity: 0.84,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
    justifyContent: 'space-between',
  },
  headerTrailing: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  label: {
    flex: 1,
    fontFamily: Fonts.rounded,
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.25,
    lineHeight: 24,
    minWidth: 0,
  },
  scheduleHero: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  time: {
    ...ClockType,
    fontSize: 38,
    fontWeight: '800',
    letterSpacing: -1,
    lineHeight: 42,
  },
  scheduleCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
    paddingBottom: 3,
  },
  repeatText: {
    ...TextPresets.label,
    fontSize: 13,
    lineHeight: 17,
  },
  nextRunText: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs + 2,
  },
  metaChip: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    flexDirection: 'row',
    gap: 5,
    maxWidth: '100%',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  metaText: {
    ...TextPresets.label,
    fontSize: 12,
    lineHeight: 15,
  },
  footerRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingTop: Spacing.sm + 2,
  },
  primaryAction: {
    flex: 1,
  },
  compactUtilityCluster: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs + 2,
  },
  compactUtilityButton: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  utilityRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    paddingTop: Spacing.sm,
  },
  utilityAction: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    height: 38,
    justifyContent: 'center',
    paddingHorizontal: Spacing.md,
  },
  utilityDivider: {
    height: 20,
    width: 1,
  },
  utilityLabel: {
    ...TextPresets.label,
    fontSize: 12,
    lineHeight: 16,
  },
  pressed: {
    opacity: 0.82,
    transform: [{ scale: 0.98 }],
  },
});
