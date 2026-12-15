import { useEffect, useState } from 'react';

import { getSnoozedUntil, subscribeToSnoozes } from '@/lib/snooze';
import { Alarm } from '@/types/alarm';

/** When each snoozed run will remind again, by checkpoint id. */
export function useSnoozedUntil(alarms: Alarm[]) {
  const [snoozedUntil, setSnoozedUntil] = useState<Map<string, number>>(() => new Map());

  useEffect(() => {
    let isCurrent = true;

    const refresh = () => {
      void getSnoozedUntil(alarms)
        .then((next) => {
          if (isCurrent) {
            setSnoozedUntil(next);
          }
        })
        .catch(() => null);
    };

    refresh();
    // Snoozing from a notification does not refocus the screen that is already open.
    const unsubscribe = subscribeToSnoozes(refresh);

    return () => {
      isCurrent = false;
      unsubscribe();
    };
  }, [alarms]);

  return snoozedUntil;
}
