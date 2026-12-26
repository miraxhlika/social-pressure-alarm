import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { DISPLAY_WEEKDAY_ORDER, getWeekdayFullName } from '@/lib/alarm-schedule';
import { haptics } from '@/lib/haptics';
import type { RepeatWeekday } from '@/types/alarm';

/** Seven day buttons, Monday first. The last day that is on can't be turned off, unless no days means something here. */
export function WeekdayPicker({
  days,
  emptyHint,
  onToggle,
}: {
  days: readonly RepeatWeekday[];
  /** What turning off the last day does, for VoiceOver. Without it that isn't possible. */
  emptyHint?: string;
  onToggle: (day: RepeatWeekday) => void;
}) {
  const colors = getAppColors(useColorScheme());
  const largeText = useWindowDimensions().fontScale >= 1.3;

  return (
    <View accessibilityRole="toolbar" style={[styles.row, largeText && styles.rowLarge]}>
      {DISPLAY_WEEKDAY_ORDER.map((day) => {
        const isOn = days.includes(day);
        const isLast = isOn && days.length === 1;
        const isStuck = isLast && !emptyHint;

        return (
          <Pressable
            accessibilityHint={isLast ? emptyHint ?? 'At least one day stays selected' : undefined}
            accessibilityLabel={getWeekdayFullName(day)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: isOn, disabled: isStuck }}
            // Seven across leaves them just under 44 points on a narrow phone.
            hitSlop={{ bottom: 4, left: 2, right: 2, top: 4 }}
            key={day}
            onPress={() => {
              if (isStuck) {
                haptics.warning();
                return;
              }

              haptics.selection();
              onToggle(day);
            }}
            style={({ pressed }) => [
              styles.day,
              largeText && styles.dayLarge,
              { backgroundColor: isOn ? colors.primary : colors.card },
              pressed && styles.pressed,
            ]}>
            <Text maxFontSizeMultiplier={1.6} style={[styles.letter, { color: isOn ? colors.primaryText : colors.text }]}>
              {getWeekdayFullName(day)[0]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: Spacing.xs,
    justifyContent: 'space-between',
  },
  rowLarge: {
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
  },
  day: {
    alignItems: 'center',
    aspectRatio: 1,
    borderCurve: 'continuous',
    borderRadius: Radius.sm,
    flex: 1,
    justifyContent: 'center',
    maxWidth: 46,
  },
  dayLarge: {
    flex: 0,
    height: 46,
    width: 46,
  },
  letter: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
  },
  pressed: {
    opacity: 0.6,
  },
});
