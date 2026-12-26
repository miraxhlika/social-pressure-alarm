import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { Keyboard, Linking, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { AppButton } from '@/components/ui/app-button';
import { settleTiming } from '@/constants/motion';
import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';
import { useMaterialPreferences } from '@/providers/material-preferences';
import type { CheckpointAttention } from '@/types/alarm';

type AttentionOption = {
  value: CheckpointAttention;
  title: string;
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
};

const ATTENTION_OPTIONS: readonly AttentionOption[] = [
  {
    value: 'alarm',
    title: 'Alarm',
    description: 'Rings even on silent. If you tap Stop, it can ring again.',
    icon: 'alarm-outline',
  },
  {
    value: 'reminder',
    title: 'Reminder',
    description: 'A normal notification. Quiet when your phone is silent.',
    icon: 'notifications-outline',
  },
];

const QUESTION = 'How should it get your attention?';

/**
 * The choice between an alarm and a reminder. Shows nothing on phones that
 * can’t ring. `compact` leaves the explaining to the text around it.
 */
export function AttentionPicker({
  alarmBlockedReason = '',
  compact = false,
  onChange,
  value,
}: {
  /** Why Alarm can't be picked now. The screen shows it too, with `AlarmCrowdedNote`. */
  alarmBlockedReason?: string;
  compact?: boolean;
  onChange: (value: CheckpointAttention) => void;
  value: CheckpointAttention;
}) {
  const colors = getAppColors(useColorScheme());
  const { fontScale, width } = useWindowDimensions();
  const { canChoose } = useAlarmAttention();
  // Two columns only while a description still gets a few words on each line.
  const isStacked = fontScale >= 1.3 || (!compact && width < 340);

  if (!canChoose) {
    return null;
  }

  return (
    <View style={styles.picker}>
      {compact ? null : (
        <Text accessibilityRole="header" style={[styles.question, { color: colors.text }]}>
          {QUESTION}
        </Text>
      )}
      <View accessibilityLabel={QUESTION} accessibilityRole="radiogroup" style={[styles.options, isStacked && styles.optionsStacked]}>
        {ATTENTION_OPTIONS.map((option) => (
          <AttentionOptionButton
            blockedReason={option.value === 'alarm' ? alarmBlockedReason : ''}
            compact={compact}
            isSelected={option.value === value}
            isStacked={isStacked}
            key={option.value}
            onPress={() => {
              Keyboard.dismiss();
              haptics.selection();
              onChange(option.value);
            }}
            option={option}
          />
        ))}
      </View>
    </View>
  );
}

function AttentionOptionButton({
  blockedReason,
  compact,
  isSelected,
  isStacked,
  onPress,
  option,
}: {
  blockedReason: string;
  compact: boolean;
  isSelected: boolean;
  isStacked: boolean;
  onPress: () => void;
  option: AttentionOption;
}) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const isBlocked = blockedReason !== '';
  const restingColor = isBlocked ? colors.textSoft : colors.text;
  const target = isSelected ? 1 : 0;
  const progress = useSharedValue(target);

  useEffect(() => {
    progress.set(reduceMotion ? target : withTiming(target, settleTiming));
  }, [progress, reduceMotion, target]);

  const fillStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const restingIconStyle = useAnimatedStyle(() => ({ opacity: 1 - progress.get() }));
  const titleStyle = useAnimatedStyle(() => ({
    color: interpolateColor(progress.get(), [0, 1], [restingColor, colors.primaryText]),
  }));
  const descriptionStyle = useAnimatedStyle(() => ({
    color: interpolateColor(progress.get(), [0, 1], [colors.textSoft, colors.primaryText]),
  }));
  const iconSize = compact ? 20 : 24;

  return (
    <Pressable
      accessibilityLabel={`${option.title}. ${blockedReason || option.description}`}
      accessibilityRole="radio"
      accessibilityState={{ checked: isSelected, disabled: isBlocked, selected: isSelected }}
      disabled={isBlocked}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        { backgroundColor: colors.card },
        !isStacked && styles.optionInRow,
        compact ? styles.optionCompact : isStacked && styles.optionWide,
        pressed && styles.pressed,
      ]}>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.primary }, fillStyle]}
      />
      <View>
        <Animated.View style={restingIconStyle}>
          <Ionicons color={restingColor} name={option.icon} size={iconSize} />
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, fillStyle]}>
          <Ionicons color={colors.primaryText} name={option.icon} size={iconSize} />
        </Animated.View>
      </View>
      <View style={[styles.copy, (compact || isStacked) && styles.copyBeside]}>
        <Animated.Text style={[styles.title, titleStyle]}>{option.title}</Animated.Text>
        {compact ? null : (
          <Animated.Text style={[styles.description, descriptionStyle]}>{option.description}</Animated.Text>
        )}
      </View>
    </Pressable>
  );
}

/** Why only a reminder is possible at this time. Calm, because nothing is wrong. */
export function AlarmCrowdedNote({ text }: { text: string }) {
  const colors = getAppColors(useColorScheme());

  return <Text style={[styles.noteText, { color: colors.textSoft }]}>{text}</Text>;
}

/** For an alarm on a phone where alarms were refused. iOS only asks once, so the way back is Settings. */
export function AlarmAccessNote() {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={[styles.note, { backgroundColor: colors.warningSurface }]}>
      <Text style={[styles.noteText, { color: colors.text }]}>
        Alarms are off. Turn them on in Settings to ring on silent. Otherwise, you’ll need notifications for a reminder.
      </Text>
      <AppButton
        label="Open Settings"
        onPress={() => void Linking.openSettings().catch(() => null)}
        size="compact"
        style={styles.noteButton}
        variant="secondary"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  picker: {
    gap: Spacing.md,
  },
  question: {
    ...TextPresets.label,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  options: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  optionsStacked: {
    flexDirection: 'column',
  },
  option: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    gap: Spacing.sm,
    overflow: 'hidden',
    padding: Spacing.md + 2,
  },
  optionInRow: {
    flex: 1,
  },
  optionWide: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  optionCompact: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    minHeight: 48,
    paddingVertical: Spacing.sm,
  },
  copy: {
    gap: 2,
    minWidth: 0,
  },
  copyBeside: {
    flexShrink: 1,
  },
  title: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
  },
  description: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
  note: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    gap: Spacing.md,
    padding: Spacing.md,
  },
  noteText: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  noteButton: {
    alignSelf: 'flex-start',
  },
  pressed: {
    opacity: 0.6,
  },
});
