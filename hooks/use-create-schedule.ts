import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { createNextAlarmDateForSchedule } from '@/lib/alarms';
import { getRepeatRule } from '@/lib/alarm-schedule';
import {
  type RepeatChoice,
  chooseDays,
  combineDateAndTime,
  createInitialTime,
  getDefaultScheduleDate,
  getOneTimeError,
  startOfLocalDay,
  toggleRepeatDay,
} from '@/lib/create-schedule-plan';
import type { RepeatSchedule, RepeatWeekday } from '@/types/alarm';

const CLOCK_CHECK_MS = 5_000;

/** Moves on once a minute, so an open form never promises a time that is over. */
function useCurrentMinute() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const update = () => {
      const next = new Date();
      setNow((current) =>
        Math.floor(current.getTime() / 60_000) === Math.floor(next.getTime() / 60_000) ? current : next
      );
    };
    const interval = setInterval(update, CLOCK_CHECK_MS);
    // Timers pause in the background.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        update();
      }
    });

    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, []);

  return now;
}

/** The time, the days and the date of a one-time run. */
export function useCreateSchedule(clearError: () => void) {
  const now = useCurrentMinute();
  const [time, setTime] = useState(() => createInitialTime());
  // null = no explicit date; the one-time date follows the time (today/tomorrow).
  const [pickedDate, setPickedDate] = useState<Date | null>(null);
  // Like most routines, so the form rarely moves once it is filled in.
  const [repeat, setRepeat] = useState<RepeatChoice>({ repeatSchedule: 'daily' });
  // Days that someone set are never replaced by a routine's suggestion.
  const [areDaysSet, setAreDaysSet] = useState(false);
  const [isTimeSet, setIsTimeSet] = useState(false);
  const { repeatDays, repeatSchedule } = repeat;
  const scheduleDate = useMemo(
    () => pickedDate ?? getDefaultScheduleDate(time, now),
    [now, pickedDate, time]
  );
  const formattedTime = useMemo(
    () => time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    [time]
  );
  const firstRun =
    repeatSchedule === 'once'
      ? combineDateAndTime(scheduleDate, time)
      : createNextAlarmDateForSchedule(time.getHours(), time.getMinutes(), getRepeatRule(repeat), now);

  const load = useCallback(
    (saved: {
      time: Date;
      pickedDate: Date | null;
      repeat: RepeatChoice;
      areDaysSet: boolean;
      isTimeSet: boolean;
    }) => {
      setTime(saved.time);
      setPickedDate(saved.pickedDate);
      setRepeat(saved.repeat);
      setAreDaysSet(saved.areDaysSet);
      setIsTimeSet(saved.isTimeSet);
    },
    []
  );

  const changeRepeat = (next: RepeatChoice) => {
    setRepeat(next);
    setAreDaysSet(true);
    clearError();
  };

  return {
    firstRun,
    formattedTime,
    now,
    repeatDays,
    repeatSchedule,
    scheduleDate,
    time,
    getError: () => getOneTimeError({ repeatSchedule, scheduleDate, time }),
    load,
    suggestDays: (suggested: Exclude<RepeatSchedule, 'custom'>) => {
      if (!areDaysSet) {
        setRepeat({ repeatSchedule: suggested });
      }
    },
    suggestTime: (suggested: Date) => {
      if (!isTimeSet) {
        setTime(suggested);
        clearError();
      }
    },
    changeDate: (nextDate: Date) => {
      setPickedDate(startOfLocalDay(nextDate));
      clearError();
    },
    changeDays: (days: readonly RepeatWeekday[]) => changeRepeat(chooseDays(days)),
    changeTime: (nextTime: Date, options?: { relative?: boolean }) => {
      setTime(nextTime);
      setIsTimeSet(true);
      // "+15m" means from now, so drop any explicitly picked date.
      if (options?.relative) {
        setPickedDate(null);
      }
      clearError();
    },
    toggleDay: (day: RepeatWeekday) => changeRepeat(toggleRepeatDay(repeat, day)),
  };
}

export type CreateSchedule = ReturnType<typeof useCreateSchedule>;
