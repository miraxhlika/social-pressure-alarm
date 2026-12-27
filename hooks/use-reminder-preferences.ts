import { useRef } from 'react';

import { useAutoSave } from '@/hooks/use-auto-save';
import { isReminderSwitchedOn } from '@/lib/notification-preferences-plan';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationPermissionState,
  type NotificationPreferences,
  ensureNotificationPermissionsAsync,
  getNotificationPermissionState,
  saveNotificationPreferences,
  syncNotificationStrategyAsync,
} from '@/lib/notifications';
import { registerSignedInDevicePushToken } from '@/lib/social/push';

/**
 * The reminder switches and their sound. A change is stored at once. Planning the reminders again
 * can take a while without a connection, so it follows, and is caught up when the app next opens.
 */
export function useReminderPreferences({
  onPermissionState,
  onProblem,
}: {
  onPermissionState: (state: NotificationPermissionState) => void;
  onProblem: (tone: 'danger' | 'warning', message: string) => void;
}) {
  const planning = useRef({ asksForPermission: false, isDue: false, isRunning: false });

  const planReminders = async (asksForPermission: boolean) => {
    const plan = planning.current;
    plan.isDue = true;
    plan.asksForPermission ||= asksForPermission;
    if (plan.isRunning) return;
    plan.isRunning = true;

    while (plan.isDue) {
      const isAsking = plan.asksForPermission;
      plan.isDue = false;
      plan.asksForPermission = false;

      try {
        const isAllowed = isAsking ? await ensureNotificationPermissionsAsync() : true;
        onPermissionState(await getNotificationPermissionState());
        if (!isAllowed) {
          onProblem('warning', 'Saved, but notifications are off, so this can’t reach you yet.');
        }
        await syncNotificationStrategyAsync(undefined, { requestPermissions: false });
        void registerSignedInDevicePushToken().catch(() => null);
      } catch {
        onProblem('danger', 'Saved, but your reminders aren’t updated yet. Open the app again to finish.');
      }
    }

    plan.isRunning = false;
  };

  return useAutoSave<NotificationPreferences>({
    initial: DEFAULT_NOTIFICATION_PREFERENCES,
    onFail: () => onProblem('danger', 'That couldn’t be saved, so it’s back to how it was. Try again.'),
    save: async (next, previous) => {
      await saveNotificationPreferences(next);
      void planReminders(isReminderSwitchedOn(next, previous));
    },
  });
}
