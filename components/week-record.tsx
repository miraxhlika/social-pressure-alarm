import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ClockText } from '@/components/ui/clock-text';
import { Plot } from '@/components/ui/plot';
import { Fonts, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';
import { NOTHING_TO_COUNT, WeekRecord as WeekRecordDays, describeDay, formatDays } from '@/lib/week-marks';

/** The last seven days as one reading, and the same days as a row of indices underneath. */
export function WeekRecord({
  isFirst = false,
  onPress,
  record,
}: {
  /** Right under the page title, where a line would only crowd it. */
  isFirst?: boolean;
  onPress: () => void;
  record: WeekRecordDays;
}) {
  const colors = getAppColors(useColorScheme());
  const days = formatDays(record);

  return (
    <Pressable
      accessibilityHint="Opens your history"
      accessibilityLabel={['Last 7 days', days ?? NOTHING_TO_COUNT, ...record.marks.map(describeDay)].join('. ')}
      accessibilityRole="button"
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.record,
        { borderTopColor: colors.line },
        isFirst && styles.first,
        pressed && styles.pressed,
      ]}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.textSoft }]}>Last 7 days</Text>
        <Ionicons color={colors.muted} name="chevron-forward" size={16} />
      </View>
      {days ? (
        <ClockText color={colors.text} maxFontSizeMultiplier={1.4} size={52} weight="light">
          {days}
        </ClockText>
      ) : (
        <Text style={[styles.nothing, { color: colors.text }]}>{NOTHING_TO_COUNT}</Text>
      )}
      <View style={styles.week}>
        {record.marks.map((mark) => (
          <View key={mark.date.toISOString()} style={styles.day}>
            <View style={styles.mark}>
              {mark.status === 'empty' ? (
                <View style={[styles.empty, { backgroundColor: colors.trackStrong }]} />
              ) : (
                <Plot size={26} status={mark.status === 'open' ? 'upcoming' : mark.status} />
              )}
            </View>
            <Text
              maxFontSizeMultiplier={1.3}
              style={[
                styles.dayLabel,
                { color: mark.isToday ? colors.text : colors.muted, fontWeight: mark.isToday ? '600' : '400' },
              ]}>
              {mark.date.toLocaleDateString([], { weekday: 'short' })}
            </Text>
          </View>
        ))}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  record: {
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: Spacing.md,
    paddingTop: Spacing.lg,
  },
  first: {
    borderTopWidth: 0,
  },
  pressed: {
    opacity: 0.6,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: {
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  nothing: {
    ...TextPresets.title,
    fontSize: 20,
    lineHeight: 26,
  },
  week: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: Spacing.xs,
  },
  day: {
    alignItems: 'center',
    gap: Spacing.sm,
    minWidth: 36,
  },
  mark: {
    alignItems: 'center',
    height: 26,
    justifyContent: 'center',
  },
  empty: {
    borderRadius: 2,
    height: 4,
    width: 4,
  },
  dayLabel: {
    fontFamily: Fonts.sans,
    fontSize: 13,
    lineHeight: 17,
  },
});
