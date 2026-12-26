import { useCallback, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { getStepAccess, requestStepAccess } from '@/lib/checkpoint-steps';
import type { StepAccess } from '@/lib/checkpoint-steps-plan';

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

/** Whether this phone counts steps for the app, and a way to ask. */
export function useStepAccess(): { access: StepAccess; request: () => Promise<StepAccess> } {
  const access = useSyncExternalStore(subscribe, getStepAccess, getStepAccess);
  const request = useCallback(async () => {
    const answer = await requestStepAccess().catch(getStepAccess);
    listeners.forEach((listener) => listener());
    return answer;
  }, []);

  return { access, request };
}
