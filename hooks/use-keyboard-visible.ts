import { useSyncExternalStore } from 'react';
import { Keyboard, Platform } from 'react-native';

let isVisible = false;
const listeners = new Set<() => void>();

function setVisible(next: boolean) {
  if (next === isVisible) return;
  isVisible = next;
  listeners.forEach((listener) => listener());
}

// Heard once for the whole app. A screen that opens while the keyboard is closing has missed the
// event that says so, and `Keyboard.isVisible()` still answers yes until it is fully gone.
if (Platform.OS !== 'web') {
  Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setVisible(true));
  Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setVisible(false));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useKeyboardVisible() {
  return useSyncExternalStore(subscribe, () => isVisible, () => false);
}
