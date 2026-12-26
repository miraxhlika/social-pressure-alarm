import { useEffect, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { AppButton } from '@/components/ui/app-button';
import { FlowPanel } from '@/components/ui/flow-primitives';
import { homeRevealTiming } from '@/constants/motion';
import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';
import { answerStillUp, readStillUpQuestion } from '@/lib/still-up';
import { STILL_UP_ANSWER, formatStillUpTime, getStillUpCardCopy, type StillUpQuestion } from '@/lib/still-up-plan';
import { useMaterialPreferences } from '@/providers/material-preferences';

/**
 * "Are you still up?", with the one answer there is. Once it is answered, here or on the Lock
 * Screen, it folds away and the screen below moves up with it.
 */
export function StillUpCard({
  gap,
  isAnswered,
  onGone,
  question,
}: {
  /** The space below it, which closes too. */
  gap: number;
  isAnswered: boolean;
  onGone: () => void;
  question: StillUpQuestion;
}) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const height = useSharedValue(0);
  const shown = useSharedValue(reduceMotion ? 1 : 0);
  const isFolding = useSharedValue(false);
  const onGoneRef = useRef(onGone);
  const { body, title } = getStillUpCardCopy(question, formatStillUpTime);

  useEffect(() => {
    onGoneRef.current = onGone;
  }, [onGone]);

  useEffect(() => {
    const finish = () => onGoneRef.current();

    if (reduceMotion) {
      shown.set(1);
      if (isAnswered) {
        finish();
      }
      return;
    }

    isFolding.set(isAnswered);
    shown.set(
      withTiming(isAnswered ? 0 : 1, homeRevealTiming, (finished) => {
        'worklet';
        if (finished && isAnswered) {
          scheduleOnRN(finish);
        }
      })
    );
  }, [isAnswered, isFolding, reduceMotion, shown]);

  const foldStyle = useAnimatedStyle(() => {
    const progress = shown.get();
    return isFolding.get()
      ? { height: height.get() * progress, marginBottom: -gap * (1 - progress), opacity: progress }
      : { height: 'auto', marginBottom: 0, opacity: progress };
  });

  const handleAnswer = async () => {
    await answerStillUp(question.ringId);

    // Otherwise iOS kept the alarm, and the card stays to try again.
    if (readStillUpQuestion()?.ringId !== question.ringId) {
      haptics.success();
      AccessibilityInfo.announceForAccessibility('Answered. No alarm will ring.');
    }
  };

  return (
    <Animated.View
      accessibilityElementsHidden={isAnswered}
      importantForAccessibility={isAnswered ? 'no-hide-descendants' : 'auto'}
      pointerEvents={isAnswered ? 'none' : 'auto'}
      style={[styles.fold, foldStyle]}>
      <View onLayout={({ nativeEvent }) => height.set(nativeEvent.layout.height)}>
        <FlowPanel style={styles.card}>
          <View accessibilityLiveRegion="polite" style={styles.copy}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
              {title}
            </Text>
            <Text style={[styles.body, { color: colors.textSoft }]}>{body}</Text>
          </View>
          <AppButton
            haptic={false}
            label={STILL_UP_ANSWER}
            onPress={() => void handleAnswer()}
            size="compact"
            // Quiet until it asks: answering right after the check-in would prove nothing.
            variant={question.phase === 'waiting' ? 'secondary' : 'primary'}
          />
        </FlowPanel>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fold: {
    overflow: 'hidden',
  },
  card: {
    borderRadius: Radius.lg,
    gap: Spacing.lg,
    padding: Spacing.lg,
  },
  copy: {
    gap: 4,
  },
  title: {
    ...TextPresets.label,
    fontSize: 17,
    lineHeight: 22,
  },
  body: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 21,
  },
});
