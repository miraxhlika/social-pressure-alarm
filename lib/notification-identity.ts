export type NotificationIdentity = {
  identifier: string;
  content?: {
    data?: Record<string, unknown> | null;
  } | null;
};

/** A real alarm in a checkpoint's list of reminders. iOS doesn't know it by this id. */
const RING_ID_PREFIX = 'ring:';

export function getRingRegistrationId(systemAlarmId: string) {
  return `${RING_ID_PREFIX}${systemAlarmId}`;
}

/** Tells the real alarms in a checkpoint's list of reminders from its notifications. */
export function splitReminderIds(identifiers: Iterable<string>) {
  const ids = [...new Set(identifiers)];

  return {
    notificationIds: ids.filter((id) => !id.startsWith(RING_ID_PREFIX)),
    systemAlarmIds: ids
      .filter((id) => id.startsWith(RING_ID_PREFIX))
      .map((id) => id.slice(RING_ID_PREFIX.length)),
  };
}

export function getNotificationAlarmId(notification: NotificationIdentity) {
  const alarmId = notification.content?.data?.alarmId;
  return typeof alarmId === 'string' && alarmId.trim().length > 0 ? alarmId : null;
}

export function getNotificationIdsForAlarms(
  notifications: NotificationIdentity[],
  alarmIds: Iterable<string>,
  preservedNotificationIds: Iterable<string> = []
) {
  const alarmIdSet = new Set(alarmIds);
  const preservedNotificationIdSet = new Set(preservedNotificationIds);

  return notifications
    .filter((notification) => {
      const alarmId = getNotificationAlarmId(notification);
      return alarmId !== null && alarmIdSet.has(alarmId);
    })
    .filter((notification) => !preservedNotificationIdSet.has(notification.identifier))
    .map((notification) => notification.identifier);
}

export type ShownNotification = { date: number; request: NotificationIdentity };

export type CheckpointOutlook = {
  id: string;
  /** Null when nothing comes after the finished run. */
  nextRunAtMs: number | null;
  nextPrepAtMs: number | null;
};

/** The ones that ask for a check-in. */
const CALL_KINDS = ['primary', 'urgency', 'snooze'];
/** iOS can deliver a moment before the minute. */
const EARLY_DELIVERY_MS = 1000;

/**
 * What is still on the Lock Screen for runs that are over. It goes by when it was shown, because a
 * miss can be recorded a day later, while the next reminder is already there.
 */
export function getFinishedNotificationIds(
  shown: readonly ShownNotification[],
  checkpoints: readonly CheckpointOutlook[]
) {
  const checkpointsById = new Map(checkpoints.map((checkpoint) => [checkpoint.id, checkpoint]));

  return shown
    .filter(({ date, request }) => {
      const checkpoint = checkpointsById.get(getNotificationAlarmId(request) ?? '');
      const kind = String(request.content?.data?.kind);
      const isCall = CALL_KINDS.includes(kind);

      if (!checkpoint || (!isCall && kind !== 'readiness')) {
        return false;
      }

      const nextAtMs = isCall ? checkpoint.nextRunAtMs : checkpoint.nextPrepAtMs;
      return nextAtMs === null || date < nextAtMs - EARLY_DELIVERY_MS;
    })
    .map(({ request }) => request.identifier);
}

export function getOrphanedNotificationIds(
  notifications: NotificationIdentity[],
  activeAlarmIds: Iterable<string>
) {
  const activeAlarmIdSet = new Set(activeAlarmIds);

  return notifications
    .filter((notification) => {
      const alarmId = getNotificationAlarmId(notification);
      if (alarmId !== null) {
        return !activeAlarmIdSet.has(alarmId);
      }

      // Requests using our checkpoint namespace but missing modern payload data
      // cannot be safely associated with an active alarm. Remove them and let
      // foreground reconciliation recreate a valid request when appropriate.
      return notification.identifier.startsWith('checkpoint:');
    })
    .map((notification) => notification.identifier);
}

/** The one evening notice about whatever is wrong. It belongs to no single checkpoint. */
export const BEDTIME_CHECK_KIND = 'bedtime-check';

/** Which reminders to give up first when there isn't room for all of them. */
const OPTIONAL_KINDS_BY_IMPORTANCE = [BEDTIME_CHECK_KIND, 'urgency', 'readiness'];

/**
 * The last calls and evening preps to cancel so another checkpoint's own reminders fit. Evening
 * preps go first. Within a kind, one checkpoint loses all of them before the next one loses any.
 * Without an `alarmId` it is the bedtime check that needs the room.
 */
export function getOptionalNotificationsToEvict(
  scheduled: NotificationIdentity[],
  alarmId: string | null,
  needed: number
) {
  const getRank = (notification: NotificationIdentity) =>
    OPTIONAL_KINDS_BY_IMPORTANCE.indexOf(String(notification.content?.data?.kind));

  return scheduled
    .filter((notification) => {
      // Null for the bedtime check, so that never makes room for itself.
      return getNotificationAlarmId(notification) !== alarmId && getRank(notification) >= 0;
    })
    .sort((left, right) => getRank(right) - getRank(left) || (left.identifier < right.identifier ? 1 : -1))
    .slice(0, Math.max(0, needed))
    .map((notification) => notification.identifier);
}

/**
 * Most important first. Within a kind, the ones already scheduled lead, so a checkpoint that lost
 * some keeps the rest instead of swapping one for another each time the app opens.
 */
export function orderOptionalNotifications<T extends { identifier: string; kind: string }>(
  optional: T[],
  scheduled: NotificationIdentity[]
) {
  const scheduledIds = new Set(scheduled.map((notification) => notification.identifier));
  // A dated reminder for the checkpoint itself isn't in the list, so it ranks before the extras.
  const getRank = (item: T) => OPTIONAL_KINDS_BY_IMPORTANCE.indexOf(item.kind);

  return [...optional].sort(
    (left, right) =>
      getRank(left) - getRank(right) ||
      Number(scheduledIds.has(right.identifier)) - Number(scheduledIds.has(left.identifier))
  );
}
