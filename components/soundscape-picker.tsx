import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';
import {
  NOTIFICATION_SOUND_OPTIONS,
  NotificationSoundId,
  getNotificationSoundOption,
} from '@/lib/notification-sounds';
import { playNotificationSoundPreview, stopNotificationSoundPreview } from '@/lib/sound-preview';
import { useMaterialPreferences } from '@/providers/material-preferences';

type SoundscapePickerProps = {
  /** `undefined` selects the inherit row when `inheritFrom` is provided. */
  value: NotificationSoundId | undefined;
  onChange: (value: NotificationSoundId | undefined) => void;
  /** Shows a first "Use my Soundscape" row that inherits this global tone. */
  inheritFrom?: NotificationSoundId;
  /** Explains the automatic Crisp Beacon follow-up when urgency reminders are on. */
  showUrgencyHint?: boolean;
};

type PickerRow = {
  key: string;
  value: NotificationSoundId | undefined;
  previewSoundId: NotificationSoundId;
  label: string;
  description: string;
  previewDurationMs: number;
};

export function SoundscapePicker({ inheritFrom, onChange, showUrgencyHint = false, value }: SoundscapePickerProps) {
  const colors = getAppColors(useColorScheme());
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      stopNotificationSoundPreview();
    },
    []
  );

  const rows: PickerRow[] = [
    ...(inheritFrom
      ? [
          {
            key: 'inherit',
            value: undefined,
            previewSoundId: inheritFrom,
            label: 'Use my Soundscape',
            description: `${getNotificationSoundOption(inheritFrom).label}, from Account settings.`,
            previewDurationMs: getNotificationSoundOption(inheritFrom).previewDurationMs,
          },
        ]
      : []),
    ...NOTIFICATION_SOUND_OPTIONS.map((option) => ({
      key: option.id,
      value: option.id,
      previewSoundId: option.id,
      label: option.label,
      description: option.description,
      previewDurationMs: option.previewDurationMs,
    })),
  ];

  const preview = async (row: PickerRow) => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    const didPlay = await playNotificationSoundPreview(row.previewSoundId);
    setPlayingKey(didPlay ? row.key : null);

    if (didPlay) {
      timeoutRef.current = setTimeout(() => {
        setPlayingKey((current) => (current === row.key ? null : current));
      }, row.previewDurationMs);
    }
  };

  return (
    <View style={styles.list} accessibilityRole="radiogroup">
      {rows.map((row) => {
        const selected = row.value === value;
        const isPlaying = playingKey === row.key;
        const canPreview = row.previewSoundId !== 'default';

        return (
          <View
            key={row.key}
            style={[
              styles.row,
              {
                backgroundColor: selected ? colors.primarySurface : colors.elevated,
                borderColor: selected ? colors.primary : colors.line,
              },
            ]}>
            <Pressable
              accessibilityLabel={`${row.label}. ${row.description}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => {
                haptics.selection();
                onChange(row.value);
                void preview(row);
              }}
              style={({ pressed }) => [styles.selectArea, pressed && styles.pressed]}>
              <View
                style={[
                  styles.radio,
                  { borderColor: selected ? colors.primary : colors.line },
                  selected && { backgroundColor: colors.primary },
                ]}>
                {selected ? <Ionicons color={colors.primaryText} name="checkmark" size={13} /> : null}
              </View>
              <View style={styles.copy}>
                <Text style={[styles.label, { color: selected ? colors.primary : colors.text }]}>{row.label}</Text>
                <Text style={[styles.description, { color: colors.textSoft }]}>{row.description}</Text>
              </View>
            </Pressable>
            {canPreview ? (
              <Pressable
                accessibilityHint="Plays this tone once."
                accessibilityLabel={isPlaying ? `Playing ${row.label}` : `Preview ${row.label}`}
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => {
                  haptics.selection();
                  if (isPlaying) {
                    stopNotificationSoundPreview();
                    setPlayingKey(null);
                    return;
                  }
                  void preview(row);
                }}
                style={({ pressed }) => [
                  styles.previewButton,
                  { backgroundColor: isPlaying ? colors.primary : colors.primarySurface },
                  pressed && styles.pressed,
                ]}>
                <PreviewIndicator color={isPlaying ? colors.primaryText : colors.primary} playing={isPlaying} />
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {showUrgencyHint ? (
        <Text style={[styles.hint, { color: colors.muted }]}>
          Urgency follow-ups use Crisp Beacon whenever a custom tone is on.
        </Text>
      ) : null}
    </View>
  );
}

/** Speaker icon that breathes while a preview plays (static with Reduce Motion). */
function PreviewIndicator({ color, playing }: { color: string; playing: boolean }) {
  const { reduceMotion } = useMaterialPreferences();
  const scale = useSharedValue(1);

  useEffect(() => {
    if (playing && !reduceMotion) {
      scale.set(
        withRepeat(withSequence(withTiming(1.14, { duration: 420 }), withTiming(1, { duration: 420 })), -1, false)
      );
    } else {
      cancelAnimation(scale);
      scale.set(1);
    }
  }, [playing, reduceMotion, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));

  return (
    <Animated.View style={animatedStyle}>
      <Ionicons color={color} name={playing ? 'volume-high' : 'play'} size={16} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: Spacing.sm,
  },
  row: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    minHeight: 58,
    paddingRight: Spacing.md,
  },
  selectArea: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.md,
    paddingLeft: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  radio: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1.5,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  label: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
  },
  description: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  previewButton: {
    alignItems: 'center',
    borderRadius: 999,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  hint: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
    paddingHorizontal: Spacing.xs,
  },
  pressed: {
    opacity: 0.86,
    transform: [{ scale: 0.99 }],
  },
});
