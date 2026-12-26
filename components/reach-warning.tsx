import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { Linking } from 'react-native';

import { FlowListRow } from '@/components/ui/flow-primitives';
import { getAppColors } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { formatScheduledFor, hydrateAlarmRuntimeForCurrentUser } from '@/lib/alarms';
import { getNextFallback, getReachWarning, quoteName, type ReachWarning, type ShownAttention } from '@/lib/attention-choice-plan';
import { haptics } from '@/lib/haptics';
import { ensureNotificationPermissionsAsync, getNotificationPermissionState } from '@/lib/notifications';
import type { Alarm } from '@/types/alarm';

export function readReachWarning(
  alarms: readonly Alarm[],
  areNotificationsOn: boolean,
  getShown: (alarm: Alarm) => ShownAttention,
  now = Date.now()
) {
  return getReachWarning(
    alarms
      .filter((alarm) => alarm.isActive)
      .map((alarm) => ({
        id: alarm.id,
        label: alarm.label,
        attention: getShown(alarm),
        fallback: getNextFallback(alarm.notificationRegistrations, areNotificationsOn, now),
      })),
    areNotificationsOn
  );
}

/** iOS asks only once. After that, the only way to allow alarms is in Settings. */
export function useAllowAlarms(onAllowed: () => void) {
  const { access, request } = useAlarmAttention();
  const canAsk = access === 'undetermined';

  const allowAlarms = useCallback(async () => {
    haptics.selection();

    if (!canAsk) {
      await Linking.openSettings().catch(() => null);
      return;
    }

    const answer = await request().catch(() => access);
    if (answer === 'granted') {
      haptics.success();
      onAllowed();
    } else if (answer === 'undetermined') {
      // The system prompt couldn't open. Settings may still offer the switch.
      await Linking.openSettings().catch(() => null);
    }
  }, [access, canAsk, onAllowed, request]);

  return { allowAlarms, canAsk };
}

export async function allowReminders(onAllowed: () => void) {
  haptics.selection();
  const permission = await getNotificationPermissionState().catch(() => null);
  if (permission === 'denied' || !permission) {
    await Linking.openSettings().catch(() => null);
    return;
  }
  if (await ensureNotificationPermissionsAsync().catch(() => false)) {
    await hydrateAlarmRuntimeForCurrentUser({ force: true }).catch(() => null);
    onAllowed();
  }
}

function getWarningCopy(warning: Extract<ReachWarning, { kind: 'nothing-on' | 'alarms-off' }>, canAsk: boolean) {
  if (warning.kind === 'nothing-on') {
    return canAsk
      ? { title: 'Allow alarms', description: 'Alarms and notifications are off, so nothing can reach you yet.' }
      : {
          title: 'Nothing can reach you',
          description: 'Alarms and notifications are both off. Allow one of them in Settings.',
        };
  }

  const [firstLabel, ...others] = warning.labels;
  const isOne = others.length === 0;
  const what = isOne
    ? `${quoteName(firstLabel)} will come as a reminder`
    : `${warning.labels.length} alarms will come as reminders`;

  return canAsk
    ? { title: 'Allow alarms', description: `${what} until you do.` }
    : { title: 'Alarms are off', description: `${what}. Allow alarms in Settings to make ${isOne ? 'it' : 'them'} ring.` };
}

export function ReachWarningRow({ onAllowed, warning }: { onAllowed: () => void; warning: ReachWarning }) {
  const colors = getAppColors(useColorScheme());
  const router = useRouter();
  const { allowAlarms, canAsk } = useAllowAlarms(onAllowed);

  if (warning.kind === 'later-run' || warning.kind === 'not-set') {
    const hasReminder = warning.kind === 'later-run' && warning.hasReminder;
    const when = warning.kind === 'later-run' ? ` · ${formatScheduledFor(warning.date)}` : '';
    const title = hasReminder ? 'Reminder only' : 'No alert set';
    const action = warning.notificationsOff ? 'Allow notifications for a reminder.' : 'Review the schedule.';
    const description = `${quoteName(warning.label)}${when}. ${action}`;
    return (
      <FlowListRow
        accessibilityLabel={`${title}. ${warning.label}${when}. ${action}`}
        description={description}
        leading={
          <Ionicons
            color={hasReminder ? colors.warning : colors.danger}
            name={hasReminder ? 'notifications-outline' : 'notifications-off-outline'}
            size={22}
          />
        }
        onPress={() => warning.notificationsOff ? void allowReminders(onAllowed) : router.push(`/checkpoint/${warning.id}`)}
        title={title}
      />
    );
  }

  if (warning.kind === 'reminders-off') {
    return (
      <FlowListRow
        description="Checkpoints can’t remind you until notifications are on."
        leading={<Ionicons color={colors.danger} name="notifications-off-outline" size={22} />}
        onPress={() => void allowReminders(onAllowed)}
        title="Reminders are off"
      />
    );
  }

  const { description, title } = getWarningCopy(warning, canAsk);

  return (
    <FlowListRow
      description={description}
      leading={
        <Ionicons
          color={warning.kind === 'nothing-on' ? colors.danger : colors.warning}
          name={warning.kind === 'nothing-on' ? 'notifications-off-outline' : 'alarm-outline'}
          size={22}
        />
      }
      onPress={() => void allowAlarms()}
      title={title}
    />
  );
}
