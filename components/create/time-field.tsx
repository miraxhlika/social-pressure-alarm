import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, View, type ViewInstance } from 'react-native';

import { QuickPick, QuickPicks } from '@/components/create/quick-picks';
import { RollingClock } from '@/components/ui/clock-text';
import { DateTimeSheet } from '@/components/ui/date-time-sheet';
import { TimeGlyph } from '@/components/ui/day-dial';
import { Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateSchedule } from '@/hooks/use-create-schedule';
import { QUICK_TIME_PRESETS } from '@/lib/create-schedule-plan';
import { haptics } from '@/lib/haptics';

/** The time, set large. A tap opens the picker, with a few common times at the top. */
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

  const quickTimes = (pick: CreateSchedule['changeTime']) => (
    <QuickPicks>
      {QUICK_TIME_PRESETS.map((preset) => {
        if (preset.kind === 'relative') {
          return (
            <QuickPick
              accessibilityLabel={`Set time to ${preset.offsetMinutes} minutes from now`}
              key={preset.id}
              label={preset.label}
              onPress={() => {
                const nextDate = new Date(Date.now() + preset.offsetMinutes * 60_000);
                nextDate.setSeconds(0, 0);
                pick(nextDate, { relative: true });
              }}
              selected={false}
            />
          );
        }

        const label = new Date(2000, 0, 1, preset.hour, preset.minute)
          .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

        return (
          <QuickPick
            accessibilityLabel={`Set time to ${label}`}
            key={preset.id}
            label={label}
            onPress={() => {
              const nextDate = new Date(time);
              nextDate.setHours(preset.hour, preset.minute, 0, 0);
              pick(nextDate);
            }}
            selected={time.getHours() === preset.hour && time.getMinutes() === preset.minute}
          />
        );
      })}
    </QuickPicks>
  );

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
      {/* Android has its own picker, without room for them. */}
      {Platform.OS === 'android' ? quickTimes(changeTime) : null}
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
          shortcuts={quickTimes((nextTime, options) => {
            setIsTimePickerVisible(false);
            changeTime(nextTime, options);
          })}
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
  timeSection: {
    gap: Spacing.xs,
  },
});
