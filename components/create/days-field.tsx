import DateTimePicker, { DateTimePickerAndroid, type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useRef } from 'react';
import { Keyboard, Platform, StyleSheet, View, useWindowDimensions, type ViewInstance } from 'react-native';

import { DisclosureContent } from '@/components/create/disclosure';
import { CreateFieldRow } from '@/components/create/field-row';
import { OptionChip } from '@/components/create/option-chip';
import { QuickPick, QuickPicks } from '@/components/create/quick-picks';
import { WeekdayPicker } from '@/components/ui/weekday-picker';
import { Spacing, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateSchedule } from '@/hooks/use-create-schedule';
import {
  MAX_ONE_TIME_DAYS_AHEAD,
  REPEAT_PRESETS,
  addLocalDays,
  describeChosenDays,
  getChosenDays,
  getRepeatPreset,
  isSameLocalDay,
  startOfLocalDay,
} from '@/lib/create-schedule-plan';

/** The days it runs: a usual set, or one tap each. Without any it runs once, on a date. */
export function DaysField({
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
  const { changeDate, changeDays, now, scheduleDate, toggleDay } = schedule;
  const { fontScale } = useWindowDimensions();
  // One row on every phone. Larger text gets a second one, so no word breaks.
  const dateStyle = { flexBasis: 100 * fontScale };
  const dateSection = useRef<ViewInstance>(null);
  const editor = useRef<ViewInstance>(null);
  const activePreset = getRepeatPreset(schedule);
  const today = startOfLocalDay(now);
  const tomorrow = addLocalDays(today, 1);
  const maximumScheduleDate = addLocalDays(today, MAX_ONE_TIME_DAYS_AHEAD);
  const isCustomScheduleDate = !isSameLocalDay(scheduleDate, today) && !isSameLocalDay(scheduleDate, tomorrow);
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
  const pickDate = (date: Date) => {
    onCalendarVisibleChange(false);
    changeDate(date);
  };

  return (
    <CreateFieldRow
      description="Which days it runs"
      expanded={expanded}
      isDescriptionInEditor
      onPress={onToggle}
      title="Days"
      value={describeChosenDays(schedule, now)}>
      <View ref={editor}>
        <QuickPicks>
          {REPEAT_PRESETS.map(({ days, id, label }) => (
            <QuickPick key={id} label={label} onPress={() => changeDays(days)} selected={activePreset === id} />
          ))}
        </QuickPicks>
        <View style={styles.weekdays}>
          <WeekdayPicker
            days={getChosenDays(schedule)}
            emptyHint="Turns off repeating, so it runs once"
            onToggle={(day) => {
              Keyboard.dismiss();
              toggleDay(day);
            }}
          />
        </View>
        <DisclosureContent expanded={activePreset === 'once'} revealRef={editor}>
          <View ref={dateSection}>
            <View style={styles.dates}>
              <OptionChip onPress={() => pickDate(today)} selected={isSameLocalDay(scheduleDate, today)} style={dateStyle} title="Today" />
              <OptionChip
                onPress={() => pickDate(tomorrow)}
                selected={isSameLocalDay(scheduleDate, tomorrow)}
                style={dateStyle}
                title="Tomorrow"
              />
              <OptionChip
                onPress={openScheduleDatePicker}
                selected={isCustomScheduleDate}
                style={dateStyle}
                // The weekday is in the summary. Here it would need a second line.
                title={
                  isCustomScheduleDate
                    ? scheduleDate.toLocaleDateString([], { day: 'numeric', month: 'short' })
                    : 'Pick date'
                }
              />
            </View>
            {Platform.OS === 'ios' ? (
              <DisclosureContent expanded={isCalendarVisible} revealRef={dateSection}>
                <DateTimePicker
                  accentColor={colors.primary}
                  display="inline"
                  maximumDate={maximumScheduleDate}
                  minimumDate={today}
                  mode="date"
                  onChange={handleScheduleDatePicked}
                  style={styles.calendar}
                  themeVariant={colorScheme === 'dark' ? 'dark' : 'light'}
                  value={scheduleDate}
                />
              </DisclosureContent>
            ) : null}
          </View>
        </DisclosureContent>
      </View>
    </CreateFieldRow>
  );
}

const styles = StyleSheet.create({
  // It keeps its own width.
  calendar: {
    alignSelf: 'center',
  },
  weekdays: {
    paddingTop: Spacing.md,
  },
  dates: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    paddingTop: Spacing.md,
  },
});
