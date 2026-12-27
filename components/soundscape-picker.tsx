import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { SoundRow } from '@/components/sound-row';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  NOTIFICATION_SOUND_OPTIONS,
  NotificationSoundId,
  getNotificationSoundOption,
} from '@/lib/notification-sounds';
import { playNotificationSoundPreview, stopNotificationSoundPreview } from '@/lib/sound-preview';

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

        return (
          <SoundRow
            canPreview={row.previewSoundId !== 'default'}
            description={row.description}
            isPlaying={isPlaying}
            isSelected={selected}
            key={row.key}
            label={row.label}
            onPreview={() => {
              if (isPlaying) {
                stopNotificationSoundPreview();
                setPlayingKey(null);
                return;
              }
              void preview(row);
            }}
            onSelect={() => {
              onChange(row.value);
              void preview(row);
            }}
          />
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

const styles = StyleSheet.create({
  list: {
    gap: 0,
  },
  hint: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    paddingTop: Spacing.md,
  },
});
