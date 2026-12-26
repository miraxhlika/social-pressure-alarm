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

import { Plot } from '@/components/ui/plot';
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
  /** Shows a first "Same as the rest" row that inherits this global tone. */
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
            label: 'Same as the rest',
            description: `${getNotificationSoundOption(inheritFrom).label}, from the You tab.`,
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
            style={[styles.row, { borderTopColor: colors.line }]}>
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
              <Plot size={18} status={selected ? 'cleared' : 'idle'} />
              <View style={styles.copy}>
                <Text style={[styles.label, { color: colors.text, fontWeight: selected ? '600' : '400' }]}>{row.label}</Text>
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
                style={({ pressed }) => [styles.previewButton, pressed && styles.pressed]}>
                <PreviewIndicator color={isPlaying ? colors.accent : colors.textSoft} playing={isPlaying} />
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {showUrgencyHint ? (
        <Text style={[styles.hint, { color: colors.muted }]}>
          The last call always uses Crisp Beacon, unless your sound is the default.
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
        withRepeat(withSequence(withTiming(1.08, { duration: 420 }), withTiming(1, { duration: 420 })), -1, false)
      );
    } else {
      cancelAnimation(scale);
      scale.set(1);
    }
  }, [playing, reduceMotion, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));

  return (
    <Animated.View style={animatedStyle}>
      <Ionicons color={color} name={playing ? 'volume-high' : 'play'} size={20} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: 0,
  },
  row: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.sm,
    minHeight: 62,
  },
  selectArea: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  copy: {
    flex: 1,
    gap: 1,
  },
  label: {
    ...TextPresets.label,
    fontSize: 17,
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  description: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  previewButton: {
    alignItems: 'flex-end',
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  hint: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    paddingTop: Spacing.md,
  },
  pressed: {
    opacity: 0.6,
  },
});
