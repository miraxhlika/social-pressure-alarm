import { useCallback } from 'react';

import { useAlarmAccess } from '@/hooks/use-alarm-access';
import { isAlarmChoiceAvailable } from '@/lib/alarm-engine';
import { getShownAttention } from '@/lib/attention-choice-plan';
import { resolveAttention, type AlarmAccess } from '@/lib/attention-plan';
import type { Alarm } from '@/types/alarm';

/**
 * What this phone does for a checkpoint, for screens. It follows alarm access when that changes.
 * React Compiler would keep the first answer of a plain function called while rendering.
 */
export function useAlarmAttention() {
  'use no memo';

  const { access: systemAccess, request } = useAlarmAccess();
  const canChoose = isAlarmChoiceAvailable();
  const access: AlarmAccess = canChoose ? systemAccess : 'unsupported';
  const getAttention = useCallback(
    (alarm: Pick<Alarm, 'attention' | 'isPracticeRun'>) => resolveAttention(alarm, access, canChoose),
    [access, canChoose]
  );

  // What a screen may call it: an alarm that could not be set isn't one.
  const getShown = useCallback((alarm: Alarm) => getShownAttention(alarm, getAttention(alarm)), [getAttention]);

  return { access, canChoose, getAttention, getShown, request };
}
