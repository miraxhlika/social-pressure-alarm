import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ViewInstance } from 'react-native';

import { RollingClock } from '@/components/ui/clock-text';
import { DateTimeSheet } from '@/components/ui/date-time-sheet';
import { TimeGlyph } from '@/components/ui/day-dial';
import { Gutter, Radius, Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateSchedule } from '@/hooks/use-create-schedule';
import { QUICK_TIME_PRESETS } from '@/lib/create-schedule-plan';
import { haptics } from '@/lib/haptics';

/** The time, set large, with a few common ones a tap away. */
export function TimeField({ error, schedule }: { error?: string; schedule: CreateSchedule }) {
  const colors = getAppColors(useColorScheme());
  const { changeTime, formattedTime, time } = schedule;
  const timeButton = useRef<ViewInstance>(null);
  const [isTimePickerVisible, setIsTimePickerVisible] = useState(false);
  const openTimePicker = () => {
    Keyboard.dismiss();
    haptics.selection();

    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        mode: 'time',
        onChange: (event, selectedTime) => {
          if (event.type === 'set' && selectedTime) {
            changeTime(selectedTime);
          }
        },
        value: time,
      });
      return;
    }

    setIsTimePickerVisible(true);
  };

  return (
    <View style={styles.timeSection}>
      <Pressable
        ref={timeButton}
        accessibilityHint="Opens the time picker"
        accessibilityLabel={`Time, ${formattedTime}`}
        accessibilityRole="button"
        onPress={openTimePicker}
        style={({ pressed }) => [styles.timeButton, pressed && styles.pressed]}>
        <RollingClock color={colors.text} kerned maxFontScale={1.1} size={formattedTime.length > 5 ? 84 : 92}>
          {formattedTime}
        </RollingClock>
        <TimeGlyph minutes={time.getHours() * 60 + time.getMinutes()} size={62} />
      </Pressable>
      <ScrollView
        contentContainerStyle={styles.quickTimeRow}
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        style={styles.quickTimeScroll}>
        {QUICK_TIME_PRESETS.map((preset) => {
          const isSelected =
            preset.kind === 'fixed' &&
            time.getHours() === preset.hour &&
            time.getMinutes() === preset.minute;
          const isRelative = preset.kind === 'relative';
          const presetLabel = isRelative ? preset.label : new Date(2000, 0, 1, preset.hour, preset.minute)
            .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

          return (
            <Pressable
              accessibilityLabel={
                preset.kind === 'relative'
                  ? `Set time to ${preset.offsetMinutes} minutes from now`
                  : `Set time to ${presetLabel}`
              }
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              key={preset.id}
              onPress={() => {
                Keyboard.dismiss();
                haptics.selection();
                if (preset.kind === 'relative') {
                  const nextDate = new Date(Date.now() + preset.offsetMinutes * 60_000);
                  nextDate.setSeconds(0, 0);
                  changeTime(nextDate, { relative: true });
                } else {
                  const nextDate = new Date(time);
                  nextDate.setHours(preset.hour, preset.minute, 0, 0);
                  changeTime(nextDate);
                }
              }}
              style={({ pressed }) => [styles.quickTime, pressed && styles.pressed]}>
              <Text
                style={[
                  styles.quickTimeLabel,
                  {
                    color: isSelected ? colors.text : colors.textSoft,
                    fontWeight: isSelected ? '600' : '500',
                  },
                ]}>
                {presetLabel}
              </Text>
              <View
                style={[styles.quickTimeIndex, { backgroundColor: isSelected ? colors.accent : 'transparent' }]}
              />
            </Pressable>
          );
        })}
      </ScrollView>
      {error ? (
        <View
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={[styles.scheduleErrorBanner, { backgroundColor: colors.dangerSurface }]}>
          <Text style={[styles.errorText, styles.scheduleErrorText, { color: colors.danger }]}>{error}</Text>
        </View>
      ) : null}
      {Platform.OS === 'android' ? null : (
        <DateTimeSheet
          returnFocusRef={timeButton}
          confirmLabel="Set time"
          mode="time"
          onClose={() => setIsTimePickerVisible(false)}
          onConfirm={(nextTime) => {
            setIsTimePickerVisible(false);
            changeTime(nextTime);
          }}
          title="Time"
          value={time}
          visible={isTimePickerVisible}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  timeButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
    minHeight: 96,
  },
  errorText: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
  },
  scheduleErrorBanner: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    padding: Spacing.md,
  },
  scheduleErrorText: {
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'left',
  },
  pressed: {
    opacity: 0.6,
  },
  quickTimeScroll: {
    flexGrow: 0,
    marginHorizontal: -Gutter,
  },
  quickTimeRow: {
    gap: Spacing.xl,
    paddingHorizontal: Gutter,
  },
  quickTime: {
    justifyContent: 'center',
    minHeight: 44,
  },
  quickTimeLabel: {
    ...TabularType,
    fontSize: 16,
    lineHeight: 21,
  },
  quickTimeIndex: {
    borderRadius: 1,
    bottom: 2,
    height: 3,
    left: 0,
    position: 'absolute',
    width: 14,
  },
  timeSection: {
    gap: Spacing.xs,
  },
});
