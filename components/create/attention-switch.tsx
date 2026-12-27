import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { I18nManager, Keyboard, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { dockSpring } from '@/constants/motion';
import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';
import { useMaterialPreferences } from '@/providers/material-preferences';
import type { CheckpointAttention } from '@/types/alarm';

const CHOICES = [
  { value: 'alarm', title: 'Alarm', icon: 'alarm-outline', effect: 'Rings even on silent' },
  { value: 'reminder', title: 'Reminder', icon: 'notifications-outline', effect: 'Quiet when your phone is on silent' },
] as const;

const INSET = 4;

/** An alarm or a reminder, always in sight, with what the chosen one does right below. */
export function AttentionSwitch({
  alarmBlockedReason,
  isExplained,
  onChange,
  value,
}: {
  /** Why Alarm can't be picked now. The form explains it below. */
  alarmBlockedReason: string;
  /** The form says below what really happens, so the usual line would contradict it. */
  isExplained: boolean;
  onChange: (value: CheckpointAttention) => void;
  value: CheckpointAttention;
}) {
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const isDark = colorScheme === 'dark';
  const { reduceMotion } = useMaterialPreferences();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const target = value === 'alarm' ? 0 : 1;
  const position = useSharedValue(target);
  const travel = Math.max(0, (width - INSET * 2) / 2) * (I18nManager.isRTL ? -1 : 1);

  useEffect(() => {
    position.set(reduceMotion ? target : withSpring(target, dockSpring));
  }, [position, reduceMotion, target]);

  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: position.get() * travel }] }));

  return (
    <View style={styles.block}>
      <View
        accessibilityLabel="How it gets your attention"
        accessibilityRole="radiogroup"
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        style={[styles.track, { backgroundColor: isDark ? colors.card : colors.panelMuted }]}>
        {width > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.thumb,
              { backgroundColor: isDark ? colors.border : colors.elevated, width: (width - INSET * 2) / 2 },
              thumbStyle,
            ]}
          />
        ) : null}
        {CHOICES.map(({ effect, icon, title, value: choice }) => {
          const isSelected = choice === value;
          const blockedReason = choice === 'alarm' ? alarmBlockedReason : '';
          const color = isSelected ? colors.text : blockedReason ? colors.muted : colors.textSoft;

          return (
            <Pressable
              accessibilityLabel={`${title}. ${blockedReason || effect}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: isSelected, disabled: blockedReason !== '' }}
              disabled={blockedReason !== ''}
              key={choice}
              onPress={() => {
                Keyboard.dismiss();
                haptics.selection();
                onChange(choice);
              }}
              style={({ pressed }) => [styles.choice, pressed && !isSelected && styles.pressed]}>
              {fontScale < 1.6 ? <Ionicons color={color} name={icon} size={18} /> : null}
              <Text maxFontSizeMultiplier={2} numberOfLines={1} style={[styles.title, { color }]}>
                {title}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {isExplained ? null : (
        <Text
          // Said with each choice already.
          accessibilityElementsHidden
          importantForAccessibility="no"
          style={[styles.effect, { color: colors.textSoft }]}>
          {CHOICES[target].effect}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: Spacing.sm,
  },
  track: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    flexDirection: 'row',
    padding: INSET,
  },
  thumb: {
    borderCurve: 'continuous',
    borderRadius: Radius.md - INSET,
    bottom: INSET,
    position: 'absolute',
    start: INSET,
    top: INSET,
  },
  choice: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.xs,
    justifyContent: 'center',
    minHeight: 44,
  },
  title: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
  },
  effect: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
