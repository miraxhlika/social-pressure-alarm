import { useCallback, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { hydrateAlarmRuntimeForCurrentUser } from '@/lib/alarms';
import type { AlarmAccess } from '@/lib/attention-plan';
import { getSystemAlarmAccess, requestSystemAlarmAccess } from '@/lib/checkpoint-alarm';

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  // It can only change in Settings or at the prompt, and both bring the app back to the front.
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      listener();
    }
  });

  return () => {
    listeners.delete(listener);
    subscription.remove();
  };
}

/** Whether iOS lets this app set alarms, and a way to ask. */
export function useAlarmAccess(): { access: AlarmAccess; request: () => Promise<AlarmAccess> } {
  const access = useSyncExternalStore(subscribe, getSystemAlarmAccess, getSystemAlarmAccess);
  const request = useCallback(async () => {
    const before = getSystemAlarmAccess();
    const answer = await requestSystemAlarmAccess().catch(getSystemAlarmAccess);
    listeners.forEach((listener) => listener());

    if (answer === 'granted' && before !== 'granted') {
      // Checkpoints that were waiting for this get their rings. A load that already runs may have missed it.
      void hydrateAlarmRuntimeForCurrentUser({ force: true }).catch(() => null);
    }

    return answer;
  }, []);

  return { access, request };
}
