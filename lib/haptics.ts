import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

const supportsHaptics = Platform.OS === 'ios' || Platform.OS === 'android';

function runBestEffort(action: () => Promise<void>) {
  if (!supportsHaptics) {
    return;
  }

  void action().catch(() => null);
}

/**
 * Semantic tactile feedback helpers mapped to UI intent.
 * Best-effort and silently no-ops on web or unsupported hardware.
 */
export const haptics = {
  /** Subtle tick for tab switches, filter chips, accordions, and option picks. */
  selection() {
    runBestEffort(() => Haptics.selectionAsync());
  },

  /** Crisp light impact for primary button presses, copy confirmations, and toggles. */
  tap() {
    runBestEffort(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
  },

  /** Confident medium impact for live check-in entry, nudges, and gate unlocks. */
  medium() {
    runBestEffort(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
  },

  /** Authoritative heavy impact for decisive thresholds. */
  heavy() {
    runBestEffort(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy));
  },

  /** Positive confirmation notification for completed check-ins or linked proof codes. */
  success() {
    runBestEffort(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
  },

  /** Cautionary pulse for validation gaps or critical countdown thresholds. */
  warning() {
    runBestEffort(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
  },

  /** Sharp rejection pulse for wrong proof codes or destructive failures. */
  error() {
    runBestEffort(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
  },
};
