import DateTimePicker, { DateTimePickerAndroid, type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { DisclosureContent } from '@/components/create/disclosure';
import { CreateFieldRow } from '@/components/create/field-row';
import { OptionChip } from '@/components/create/option-chip';
import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateSchedule } from '@/hooks/use-create-schedule';
import { DISPLAY_WEEKDAY_ORDER, getRepeatRule, getRepeatRuleDays, getWeekdayFullName } from '@/lib/alarm-schedule';
import {
  MAX_ONE_TIME_DAYS_AHEAD,
  addLocalDays,
  getRepeatLabel,
  isSameLocalDay,
  startOfLocalDay,
} from '@/lib/create-schedule-plan';
import { haptics } from '@/lib/haptics';
import type { RepeatSchedule } from '@/types/alarm';

const REPEAT_OPTIONS: { value: RepeatSchedule; label: string }[] = [
  { value: 'once', label: 'One-time' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'custom', label: 'Custom days' },
];

/** Which days it runs, or the date of a one-time run. */
export function RepeatField({
  expanded,
  isCalendarVisible,
  onCalendarVisibleChange,
  onToggle,
  schedule,
}: {
  expanded: boolean;
  /** Kept by the form, because the form scrolls along when the calendar opens. */
  isCalendarVisible: boolean;
  onCalendarVisibleChange: (isVisible: boolean) => void;
  onToggle: () => void;
  schedule: CreateSchedule;
}) {
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const largeText = useWindowDimensions().fontScale >= 1.3;
  const { changeDate, repeatDays, repeatSchedule, scheduleDate, scheduleDateLabel } = schedule;
  const today = startOfLocalDay(new Date());
  const tomorrow = addLocalDays(today, 1);
  const maximumScheduleDate = addLocalDays(today, MAX_ONE_TIME_DAYS_AHEAD);
  const isCustomScheduleDate = !isSameLocalDay(scheduleDate, today) && !isSameLocalDay(scheduleDate, tomorrow);
  const activeRepeatDays = getRepeatRuleDays(getRepeatRule({ repeatSchedule, repeatDays }));
  // Keeps the day buttons as they were while they slide away for a one-time checkpoint.
  const [lastRepeatDays, setLastRepeatDays] = useState(activeRepeatDays);
  if (activeRepeatDays && activeRepeatDays.join() !== lastRepeatDays?.join()) setLastRepeatDays(activeRepeatDays);
  const shownRepeatDays = activeRepeatDays ?? lastRepeatDays ?? [];
  // The iOS inline calendar stays open after a pick on purpose: unmounting it in
  // the same tap leaves the recycled native view with a stale selection (its
  // date prop never catches up), so the next open could not re-pick that day.
  // It closes via the Today/Tomorrow chips or by tapping the date chip again.
  const handleScheduleDatePicked = (event: DateTimePickerEvent, selectedDate?: Date) => {
    if (event.type !== 'set' || !selectedDate) {
      return;
    }
    changeDate(selectedDate);
  };
  const openScheduleDatePicker = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        maximumDate: maximumScheduleDate,
        minimumDate: today,
        mode: 'date',
        onChange: handleScheduleDatePicked,
        value: scheduleDate,
      });
      return;
    }
    onCalendarVisibleChange(!isCalendarVisible);
  };

  return (
    <CreateFieldRow
      description={repeatSchedule === 'once' ? 'Runs once on the day you pick' : 'Which days this runs'}
      expanded={expanded}
      onPress={onToggle}
      title="Repeat"
      value={repeatSchedule === 'once' ? scheduleDateLabel : getRepeatLabel(repeatSchedule, repeatDays)}>
      <View>
        <View style={styles.optionGrid}>
          {REPEAT_OPTIONS.map((option) => (
            <OptionChip
              key={option.value}
              onPress={() => schedule.changeRepeat(option.value)}
              selected={repeatSchedule === option.value}
              style={largeText ? { flexBasis: '100%' } : styles.repeatOptionChip}
              title={option.label}
            />
          ))}
        </View>
        <DisclosureContent expanded={Boolean(activeRepeatDays)}>
          <View style={styles.editorBlock}>
            <Text style={[styles.editorLabel, { color: colors.textSoft }]}>On these days</Text>
            <View accessibilityRole="toolbar" style={[styles.weekdayRow, largeText && { flexWrap: 'wrap', justifyContent: 'flex-start' }]}>
              {DISPLAY_WEEKDAY_ORDER.map((day) => {
                const isOn = shownRepeatDays.includes(day);
                const isLastOn = isOn && shownRepeatDays.length === 1;

                return (
                  <Pressable
                    accessibilityHint={isLastOn ? 'At least one day stays selected' : undefined}
                    accessibilityLabel={getWeekdayFullName(day)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: isOn, disabled: isLastOn }}
                    key={day}
                    onPress={() => {
                      if (isLastOn) {
                        haptics.warning();
                        return;
                      }

                      Keyboard.dismiss();
                      haptics.selection();
                      schedule.toggleDay(day);
                    }}
                    style={({ pressed }) => [
                      styles.weekdayToggle,
                      largeText && { flex: 0, width: 46, height: 46 },
                      {
                        backgroundColor: isOn ? colors.primary : colors.card,
                      },
                      pressed && styles.pressed,
                    ]}>
                    <Text maxFontSizeMultiplier={1.6} style={[styles.weekdayToggleText, { color: isOn ? colors.primaryText : colors.text }]}>
                      {getWeekdayFullName(day)[0]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </DisclosureContent>
        <DisclosureContent expanded={repeatSchedule === 'once'}>
          <View style={styles.editorBlock}>
            <Text style={[styles.editorLabel, { color: colors.textSoft }]}>Date</Text>
            <View style={styles.optionGrid}>
              <OptionChip
                onPress={() => {
                  onCalendarVisibleChange(false);
                  changeDate(today);
                }}
                selected={isSameLocalDay(scheduleDate, today)}
                title="Today"
              />
              <OptionChip
                onPress={() => {
                  onCalendarVisibleChange(false);
                  changeDate(tomorrow);
                }}
                selected={isSameLocalDay(scheduleDate, tomorrow)}
                title="Tomorrow"
              />
              <OptionChip
                onPress={openScheduleDatePicker}
                selected={isCustomScheduleDate}
                title={isCustomScheduleDate ? scheduleDateLabel : 'Pick date…'}
              />
            </View>
          </View>
          {Platform.OS === 'ios' ? (
            <DisclosureContent expanded={isCalendarVisible}>
              <DateTimePicker
                accentColor={colors.primary}
                display="inline"
                maximumDate={maximumScheduleDate}
                minimumDate={today}
                mode="date"
                onChange={handleScheduleDatePicked}
                themeVariant={colorScheme === 'dark' ? 'dark' : 'light'}
                value={scheduleDate}
              />
            </DisclosureContent>
          ) : null}
        </DisclosureContent>
      </View>
    </CreateFieldRow>
  );
}

const styles = StyleSheet.create({
  editorLabel: {
    ...TextPresets.eyebrow,
    fontSize: 14,
    lineHeight: 19,
  },
  editorBlock: {
    gap: Spacing.md,
    paddingTop: Spacing.md,
  },
  optionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  repeatOptionChip: {
    // Two per row keeps the four repeat options in a tidy 2×2 grid.
    flexBasis: '40%',
  },
  weekdayRow: {
    flexDirection: 'row',
    gap: Spacing.xs,
    justifyContent: 'space-between',
  },
  weekdayToggle: {
    alignItems: 'center',
    aspectRatio: 1,
    borderCurve: 'continuous',
    borderRadius: Radius.sm,
    flex: 1,
    justifyContent: 'center',
    maxWidth: 46,
  },
  weekdayToggleText: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
  },
  pressed: {
    opacity: 0.6,
  },
});
