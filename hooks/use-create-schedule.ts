import { useCallback, useMemo, useState } from 'react';

import { createNextAlarmDateForSchedule } from '@/lib/alarms';
import { getRepeatRule } from '@/lib/alarm-schedule';
import {
  DEFAULT_CUSTOM_REPEAT_DAYS,
  combineDateAndTime,
  createInitialTime,
  formatScheduleDateLabel,
  getDefaultScheduleDate,
  getOneTimeError,
  startOfLocalDay,
  toggleRepeatDay,
} from '@/lib/create-schedule-plan';
import type { RepeatSchedule, RepeatWeekday } from '@/types/alarm';

/**
 * The time, the days and the date of a one-time run.
 * React Compiler would keep "Today" and the first run as they were when the form opened.
 */
export function useCreateSchedule(clearError: () => void) {
  'use no memo';

  const [time, setTime] = useState(() => createInitialTime());
  // null = no explicit date; the one-time date follows the time (today/tomorrow).
  const [pickedDate, setPickedDate] = useState<Date | null>(null);
  const [repeatSchedule, setRepeatSchedule] = useState<RepeatSchedule>('once');
  // The custom day set; kept while a preset is selected so switching back restores it.
  const [repeatDays, setRepeatDays] = useState<RepeatWeekday[]>(DEFAULT_CUSTOM_REPEAT_DAYS);
  const scheduleDate = useMemo(() => pickedDate ?? getDefaultScheduleDate(time), [pickedDate, time]);
  const formattedTime = useMemo(
    () => time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    [time]
  );
  const firstRun =
    repeatSchedule === 'once'
      ? combineDateAndTime(pickedDate ?? getDefaultScheduleDate(time), time)
      : createNextAlarmDateForSchedule(time.getHours(), time.getMinutes(), getRepeatRule({ repeatSchedule, repeatDays }));

  /** Without `repeatDays` the custom day set stays as it was. */
  const load = useCallback(
    (saved: { time: Date; pickedDate: Date | null; repeatSchedule: RepeatSchedule; repeatDays?: RepeatWeekday[] }) => {
      setTime(saved.time);
      setPickedDate(saved.pickedDate);
      setRepeatSchedule(saved.repeatSchedule);
      if (saved.repeatDays) {
        setRepeatDays(saved.repeatDays);
      }
    },
    []
  );

  return {
    firstRun,
    formattedTime,
    pickedDate,
    repeatDays,
    repeatSchedule,
    scheduleDate,
    scheduleDateLabel: formatScheduleDateLabel(scheduleDate),
    time,
    getError: () => getOneTimeError({ repeatSchedule, scheduleDate, time }),
    load,
    /** The days a routine suggests. */
    suggestRepeat: setRepeatSchedule,
    changeDate: (nextDate: Date) => {
      setPickedDate(startOfLocalDay(nextDate));
      clearError();
    },
    changeRepeat: (nextSchedule: RepeatSchedule) => {
      setRepeatSchedule(nextSchedule);
      clearError();
    },
    changeTime: (nextTime: Date, options?: { relative?: boolean }) => {
      setTime(nextTime);
      // "+15m" means from now, so drop any explicitly picked date.
      if (options?.relative) {
        setPickedDate(null);
      }
      clearError();
    },
    toggleDay: (day: RepeatWeekday) => {
      const next = toggleRepeatDay({ repeatSchedule, repeatDays }, day);
      if (!next) {
        return;
      }

      setRepeatSchedule(next.repeatSchedule);
      if (next.repeatDays) {
        setRepeatDays(next.repeatDays);
      }
    },
  };
}

export type CreateSchedule = ReturnType<typeof useCreateSchedule>;
