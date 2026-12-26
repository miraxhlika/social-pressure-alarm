import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState } from 'react-native';

import { useAlarmAccess } from '@/hooks/use-alarm-access';
import { isAlarmChoiceAvailable } from '@/lib/alarm-engine';
import { isFeatureOn } from '@/lib/feature-switches';
import { getStillUpCheckDelay, type StillUpQuestion } from '@/lib/still-up-plan';
import { readStillUpQuestion, subscribeToStillUp } from '@/lib/still-up';

/** "Are you still up?" while it is waiting or open. Follows an answer given anywhere. */
export function useStillUp(): StillUpQuestion | null {
  const [question, setQuestion] = useState(readStillUpQuestion);

  useFocusEffect(
    useCallback(() => {
      let timer: ReturnType<typeof setTimeout> | undefined;

      const check = () => {
        clearTimeout(timer);
        const next = readStillUpQuestion();
        setQuestion((current) =>
          current?.ringId === next?.ringId && current?.phase === next?.phase ? current : next
        );

        if (next) {
          timer = setTimeout(check, getStillUpCheckDelay(next, Date.now()));
        }
      };

      check();
      const unsubscribe = subscribeToStillUp(check);
      // It may have been answered on the Lock Screen, and timers pause in the background.
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          check();
        }
      });

      return () => {
        clearTimeout(timer);
        unsubscribe();
        subscription.remove();
      };
    }, [])
  );

  return question;
}

/**
 * Whether an alarm on this phone can ask it at all.
 * React Compiler would keep the first answer of a plain function called while rendering.
 */
export function useCanAskStillUp() {
  'use no memo';

  const { access } = useAlarmAccess();
  return access === 'granted' && isAlarmChoiceAvailable() && isFeatureOn('still_up');
}
