import { type NotificationSoundId, getNotificationSoundOption, normalizeNotificationSoundId } from './notification-sounds';

/**
 * Which reminders someone gets, worked out from what this phone has stored.
 * No React Native imports so Deno can test it.
 */

export type NotificationPreferences = {
  urgencyRemindersEnabled: boolean;
  eveningReadinessRemindersEnabled: boolean;
  weeklyReviewRemindersEnabled: boolean;
  /** Only heard when something is wrong with the next morning, so it is on for everybody. */
  bedtimeCheckEnabled: boolean;
  /** Global soundscape. A checkpoint's own `soundId` overrides it. */
  soundId?: NotificationSoundId;
};

/** For everyone who had the app before the last call came on by itself. */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  urgencyRemindersEnabled: false,
  eveningReadinessRemindersEnabled: false,
  weeklyReviewRemindersEnabled: false,
  bedtimeCheckEnabled: true,
  soundId: 'terracotta-chime',
};

export const NEW_USER_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  ...DEFAULT_NOTIFICATION_PREFERENCES,
  urgencyRemindersEnabled: true,
};

/** The phone's clock and the server's, which dates the account, can differ by this much. */
const CLOCK_TOLERANCE_MS = 10 * 60 * 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function normalizeNotificationPreferences(value: unknown): NotificationPreferences {
  if (!isRecord(value)) {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }

  return {
    urgencyRemindersEnabled:
      typeof value.urgencyRemindersEnabled === 'boolean'
        ? value.urgencyRemindersEnabled
        : DEFAULT_NOTIFICATION_PREFERENCES.urgencyRemindersEnabled,
    eveningReadinessRemindersEnabled:
      typeof value.eveningReadinessRemindersEnabled === 'boolean'
        ? value.eveningReadinessRemindersEnabled
        : DEFAULT_NOTIFICATION_PREFERENCES.eveningReadinessRemindersEnabled,
    weeklyReviewRemindersEnabled:
      typeof value.weeklyReviewRemindersEnabled === 'boolean'
        ? value.weeklyReviewRemindersEnabled
        : DEFAULT_NOTIFICATION_PREFERENCES.weeklyReviewRemindersEnabled,
    bedtimeCheckEnabled:
      typeof value.bedtimeCheckEnabled === 'boolean'
        ? value.bedtimeCheckEnabled
        : DEFAULT_NOTIFICATION_PREFERENCES.bedtimeCheckEnabled,
    soundId: normalizeNotificationSoundId(value.soundId) ?? DEFAULT_NOTIFICATION_PREFERENCES.soundId,
  };
}

function parseStoredPreferences(value: string) {
  try {
    return normalizeNotificationPreferences(JSON.parse(value));
  } catch {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
}

/** A saved choice always wins. The last call only starts on for people who are new to the app. */
export function resolveNotificationPreferences({
  scoped,
  guest,
  newUserSince,
  accountCreatedAt,
}: {
  /** Stored for whoever is using the app now. */
  scoped: string | null;
  /** Stored while signed out. */
  guest: string | null;
  /** When this phone first opened the app as new. Null if the app was here before that was kept. */
  newUserSince: string | null;
  /** Null while signed out. A date that can't be read counts as an older account. */
  accountCreatedAt: string | null;
}): NotificationPreferences {
  if (scoped !== null) {
    return parseStoredPreferences(scoped);
  }

  const newSinceMs = newUserSince === null ? Number.NaN : Date.parse(newUserSince);

  if (Number.isNaN(newSinceMs)) {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }

  if (accountCreatedAt === null) {
    return NEW_USER_NOTIFICATION_PREFERENCES;
  }

  if (Date.parse(accountCreatedAt) >= newSinceMs - CLOCK_TOLERANCE_MS) {
    return guest === null ? NEW_USER_NOTIFICATION_PREFERENCES : parseStoredPreferences(guest);
  }

  return DEFAULT_NOTIFICATION_PREFERENCES;
}

/** "Glacial Chime · Last call and weekly review on" */
export function getReminderSummary(preferences: NotificationPreferences) {
  const sound = getNotificationSoundOption(preferences.soundId ?? 'default').label;
  const extras = [
    preferences.urgencyRemindersEnabled ? 'last call' : null,
    preferences.eveningReadinessRemindersEnabled ? 'evening prep' : null,
    preferences.weeklyReviewRemindersEnabled ? 'weekly review' : null,
  ].filter((name) => name !== null);

  if (extras.length === 0) {
    return `${sound} · No extra reminders`;
  }

  const list = extras.length > 1 ? `${extras.slice(0, -1).join(', ')} and ${extras.at(-1)}` : extras[0];
  return `${sound} · ${list.charAt(0).toUpperCase()}${list.slice(1)} on`;
}

/** Only switching a reminder on is a reason to ask for notifications. A new sound or switching one off isn't. */
export function isReminderSwitchedOn(next: NotificationPreferences, previous: NotificationPreferences) {
  return (
    [
      'urgencyRemindersEnabled',
      'eveningReadinessRemindersEnabled',
      'weeklyReviewRemindersEnabled',
      'bedtimeCheckEnabled',
    ] as const
  ).some((reminder) => next[reminder] && !previous[reminder]);
}
