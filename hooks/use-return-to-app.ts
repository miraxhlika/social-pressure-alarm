import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { AppState } from 'react-native';

/** Calls back when the app returns to the front on this screen, which does not count as a new focus. */
export function useReturnToApp(onReturn: () => void) {
  useFocusEffect(
    useCallback(() => {
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          onReturn();
        }
      });
      return () => subscription.remove();
    }, [onReturn])
  );
}
