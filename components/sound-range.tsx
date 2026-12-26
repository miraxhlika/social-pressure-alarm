import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { AppIconButton } from '@/components/ui/app-icon-button';
import { Radius, Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { LONGEST_SOUND_SECONDS, clampStart, describeSoundTime, formatSoundTime, getLatestStart } from '@/lib/alarm-sound-plan';
import { haptics } from '@/lib/haptics';

const HEIGHT = 72;
/** Still easy to see and take hold of in an hour-long file. */
const NARROWEST = 20;

/** Shows a sound as a row of marks. When it is too long for an alarm, a frame holds the part that will ring. */
export function SoundRange({
  levels,
  onChange,
  playedSeconds,
  seconds,
  startSeconds,
}: {
  /** How loud each part is, from 0 to 1. */
  levels: readonly number[];
  onChange: (startSeconds: number) => void;
  /** Where playback is, or null when it is quiet. */
  playedSeconds: number | null;
  seconds: number;
  startSeconds: number;
}) {
  const colors = getAppColors(useColorScheme());
  const [width, setWidth] = useState(0);
  /** Where the part began when the finger went down. */
  const [dragStart, setDragStart] = useState(0);
  const latest = getLatestStart(seconds);
  const canMove = latest > 0;
  const partSeconds = Math.min(seconds, LONGEST_SOUND_SECONDS);
  const frameWidth = Math.max(NARROWEST, (partSeconds / seconds) * width);
  // The frame can be wider than its part, so both ends still reach the ends of the row.
  const secondsPerPoint = width > frameWidth ? latest / (width - frameWidth) : 0;
  const frameLeft = canMove && secondsPerPoint > 0 ? startSeconds / secondsPerPoint : 0;
  const step = seconds > 300 ? 5 : 1;

  const moveTo = (value: number) => onChange(clampStart(Math.round(value), seconds));
  const nudge = (change: number) => {
    haptics.selection();
    moveTo(startSeconds + change);
  };

  const gesture = Gesture.Exclusive(
    Gesture.Pan()
      .runOnJS(true)
      .enabled(canMove)
      // Up and down still scrolls the page.
      .activeOffsetX([-6, 6])
      .failOffsetY([-12, 12])
      .onStart(() => setDragStart(startSeconds))
      .onUpdate((event) => moveTo(dragStart + event.translationX * secondsPerPoint)),
    Gesture.Tap()
      .runOnJS(true)
      .enabled(canMove)
      .onEnd((event) => moveTo((event.x - frameWidth / 2) * secondsPerPoint))
  );

  return (
    <View style={styles.container}>
      <GestureDetector gesture={gesture}>
        <View
          accessibilityActions={canMove ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
          accessibilityHint={canMove ? 'Moves the part that rings.' : undefined}
          accessibilityLabel={canMove ? 'Start of the sound' : `Sound, ${describeSoundTime(seconds)}`}
          accessibilityRole={canMove ? 'adjustable' : 'image'}
          accessibilityValue={canMove ? { text: describeSoundTime(startSeconds) } : undefined}
          accessible
          onAccessibilityAction={({ nativeEvent }) => nudge(nativeEvent.actionName === 'increment' ? step : -step)}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          style={styles.row}>
          {levels.map((level, index) => {
            const position = ((index + 0.5) / levels.length) * width;
            const isInside = !canMove || (position >= frameLeft && position <= frameLeft + frameWidth);
            return (
              <View
                key={index}
                style={[
                  styles.mark,
                  { backgroundColor: isInside ? colors.text : colors.track, height: Math.max(3, level * (HEIGHT - 20)) },
                ]}
              />
            );
          })}
          {canMove && width > 0 ? (
            <View
              pointerEvents="none"
              style={[styles.frame, { borderColor: colors.text, left: frameLeft, width: frameWidth }]}
            />
          ) : null}
          {playedSeconds !== null && width > 0 ? (
            <View
              pointerEvents="none"
              style={[
                styles.hand,
                {
                  backgroundColor: colors.accent,
                  left: canMove
                    ? frameLeft + Math.min(1, Math.max(0, (playedSeconds - startSeconds) / partSeconds)) * (frameWidth - 2)
                    : Math.min(1, playedSeconds / seconds) * (width - 2),
                },
              ]}
            />
          ) : null}
        </View>
      </GestureDetector>

      {canMove ? (
        <View style={styles.start}>
          <AppIconButton accessibilityLabel={`Start ${describeSoundTime(step)} earlier`} icon="remove" onPress={() => nudge(-step)} />
          <Text style={[styles.time, { color: colors.text }]}>
            {`${formatSoundTime(startSeconds)} to ${formatSoundTime(startSeconds + partSeconds)}`}
          </Text>
          <AppIconButton accessibilityLabel={`Start ${describeSoundTime(step)} later`} icon="add" onPress={() => nudge(step)} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: Spacing.md },
  row: { alignItems: 'center', flexDirection: 'row', height: HEIGHT, justifyContent: 'space-between' },
  mark: { borderRadius: 1, width: 2 },
  frame: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    borderWidth: 2,
    bottom: 0,
    position: 'absolute',
    top: 0,
  },
  hand: { borderRadius: 1, bottom: 4, position: 'absolute', top: 4, width: 2 },
  start: { alignItems: 'center', flexDirection: 'row', gap: Spacing.md, justifyContent: 'space-between' },
  time: { ...TextPresets.body, ...TabularType, flexShrink: 1, fontSize: 17, textAlign: 'center' },
});
