import { useCallback } from 'react';

import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { getReach } from '@/lib/attention-choice-plan';
import {
  ensureNotificationPermissionsAsync,
  getNotificationPermissionState,
  openNotificationSettingsAsync,
  type NotificationPermissionState,
} from '@/lib/notifications';
import { useAppDialog } from '@/providers/app-dialog-provider';
import type { CheckpointAttention } from '@/types/alarm';

export type AskedReach = {
  reach: 'alarm' | 'reminder' | 'nothing';
  /** Alarms were allowed just now, so nobody has heard one yet. */
  didAllowAlarms: boolean;
  /** iOS asked just now, and something was refused. */
  wasRefused: boolean;
  /** They already know it will be a reminder. */
  wasTold: boolean;
};

/**
 * Asks iOS for what a checkpoint needs, at the moment it is saved: alarms for
 * an alarm, and notifications only when it will come as a reminder.
 */
export function useAskToReach() {
  const { alert, confirm } = useAppDialog();
  const { access: alarmAccess, canChoose, request } = useAlarmAttention();

  const askToReach = useCallback(
    async (attention: CheckpointAttention): Promise<AskedReach> => {
      const notifications = await getNotificationPermissionState().catch(
        () => 'undetermined' as NotificationPermissionState
      );
      const asked = { didAllowAlarms: false, wasRefused: false, wasTold: false };
      let reach = getReach({ access: alarmAccess, attention, notifications });

      if (reach === 'ask-alarms') {
        const answer = await request().catch(() => 'denied' as const);
        asked.didAllowAlarms = answer === 'granted';
        asked.wasRefused = !asked.didAllowAlarms;
        reach = getReach({ access: asked.didAllowAlarms ? 'granted' : 'denied', attention, notifications });
      }

      if (reach === 'ask-alarms' || reach === 'ask-notifications') {
        // A second question from iOS right after the first needs a reason.
        if (asked.wasRefused) {
          asked.wasTold = true;
          await alert({
            title: 'A reminder for now',
            description:
              'Without alarms, this comes as a normal notification. Next, allow notifications so it can reach you.',
            dismissLabel: 'Continue',
            icon: 'notifications-outline',
          });
        }

        const isAllowed = await ensureNotificationPermissionsAsync();
        asked.wasRefused ||= !isAllowed;
        reach = isAllowed ? 'reminder' : 'nothing';
      }

      return { ...asked, reach };
    },
    [alarmAccess, alert, request]
  );

  /** After saving an alarm that won't ring. Returns whether there was anything to say. */
  const explainRefusal = useCallback(
    async ({ reach, wasRefused, wasTold }: AskedReach) => {
      if (reach === 'alarm' || !wasRefused || (reach === 'reminder' && wasTold)) {
        return false;
      }

      const openSettings = await confirm({
        ...(reach === 'reminder'
          ? {
              title: 'Saved as a reminder for now',
              description:
                'Alarms aren’t allowed, so this comes as a normal notification. Allow alarms in Settings and it will ring.',
            }
          : {
              title: 'Saved, but it can’t reach you yet',
              description:
                'Alarms and notifications are both off. Allow one of them in Settings. Until then, open the app to check in.',
            }),
        confirmLabel: 'Open Settings',
        cancelLabel: 'Not now',
        icon: 'notifications-off-outline',
      });

      if (openSettings) {
        void openNotificationSettingsAsync().catch(() => null);
      }

      return true;
    },
    [confirm]
  );

  return { alarmAccess, askToReach, canChooseAttention: canChoose, explainRefusal };
}
