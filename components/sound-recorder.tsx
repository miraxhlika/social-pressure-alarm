import { RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { RollingClock } from '@/components/ui/clock-text';
import { CountdownDial } from '@/components/ui/countdown-dial';
import { Gutter, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { LONGEST_SOUND_SECONDS } from '@/lib/alarm-sound-plan';
import { stopNotificationSoundPreview } from '@/lib/sound-preview';

const CHECK_MS = 100;
/** Marks that show the microphone hears something. */
const HEARD_MARKS = 24;
/** Quieter than this looks like silence. */
const QUIETEST_DECIBELS = -50;

/** Records from the moment it appears until Stop, the limit, or the app goes to the background. */
export function SoundRecorder({
  onDone,
  onFail,
}: {
  onDone: (uri: string) => void;
  /** With the file it had begun, if there is one. */
  onFail: (uri: string | null) => void;
}) {
  const colors = getAppColors(useColorScheme());
  const { fontScale, height, width } = useWindowDimensions();
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true, numberOfChannels: 1 });
  const [seconds, setSeconds] = useState(0);
  const [heard, setHeard] = useState<readonly number[]>(() => Array.from({ length: HEARD_MARKS }, () => 0));
  const stopRef = useRef<(() => void) | null>(null);
  const callbacks = useRef({ onDone, onFail });

  useEffect(() => {
    callbacks.current = { onDone, onFail };
  });

  useEffect(() => {
    let isOver = false;
    let interval: ReturnType<typeof setInterval> | null = null;
    /** Kept, because the recorder can't be asked once this screen has gone. */
    let uri: string | null = null;

    /** Once, however it ends. Nothing is reported after leaving the screen. */
    const finish = async (outcome: 'done' | 'failed' | 'left') => {
      if (isOver) {
        return;
      }
      isOver = true;
      if (interval) {
        clearInterval(interval);
      }

      let hasFile = false;
      try {
        await recorder.stop();
        hasFile = true;
      } catch {
        // It never began, or it stopped with the screen.
      }
      // Otherwise sounds would keep coming from the earpiece.
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => null);

      if (outcome === 'done' && hasFile && uri) {
        callbacks.current.onDone(uri);
      } else {
        callbacks.current.onFail(uri);
      }
    };

    const start = async () => {
      try {
        stopNotificationSoundPreview();
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, interruptionMode: 'doNotMix' });
        await recorder.prepareToRecordAsync();
        uri = recorder.uri;
        if (isOver) {
          callbacks.current.onFail(uri);
          return;
        }
        recorder.record({ forDuration: LONGEST_SOUND_SECONDS });
      } catch {
        await finish('failed');
        return;
      }

      interval = setInterval(() => {
        const { durationMillis, isRecording, metering } = recorder.getStatus();

        // It ended by itself: the limit, a call or an alarm. What was recorded until then is kept.
        if (!isRecording) {
          void finish('done');
          return;
        }
        const level = Math.min(1, Math.max(0, 1 - (metering ?? QUIETEST_DECIBELS) / QUIETEST_DECIBELS));
        setSeconds(Math.floor(durationMillis / 1000));
        setHeard((current) => [...current.slice(1), level]);
      }, CHECK_MS);
    };

    stopRef.current = () => void finish('done');
    void start();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        void finish('done');
      }
    });

    return () => {
      subscription.remove();
      void finish('left');
    };
  }, [recorder]);

  const size = Math.round(Math.min(width - 2 * Gutter, height * (fontScale >= 1.3 ? 0.3 : 0.36), 300));

  return (
    <View style={styles.container}>
      <CountdownDial color={colors.accent} remaining={1 - seconds / LONGEST_SOUND_SECONDS} size={size}>
        <RollingClock
          accessibilityLabel={`Recording, ${seconds} of ${LONGEST_SOUND_SECONDS} seconds`}
          color={colors.text}
          size={size * 0.32}>
          {`${seconds}`}
        </RollingClock>
      </CountdownDial>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.heard}>
        {heard.map((level, index) => (
          <View key={index} style={[styles.mark, { backgroundColor: colors.text, height: 3 + level * 29 }]} />
        ))}
      </View>
      <Text accessibilityLiveRegion="polite" style={[styles.note, { color: colors.textSoft }]}>
        {`Recording. It stops by itself after ${LONGEST_SOUND_SECONDS} seconds.`}
      </Text>
      <AppButton
        haptic={false}
        label="Stop recording"
        maxFontSizeMultiplier={2}
        onPress={() => stopRef.current?.()}
        style={styles.stop}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', flexGrow: 1, gap: Spacing.xl, justifyContent: 'center' },
  heard: { alignItems: 'center', flexDirection: 'row', gap: 4, height: 32 },
  mark: { borderRadius: 1, width: 3 },
  note: { ...TextPresets.body, textAlign: 'center' },
  stop: { alignSelf: 'stretch' },
});
