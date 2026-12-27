import { Linking, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { Alarm, AlarmNotificationKind, AlarmNotificationRegistration } from '@/types/alarm';
import { createNextAlarmDateForSchedule, forgetReminders, formatAlarmTime } from '@/lib/alarms';
import {
  getRepeatRule,
  getRepeatRuleDays,
  getRepeatRuleKey,
  isOnRepeatDay,
  shiftWeekdayAndTime,
} from '@/lib/alarm-schedule';
import {
  cancelRings,
  getAttentionOnThisPhone,
  listStillUpRingIds,
  removeOrphanedRings,
  removeRings,
  removeStillUpRings,
  setRings,
} from '@/lib/alarm-engine';
import { withFallbackDates } from '@/lib/attention-choice-plan';
import { describeBedtimeNotice, getBedtimeProblemKey, type BedtimeNotice } from '@/lib/bedtime-check-plan';
import { loadFeatureSwitches } from '@/lib/feature-switches';
import { getHeldDays, getHeldRuns } from '@/lib/held-reminders';
import {
  BEDTIME_CHECK_KIND,
  getFinishedNotificationIds,
  getNotificationAlarmId,
  getNotificationIdsForAlarms,
  getOptionalNotificationsToEvict,
  getOrphanedNotificationIds,
  orderOptionalNotifications,
  splitReminderIds,
} from '@/lib/notification-identity';
import {
  NOTIFICATION_ACTION_IDS,
  NOTIFICATION_CATEGORY_DEFINITIONS,
  NOTIFICATION_CATEGORY_IDS,
  getCheckpointInterruptionLevel,
  getCheckpointNotificationCategory,
  getCheckpointNotificationCategoryForKind,
} from '@/lib/notification-categories';
import { canAnswerStillUpInBackground } from '@/lib/checkpoint-alarm';
import { canRecordDoneInBackground } from '@/lib/lock-screen-done';
import {
  getCheckpointNotificationCopy,
  getCheckpointReadinessNotificationCopy,
  getWeeklyReviewNotificationCopy,
} from '@/lib/checkpoint-templates';
import {
  ANDROID_CUSTOM_SOUND_CHANNELS,
  DEFAULT_ALARM_CHANNEL_ID,
  getAndroidChannelIdForSound,
  getNotificationSoundFileName,
  resolveNotificationSoundId,
} from '@/lib/notification-sounds';
import { readAccountCreatedAt, readNewUserSince } from '@/lib/new-user-since';
import {
  type NotificationPreferences,
  normalizeNotificationPreferences,
  resolveNotificationPreferences,
} from '@/lib/notification-preferences-plan';
import { formatStillUpTime, getStillUpNotificationCopy } from '@/lib/still-up-plan';
import {
  GUEST_STORAGE_SCOPE,
  readScopedStorageValue,
  readScopedStorageValueForScope,
  writeScopedStorageValue,
} from '@/lib/storage';

export { DEFAULT_NOTIFICATION_PREFERENCES, type NotificationPreferences } from '@/lib/notification-preferences-plan';

const ALARM_CHANNEL_ID = DEFAULT_ALARM_CHANNEL_ID;
const SOCIAL_PUSH_CHANNEL_ID = 'social-pressure-social-alerts';
const NOTIFICATION_PREFERENCES_STORAGE_KEY = 'social-pressure-alarm/notification-preferences';
const WEEKLY_REVIEW_NOTIFICATION_STORAGE_KEY = 'social-pressure-alarm/weekly-review-notification';
const CHECKPOINT_NOTIFICATION_ID_PREFIX = 'checkpoint';
const WEEKLY_REVIEW_NOTIFICATION_ID = 'weekly-review:1';
/** Not under the checkpoint prefix, because it can be about several and goes by its own rules. */
const BEDTIME_CHECK_NOTIFICATION_ID = 'bedtime-check:1';
const STILL_UP_NOTIFICATION_ID_PREFIX = 'still-up:';
const IOS_PENDING_NOTIFICATION_LIMIT = 64;

/** Real alarms are set by `lib/alarm-engine.ts`. */
type ReminderKind = Exclude<AlarmNotificationKind, 'ring'>;

type NotificationPlanItem = {
  identifier: string;
  kind: ReminderKind;
  optional: boolean;
  request: Parameters<typeof Notifications.scheduleNotificationAsync>[0];
  triggerSignature: string;
  weekday?: number;
};

export type NotificationPermissionState = 'granted' | 'provisional' | 'denied' | 'undetermined';

export class NotificationPermissionRequiredError extends Error {
  constructor() {
    super('Notifications are off. Enable them in device settings before scheduling this checkpoint.');
    this.name = 'NotificationPermissionRequiredError';
  }
}

export function isNotificationPermissionRequiredError(error: unknown) {
  return error instanceof NotificationPermissionRequiredError;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

let androidChannelsPromise: Promise<void> | null = null;

async function createAndroidNotificationChannelsAsync() {
  await Notifications.setNotificationChannelAsync(ALARM_CHANNEL_ID, {
    name: 'Checkpoint reminders',
    importance: Notifications.AndroidImportance.MAX,
    sound: 'default',
    vibrationPattern: [0, 300, 200, 300],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  // Android fixes a channel's sound at creation, so each tone has its own.
  await Promise.all(
    ANDROID_CUSTOM_SOUND_CHANNELS.map((channel) =>
      Notifications.setNotificationChannelAsync(channel.id, {
        name: channel.name,
        importance: Notifications.AndroidImportance.MAX,
        sound: channel.sound,
        vibrationPattern: [0, 300, 200, 300],
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      })
    )
  );
  await Notifications.setNotificationChannelAsync(SOCIAL_PUSH_CHANNEL_ID, {
    name: 'Circle alerts',
    importance: Notifications.AndroidImportance.HIGH,
    sound: 'default',
    vibrationPattern: [0, 250, 200, 250],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
}

/** Creates the Android channels once per launch; a no-op on other platforms. */
function ensureAndroidNotificationChannelsAsync() {
  if (Platform.OS !== 'android') {
    return Promise.resolve();
  }

  androidChannelsPromise ??= createAndroidNotificationChannelsAsync().catch((error) => {
    androidChannelsPromise = null;
    throw error;
  });
  return androidChannelsPromise;
}

function getNotificationSound(alarm: Pick<Alarm, 'soundId'> | null, preferences: NotificationPreferences, kind: string) {
  const soundId = resolveNotificationSoundId({
    alarmSoundId: alarm?.soundId,
    kind,
    preferenceSoundId: preferences.soundId,
  });

  return {
    soundId,
    sound: getNotificationSoundFileName(soundId),
    channelId: getAndroidChannelIdForSound(soundId),
  };
}

function withChannelId(trigger: Notifications.SchedulableNotificationTriggerInput, channelId: string) {
  return { ...trigger, channelId } as Notifications.SchedulableNotificationTriggerInput;
}

export async function configureNotificationsAsync() {
  if (Platform.OS === 'android') {
    await ensureAndroidNotificationChannelsAsync();
  }

  if (Platform.OS === 'ios' || Platform.OS === 'android') {
    // One at a time: expo-notifications drops categories that are registered at the same moment,
    // and a reminder without its category has no buttons.
    for (const category of NOTIFICATION_CATEGORY_DEFINITIONS) {
      await Notifications.setNotificationCategoryAsync(
        category.identifier,
        category.actions.map((action) => ({
          identifier: action.identifier,
          buttonTitle: action.buttonTitle,
          options: {
            opensAppToForeground:
              action.options.opensAppToForeground ||
              (action.identifier === NOTIFICATION_ACTION_IDS.MARK_DONE && !canRecordDoneInBackground()) ||
              (action.identifier === NOTIFICATION_ACTION_IDS.IM_UP && !canAnswerStillUpInBackground()),
          },
        }))
      ).catch(() => null);
    }
  }
}

function getWeeklyReviewNotificationId(rawValue: string | null) {
  return rawValue && rawValue.trim().length > 0 ? rawValue.trim() : null;
}

function getUrgencyReminderDelaySeconds(gracePeriodSeconds: number) {
  if (gracePeriodSeconds < 90) {
    return null;
  }

  const halfWindow = Math.floor(gracePeriodSeconds / 2);
  return Math.min(gracePeriodSeconds - 30, Math.max(45, halfWindow));
}

function shouldScheduleEveningReadinessReminder(alarm: Alarm, scheduledFor: Date) {
  const isMorningCheckpoint = scheduledFor.getHours() < 12;
  return isMorningCheckpoint && alarm.repeatSchedule !== 'once';
}

function getEveningReadinessDate(scheduledFor: Date) {
  const reminderDate = new Date(scheduledFor);
  reminderDate.setDate(reminderDate.getDate() - 1);
  reminderDate.setHours(20, 0, 0, 0);
  return reminderDate;
}

function getCheckpointNotificationId(
  alarmId: string,
  scheduleRevision: number,
  kind: ReminderKind | 'snooze',
  slot: string
) {
  return [CHECKPOINT_NOTIFICATION_ID_PREFIX, alarmId, `r${scheduleRevision}`, kind, slot].join(':');
}

async function scheduleLocalNotificationAsync(
  request: Parameters<typeof Notifications.scheduleNotificationAsync>[0],
  failureMessage: string
) {
  try {
    return await Notifications.scheduleNotificationAsync(request);
  } catch (error) {
    if (__DEV__) {
      console.error('[notifications] Native scheduling failed', error);
    }

    throw new Error(failureMessage);
  }
}

export async function readNotificationPreferences() {
  const { scope, value: scoped } = await readScopedStorageValue(NOTIFICATION_PREFERENCES_STORAGE_KEY);

  if (scoped !== null) {
    return resolveNotificationPreferences({ scoped, guest: null, newUserSince: null, accountCreatedAt: null });
  }

  const [guest, newUserSince, accountCreatedAt] = await Promise.all([
    readScopedStorageValueForScope(NOTIFICATION_PREFERENCES_STORAGE_KEY, GUEST_STORAGE_SCOPE),
    readNewUserSince(),
    scope === GUEST_STORAGE_SCOPE ? null : readAccountCreatedAt(scope),
  ]);

  return resolveNotificationPreferences({ scoped, guest: guest.value, newUserSince, accountCreatedAt });
}

export async function saveNotificationPreferences(preferences: NotificationPreferences) {
  const normalizedPreferences = normalizeNotificationPreferences(preferences);
  await writeScopedStorageValue(NOTIFICATION_PREFERENCES_STORAGE_KEY, JSON.stringify(normalizedPreferences));
  return normalizedPreferences;
}

export async function getNotificationPermissionState(): Promise<NotificationPermissionState> {
  const currentSettings = await Notifications.getPermissionsAsync();

  if (currentSettings.granted) {
    return 'granted';
  }

  if (currentSettings.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) {
    return 'provisional';
  }

  if (currentSettings.canAskAgain) {
    return 'undetermined';
  }

  return 'denied';
}

function hasUsableNotificationPermission(settings: Notifications.NotificationPermissionsStatus) {
  return settings.granted || settings.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

export function isNotificationPermissionEnabled(state: NotificationPermissionState) {
  return state === 'granted' || state === 'provisional';
}

export async function openNotificationSettingsAsync() {
  await Linking.openSettings();
}

export async function ensureNotificationPermissionsAsync() {
  const currentSettings = await Notifications.getPermissionsAsync();

  if (hasUsableNotificationPermission(currentSettings)) {
    return true;
  }

  if (!currentSettings.canAskAgain) {
    return false;
  }

  const requested = await Notifications.requestPermissionsAsync();
  return hasUsableNotificationPermission(requested);
}

export function getAlarmNotificationStrategyKey(
  alarm: Alarm,
  preferences: NotificationPreferences,
  scheduledFor: Date
) {
  return [
    'core:7',
    `attention:${getAttentionOnThisPhone(alarm)}`,
    `schedule:${getRepeatRuleKey(getRepeatRule(alarm))}:${alarm.hour}:${alarm.minute}:${alarm.timezone}:${alarm.scheduleRevision}`,
    `category:${getCheckpointNotificationCategory(alarm)}`,
    `urgency:${preferences.urgencyRemindersEnabled && getUrgencyReminderDelaySeconds(alarm.gracePeriodSeconds) ? 1 : 0}`,
    `readiness:${
      preferences.eveningReadinessRemindersEnabled && shouldScheduleEveningReadinessReminder(alarm, scheduledFor) ? 1 : 0
    }`,
    `sound:${resolveNotificationSoundId({ alarmSoundId: alarm.soundId, preferenceSoundId: preferences.soundId })}`,
  ].join('|');
}

function createPlanItem(
  alarm: Alarm,
  preferences: NotificationPreferences,
  kind: ReminderKind,
  slot: string,
  baseTrigger: Notifications.SchedulableNotificationTriggerInput,
  copy: { title: string; body: string },
  optional: boolean,
  weekday?: number
): NotificationPlanItem {
  const categoryIdentifier = getCheckpointNotificationCategoryForKind(alarm, kind);
  const { channelId, sound, soundId } = getNotificationSound(alarm, preferences, kind);
  const trigger = withChannelId(baseTrigger, channelId);
  const interruptionLevel = getCheckpointInterruptionLevel(kind);
  // Sound, wording and interruption level are part of the signature so a change
  // to any of them replaces a reminder that is already registered.
  const triggerSignature = JSON.stringify({
    trigger,
    categoryIdentifier: categoryIdentifier ?? null,
    soundId,
    interruptionLevel,
    title: copy.title,
    body: copy.body,
  });
  const identifier = getCheckpointNotificationId(alarm.id, alarm.scheduleRevision, kind, slot);

  return {
    identifier,
    kind,
    optional,
    triggerSignature,
    weekday,
    request: {
      identifier,
      content: {
        title: copy.title,
        body: copy.body,
        sound,
        interruptionLevel,
        ...(categoryIdentifier ? { categoryIdentifier } : {}),
        data: {
          alarmId: alarm.id,
          kind,
          repeatSchedule: alarm.repeatSchedule,
          scheduleRevision: alarm.scheduleRevision,
          timezone: alarm.timezone,
          triggerSignature,
        },
      },
      trigger,
    },
  };
}

function buildRecurringItems(
  alarm: Alarm,
  preferences: NotificationPreferences,
  kind: ReminderKind,
  hour: number,
  minute: number,
  copy: { title: string; body: string },
  optional: boolean,
  weekdays?: number[]
) {
  const rule = getRepeatRule(alarm);

  if (rule === 'daily' && !weekdays) {
    return [
      createPlanItem(
        alarm,
        preferences,
        kind,
        'daily',
        {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          hour,
          minute,
          channelId: ALARM_CHANNEL_ID,
        },
        copy,
        optional
      ),
    ];
  }

  return (weekdays ?? getExpoRepeatWeekdays(alarm)).map((weekday) =>
    createPlanItem(
      alarm,
      preferences,
      kind,
      `w${weekday}`,
      {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        weekday,
        hour,
        minute,
        channelId: ALARM_CHANNEL_ID,
      },
      copy,
      optional,
      weekday
    )
  );
}

/** Expo weekly triggers number days 1 (Sunday) … 7 (Saturday). */
function getExpoRepeatWeekdays(alarm: Alarm) {
  return (getRepeatRuleDays(getRepeatRule(alarm)) ?? []).map((day) => day + 1);
}

/** Reminders for one dated run, which no repeating trigger covers. */
function buildSingleRunItems(
  alarm: Alarm,
  preferences: NotificationPreferences,
  scheduledFor: Date,
  primaryCopy: { title: string; body: string },
  options: { optional?: boolean; withLastCall?: boolean } = {}
) {
  const items = [
    createPlanItem(
      alarm,
      preferences,
      'primary',
      scheduledFor.toISOString(),
      {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: scheduledFor,
        channelId: ALARM_CHANNEL_ID,
      },
      primaryCopy,
      options.optional ?? false
    ),
  ];
  const reminderDelaySeconds = preferences.urgencyRemindersEnabled && options.withLastCall !== false
    ? getUrgencyReminderDelaySeconds(alarm.gracePeriodSeconds)
    : null;

  if (reminderDelaySeconds && reminderDelaySeconds < alarm.gracePeriodSeconds) {
    const reminderDate = new Date(scheduledFor.getTime() + reminderDelaySeconds * 1000);
    items.push(
      createPlanItem(
        alarm,
        preferences,
        'urgency',
        reminderDate.toISOString(),
        {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: reminderDate,
          channelId: ALARM_CHANNEL_ID,
        },
        getCheckpointNotificationCopy(alarm, alarm.gracePeriodSeconds - reminderDelaySeconds),
        true
      )
    );
  }

  return items;
}

function getTitledPrimaryCopy(alarm: Alarm) {
  const primaryCopy = getCheckpointNotificationCopy(alarm);
  return { ...primaryCopy, title: `${primaryCopy.title} · ${formatAlarmTime(alarm.hour, alarm.minute)}` };
}

export function buildAlarmNotificationPlan(
  alarm: Alarm,
  preferences: NotificationPreferences,
  scheduledFor: Date
) {
  const titledPrimaryCopy = getTitledPrimaryCopy(alarm);

  if (alarm.repeatSchedule === 'once') {
    return buildSingleRunItems(alarm, preferences, scheduledFor, titledPrimaryCopy);
  }

  const rule = getRepeatRule(alarm);
  const repeatWeekdays = getExpoRepeatWeekdays(alarm);
  const heldInput = {
    scheduledFor,
    hour: alarm.hour,
    minute: alarm.minute,
    repeat: rule,
    timezone: alarm.timezone,
    now: new Date(),
  };
  // Undefined means no day is held, so a daily checkpoint keeps its single daily trigger.
  const getRemindableWeekdays = (heldDays: readonly number[]) =>
    heldDays.length === 0 ? undefined : repeatWeekdays.filter((weekday) => !heldDays.includes(weekday - 1));

  const heldDays = getHeldDays(heldInput);
  const items = buildRecurringItems(
    alarm,
    preferences,
    'primary',
    alarm.hour,
    alarm.minute,
    titledPrimaryCopy,
    false,
    getRemindableWeekdays(heldDays)
  );

  if (!isOnRepeatDay(scheduledFor, rule, alarm.timezone)) {
    items.push(...buildSingleRunItems(alarm, preferences, scheduledFor, titledPrimaryCopy));
  }

  for (const run of getHeldRuns(heldInput, heldDays)) {
    const isNextRun = run.getTime() === scheduledFor.getTime();
    items.push(
      ...buildSingleRunItems(alarm, preferences, run, titledPrimaryCopy, {
        optional: !isNextRun,
        withLastCall: isNextRun,
      })
    );
  }

  const urgencyDelaySeconds = preferences.urgencyRemindersEnabled
    ? getUrgencyReminderDelaySeconds(alarm.gracePeriodSeconds)
    : null;
  const urgencyDelayMinutes = urgencyDelaySeconds ? Math.floor(urgencyDelaySeconds / 60) : 0;

  if (urgencyDelayMinutes > 0 && urgencyDelayMinutes * 60 < alarm.gracePeriodSeconds) {
    const urgencyCopy = getCheckpointNotificationCopy(
      alarm,
      alarm.gracePeriodSeconds - urgencyDelayMinutes * 60
    );
    const urgencyWeekdays = getRemindableWeekdays(
      getHeldDays(heldInput, (run) => new Date(run.getTime() + urgencyDelayMinutes * 60_000))
    );

    if (rule === 'daily' && !urgencyWeekdays) {
      const shifted = shiftWeekdayAndTime(1, alarm.hour, alarm.minute, urgencyDelayMinutes);
      items.push(...buildRecurringItems(alarm, preferences, 'urgency', shifted.hour, shifted.minute, urgencyCopy, true));
    } else {
      for (const sourceWeekday of urgencyWeekdays ?? repeatWeekdays) {
        const shifted = shiftWeekdayAndTime(sourceWeekday, alarm.hour, alarm.minute, urgencyDelayMinutes);
        items.push(
          ...buildRecurringItems(
            alarm,
            preferences,
            'urgency',
            shifted.hour,
            shifted.minute,
            urgencyCopy,
            true,
            [shifted.weekday]
          )
        );
      }
    }
  }

  if (preferences.eveningReadinessRemindersEnabled && scheduledFor.getHours() < 12) {
    const readinessCopy = getCheckpointReadinessNotificationCopy(alarm);
    const readinessWeekdays = getRemindableWeekdays(getHeldDays(heldInput, getEveningReadinessDate));
    items.push(
      ...buildRecurringItems(
        alarm,
        preferences,
        'readiness',
        20,
        0,
        readinessCopy,
        true,
        // The evening before each repeat day; daily alarms keep a single daily trigger.
        rule === 'daily' && !readinessWeekdays
          ? undefined
          : (readinessWeekdays ?? repeatWeekdays).map((weekday) => ((weekday + 5) % 7) + 1)
      )
    );
  }

  return items;
}

type ScheduleOptions = {
  scheduledFor?: string;
  /** For trying a missed run again now. Only alarms can: a reminder at this moment has no use. */
  isOpenRun?: boolean;
  /** Checkpoints that are set right after this one. */
  laterAlarms?: readonly Alarm[];
};

/** What a checkpoint still needs as a notification when real alarms open its runs. */
function buildPlanBesideRings(
  alarm: Alarm,
  preferences: NotificationPreferences,
  scheduledFor: Date,
  runsWithoutRing: readonly Date[]
) {
  return [
    ...buildAlarmNotificationPlan(alarm, preferences, scheduledFor).filter((item) => item.kind === 'readiness'),
    ...runsWithoutRing.flatMap((run) =>
      buildSingleRunItems(alarm, preferences, run, getTitledPrimaryCopy(alarm), { optional: true, withLastCall: false })
    ),
  ];
}

/**
 * Sets what calls for this checkpoint: a real alarm or a reminder, never both. The new one is in
 * place before the old one goes, and a refused alarm becomes a reminder. With notifications off that
 * is not possible either: then nothing is set, and `isNothingSet` says so for the caller to tell.
 */
export async function reconcileAlarmNotificationPlanAsync(alarm: Alarm, options?: ScheduleOptions) {
  const scheduledFor = options?.scheduledFor
    ? new Date(options.scheduledFor)
    : createNextAlarmDateForSchedule(alarm.hour, alarm.minute, getRepeatRule(alarm));

  if (Number.isNaN(scheduledFor.getTime()) || (!options?.isOpenRun && scheduledFor.getTime() <= Date.now())) {
    throw new Error('The checkpoint time has already passed. Choose a future time and try again.');
  }

  await loadFeatureSwitches();
  const isAlarm = getAttentionOnThisPhone(alarm) === 'alarm';
  const rings = isAlarm ? await setRings(alarm, scheduledFor, options) : null;

  const ringRegistrations = rings ? withFallbackDates(rings.registrations, rings.runsWithoutRing) : [];

  if (!rings && options?.isOpenRun) {
    throw new Error('The alarm could not be set.');
  }

  if (rings && rings.evictedIds.length > 0) {
    await forgetReminders(rings.evictedIds).catch(() => null);
  }

  const [permissionState, preferences] = await Promise.all([
    getNotificationPermissionState(),
    readNotificationPreferences(),
  ]);

  if (!isNotificationPermissionEnabled(permissionState)) {
    if (!rings) {
      // Any that are left belong to an earlier version of this checkpoint.
      await removeRings([alarm.id]);

      if (!isAlarm) {
        throw new NotificationPermissionRequiredError();
      }
    }

    // Waiting ones would show up next to the alarm once notifications are allowed again.
    await Notifications.getAllScheduledNotificationsAsync()
      .then((scheduled) => cancelAlarmNotificationAsync(getNotificationIdsForAlarms(scheduled, [alarm.id])))
      .catch(() => null);

    return {
      evictedIds: rings?.evictedIds ?? [],
      isNothingSet: !rings,
      notificationIds: ringRegistrations.map((registration) => registration.identifier),
      notificationRegistrations: ringRegistrations,
      omittedKinds: (rings?.hasFewerRepeats ? ['ring'] : []) as AlarmNotificationKind[],
      scheduledFor: scheduledFor.toISOString(),
      strategyKey: getAlarmNotificationStrategyKey(alarm, preferences, scheduledFor),
    };
  }

  await ensureAndroidNotificationChannelsAsync().catch(() => null);
  const allScheduled = await Notifications.getAllScheduledNotificationsAsync();
  const alarmScheduled = allScheduled.filter((notification) => getNotificationAlarmId(notification) === alarm.id);
  const otherScheduledCount = allScheduled.length - alarmScheduled.length;
  const desired = rings
    ? buildPlanBesideRings(alarm, preferences, scheduledFor, rings.runsWithoutRing)
    : buildAlarmNotificationPlan(alarm, preferences, scheduledFor);
  const primary = desired.filter((item) => !item.optional);
  const optional = orderOptionalNotifications(
    desired.filter((item) => item.optional),
    alarmScheduled
  );
  const weeklyReviewReserve =
    preferences.weeklyReviewRemindersEnabled &&
    !allScheduled.some((notification) => notification.identifier === WEEKLY_REVIEW_NOTIFICATION_ID)
      ? 1
      : 0;
  let available = Platform.OS === 'ios'
    ? IOS_PENDING_NOTIFICATION_LIMIT - otherScheduledCount - weeklyReviewReserve
    : Infinity;

  // A checkpoint's own reminder matters more than a last call or evening prep for another one.
  const evictedIds =
    primary.length > available
      ? getOptionalNotificationsToEvict(allScheduled, alarm.id, primary.length - available)
      : [];
  available += evictedIds.length;

  if (primary.length > available) {
    throw new Error('This device has no remaining notification capacity for another active checkpoint.');
  }

  if (evictedIds.length > 0) {
    await cancelAlarmNotificationAsync(evictedIds);
    await forgetReminders(evictedIds).catch(() => null);
  }

  const selected = [...primary, ...optional.slice(0, Math.max(0, available - primary.length))];
  const omittedKinds: AlarmNotificationKind[] = optional
    .slice(Math.max(0, available - primary.length))
    .map((item) => item.kind);
  const selectedIdentifiers = new Set(selected.map((item) => item.identifier));
  const existingByIdentifier = new Map(alarmScheduled.map((request) => [request.identifier, request]));
  const registrations: AlarmNotificationRegistration[] = [...ringRegistrations];

  if (rings?.hasFewerRepeats) {
    omittedKinds.push('ring');
  }

  const cancelReplaced = () =>
    cancelAlarmNotificationAsync(
      alarmScheduled
        .filter((request) => !selectedIdentifiers.has(request.identifier))
        .map((request) => request.identifier)
    );
  // iOS drops whatever goes over its limit, so near it the old reminders have to go first.
  const isNearLimit =
    Platform.OS === 'ios' &&
    allScheduled.length - evictedIds.length + selected.length > IOS_PENDING_NOTIFICATION_LIMIT;

  if (isNearLimit) {
    await cancelReplaced();
  }

  for (const item of selected) {
    const existing = existingByIdentifier.get(item.identifier);
    const existingSignature = existing?.content.data?.triggerSignature;

    if (existing && existingSignature !== item.triggerSignature) {
      await Notifications.cancelScheduledNotificationAsync(existing.identifier);
    }

    if (!existing || existingSignature !== item.triggerSignature) {
      try {
        await scheduleLocalNotificationAsync(
          item.request,
          item.optional
            ? `The optional ${item.kind} reminder could not be scheduled.`
            : 'This checkpoint reminder could not be scheduled. Choose a future time and try again.'
        );
      } catch (error) {
        if (!item.optional) {
          throw error;
        }
        omittedKinds.push(item.kind);
        continue;
      }
    }

    registrations.push({
      identifier: item.identifier,
      kind: item.kind,
      triggerSignature: item.triggerSignature,
      weekday: item.weekday,
    });
  }

  if (!isNearLimit) {
    await cancelReplaced();
  }

  if (!rings) {
    await removeRings([alarm.id]);
  }

  return {
    evictedIds: [...evictedIds, ...(rings?.evictedIds ?? [])],
    isNothingSet: false,
    notificationIds: registrations.map((registration) => registration.identifier),
    notificationRegistrations: registrations,
    omittedKinds: [...new Set(omittedKinds)],
    scheduledFor: scheduledFor.toISOString(),
    strategyKey: getAlarmNotificationStrategyKey(alarm, preferences, scheduledFor),
  };
}

export async function scheduleAlarmNotificationAsync(
  alarm: Alarm,
  options?: ScheduleOptions
) {
  return reconcileAlarmNotificationPlanAsync(alarm, options);
}

export async function cancelAlarmNotificationAsync(notificationIds?: string | string[]) {
  if (!notificationIds) {
    return;
  }

  const ids = splitReminderIds(Array.isArray(notificationIds) ? notificationIds : [notificationIds]);
  cancelRings(ids.systemAlarmIds);
  await Promise.all(ids.notificationIds.map((notificationId) => Notifications.cancelScheduledNotificationAsync(notificationId)));
}

export async function cancelAlarmNotificationPlansAsync(
  alarmIds: Iterable<string>,
  knownNotificationIds: Iterable<string> = [],
  preservedNotificationIds: Iterable<string> = []
) {
  const alarmIdList = [...new Set(alarmIds)];

  if (alarmIdList.length === 0) {
    return;
  }

  // First, because these make a sound until someone stops them.
  await removeRings(alarmIdList);

  const preservedNotificationIdSet = new Set(preservedNotificationIds);
  const [scheduledNotifications, presentedNotifications] = await Promise.all([
    Notifications.getAllScheduledNotificationsAsync(),
    Notifications.getPresentedNotificationsAsync(),
  ]);
  const scheduledIds = getNotificationIdsForAlarms(
    scheduledNotifications,
    alarmIdList,
    preservedNotificationIdSet
  );
  const knownIds = splitReminderIds(knownNotificationIds).notificationIds.filter(
    (notificationId) => !preservedNotificationIdSet.has(notificationId)
  );
  const presentedIds = getNotificationIdsForAlarms(
    presentedNotifications.map((notification) => notification.request),
    alarmIdList
  );

  await Promise.all([
    ...[...new Set([...scheduledIds, ...knownIds])].map((notificationId) =>
      Notifications.cancelScheduledNotificationAsync(notificationId)
    ),
    ...[...new Set(presentedIds)].map((notificationId) =>
      Notifications.dismissNotificationAsync(notificationId)
    ),
  ]);
}

export async function cancelAlarmNotificationsForAlarmAsync(
  alarmId: string,
  knownNotificationIds: Iterable<string> = []
) {
  await cancelAlarmNotificationPlansAsync([alarmId], knownNotificationIds);
}

/**
 * Schedules a one-off reminder inside the current reach window. The deadline
 * does not move, so snoozing never turns a missed run into a completed one.
 */
export async function scheduleCheckpointSnoozeAsync(alarm: Alarm, delaySeconds: number, deadline: number) {
  const remindAt = new Date(Date.now() + delaySeconds * 1000);
  const secondsLeftAtReminder = Math.max(0, Math.round((deadline - remindAt.getTime()) / 1000));
  const copy = getCheckpointNotificationCopy(alarm, secondsLeftAtReminder);

  const categoryIdentifier = getCheckpointNotificationCategoryForKind(alarm, 'snooze');
  const [preferences] = await Promise.all([
    readNotificationPreferences(),
    ensureAndroidNotificationChannelsAsync().catch(() => null),
  ]);
  const { channelId, sound } = getNotificationSound(alarm, preferences, 'snooze');
  await cancelCheckpointSnoozeAsync(alarm.id);
  await scheduleLocalNotificationAsync(
    {
      identifier: getCheckpointNotificationId(alarm.id, alarm.scheduleRevision, 'snooze', remindAt.toISOString()),
      content: {
        title: copy.title,
        body: copy.body,
        sound,
        interruptionLevel: getCheckpointInterruptionLevel('snooze'),
        ...(categoryIdentifier ? { categoryIdentifier } : {}),
        data: {
          alarmId: alarm.id,
          kind: 'snooze',
          repeatSchedule: alarm.repeatSchedule,
          scheduleRevision: alarm.scheduleRevision,
          timezone: alarm.timezone,
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: remindAt,
        channelId,
      },
    },
    'The reminder could not be scheduled. Check in now instead.'
  );

  return remindAt.toISOString();
}

export async function cancelCheckpointSnoozeAsync(alarmId: string) {
  const scheduledNotifications = await Notifications.getAllScheduledNotificationsAsync();

  await Promise.all(
    scheduledNotifications
      .filter(
        (notification) =>
          getNotificationAlarmId(notification) === alarmId && notification.content.data?.kind === 'snooze'
      )
      .map((notification) => Notifications.cancelScheduledNotificationAsync(notification.identifier))
  );
}

/**
 * Takes reminders of finished runs off the Lock Screen. Pass checkpoints as they are saved after the
 * check-in or miss. Never fails, because a leftover reminder is no reason to lose a check-in.
 */
export async function dismissFinishedRemindersAsync(alarms: readonly Alarm[]) {
  if (alarms.length === 0) {
    return;
  }

  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    const finishedIds = getFinishedNotificationIds(
      shown,
      alarms.map((alarm) => {
        const nextRun = alarm.isActive && alarm.scheduledFor ? new Date(alarm.scheduledFor) : null;
        return {
          id: alarm.id,
          nextRunAtMs: nextRun?.getTime() ?? null,
          nextPrepAtMs: nextRun && getEveningReadinessDate(nextRun).getTime(),
        };
      })
    );
    await Promise.all(finishedIds.map((identifier) => Notifications.dismissNotificationAsync(identifier)));
  } catch {
    // They stay until the app opens again.
  }
}

export async function cancelOrphanedAlarmNotificationsAsync(activeAlarmIds: Iterable<string>) {
  const activeAlarmIdList = [...new Set(activeAlarmIds)];
  await removeOrphanedRings(activeAlarmIdList);
  const [scheduledNotifications, presentedNotifications] = await Promise.all([
    Notifications.getAllScheduledNotificationsAsync(),
    Notifications.getPresentedNotificationsAsync(),
  ]);
  const scheduledIds = getOrphanedNotificationIds(scheduledNotifications, activeAlarmIdList);
  const presentedIds = getOrphanedNotificationIds(
    presentedNotifications.map((notification) => notification.request),
    activeAlarmIdList
  );

  await Promise.all([
    ...[...new Set(scheduledIds)].map((notificationId) =>
      Notifications.cancelScheduledNotificationAsync(notificationId)
    ),
    ...[...new Set(presentedIds)].map((notificationId) =>
      Notifications.dismissNotificationAsync(notificationId)
    ),
  ]);
}

export async function cancelAllCheckpointNotificationsAsync() {
  await removeStillUpRings().catch(() => null);
  await cancelStillUpNotificationsAsync().catch(() => null);
  await cancelOrphanedAlarmNotificationsAsync([]);
  await setBedtimeNoticeAsync(null, []).catch(() => null);
}

/**
 * Makes this the only evening notice, or removes it. One that was already shown stays as long as
 * its problem is in `knownProblemKeys`.
 */
export async function setBedtimeNoticeAsync(notice: BedtimeNotice | null, knownProblemKeys: readonly string[]) {
  const [scheduled, presented] = await Promise.all([
    Notifications.getAllScheduledNotificationsAsync(),
    Notifications.getPresentedNotificationsAsync(),
  ]);
  const isNotice = ({ identifier }: { identifier: string }) => identifier === BEDTIME_CHECK_NOTIFICATION_ID;
  const shown = presented.find(({ request }) => isNotice(request))?.request;
  const waiting = scheduled.find(isNotice);

  if (shown && !knownProblemKeys.includes(String(shown.content.data?.problemKey))) {
    await Notifications.dismissNotificationAsync(BEDTIME_CHECK_NOTIFICATION_ID).catch(() => null);
  }

  if (!notice) {
    if (waiting) {
      await Notifications.cancelScheduledNotificationAsync(BEDTIME_CHECK_NOTIFICATION_ID);
    }
    return;
  }

  const { body, fix, title } = describeBedtimeNotice(notice, (atMs) => {
    const time = new Date(atMs);
    return formatAlarmTime(time.getHours(), time.getMinutes());
  });
  const { channelId, sound, soundId } = getNotificationSound(null, await readNotificationPreferences(), BEDTIME_CHECK_KIND);
  const problemKey = getBedtimeProblemKey(notice.problem);
  const signature = JSON.stringify({ title, body, soundId, problemKey, noticeAtMs: notice.noticeAtMs });

  if (waiting?.content.data?.triggerSignature === signature) {
    return;
  }

  if (Platform.OS === 'ios' && !waiting && scheduled.length >= IOS_PENDING_NOTIFICATION_LIMIT) {
    // A last call or evening prep can go for this. A checkpoint's own reminder can't.
    const evictedIds = getOptionalNotificationsToEvict(scheduled, null, scheduled.length - IOS_PENDING_NOTIFICATION_LIMIT + 1);

    if (evictedIds.length === 0) {
      return;
    }

    await cancelAlarmNotificationAsync(evictedIds);
    await forgetReminders(evictedIds).catch(() => null);
  }

  await ensureAndroidNotificationChannelsAsync().catch(() => null);
  await scheduleLocalNotificationAsync(
    {
      // The same id replaces the one that is waiting.
      identifier: BEDTIME_CHECK_NOTIFICATION_ID,
      content: {
        title,
        body,
        sound,
        // It can only be put right tonight, so it doesn't wait for the scheduled summary.
        interruptionLevel: 'timeSensitive',
        data: {
          kind: BEDTIME_CHECK_KIND,
          // Not `alarmId`: this is not one of that checkpoint's reminders, and a tap doesn't check in.
          checkpointId: notice.problem.alarmId,
          fix,
          problemKey,
          triggerSignature: signature,
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(notice.noticeAtMs),
        channelId,
      },
    },
    'The bedtime check could not be scheduled.'
  );
}

/** Without an `alarmId` in its data, because this must never open a check-in. */
export async function scheduleStillUpNotificationAsync(
  alarm: Alarm,
  { askAtMs, ringId, ringAtMs }: { askAtMs: number; ringId: string; ringAtMs: number }
) {
  const [preferences] = await Promise.all([
    readNotificationPreferences(),
    ensureAndroidNotificationChannelsAsync().catch(() => null),
  ]);
  const { channelId, sound } = getNotificationSound(alarm, preferences, 'still-up');
  await scheduleLocalNotificationAsync(
    {
      identifier: `${STILL_UP_NOTIFICATION_ID_PREFIX}${ringId}`,
      content: {
        ...getStillUpNotificationCopy(formatStillUpTime(ringAtMs)),
        sound,
        interruptionLevel: 'timeSensitive',
        categoryIdentifier: NOTIFICATION_CATEGORY_IDS.STILL_UP,
        data: { kind: 'still-up', stillUpRingId: ringId },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(askAtMs), channelId },
    },
    'The question could not be scheduled.'
  );
}

/** Removes "Are you still up?" where no alarm waits for the answer any more. */
export async function cancelStillUpNotificationsAsync() {
  const [scheduled, presented] = await Promise.all([
    Notifications.getAllScheduledNotificationsAsync(),
    Notifications.getPresentedNotificationsAsync(),
  ]);
  // Read last. The alarm is set before its notification, so one from a check-in just now is kept.
  const openRingIds = listStillUpRingIds();
  const isOver = (identifier: string) =>
    identifier.startsWith(STILL_UP_NOTIFICATION_ID_PREFIX) &&
    !openRingIds.includes(identifier.slice(STILL_UP_NOTIFICATION_ID_PREFIX.length));

  await Promise.all([
    ...scheduled
      .filter(({ identifier }) => isOver(identifier))
      .map(({ identifier }) => Notifications.cancelScheduledNotificationAsync(identifier)),
    ...presented
      .filter(({ request }) => isOver(request.identifier))
      .map(({ request }) => Notifications.dismissNotificationAsync(request.identifier)),
  ]);
}

export async function syncWeeklyReviewReminderAsync(
  preferences?: NotificationPreferences,
  options?: {
    requestPermissions?: boolean;
  }
) {
  const resolvedPreferences = preferences ?? (await readNotificationPreferences());
  const weeklyReminderRecord = await readScopedStorageValue(WEEKLY_REVIEW_NOTIFICATION_STORAGE_KEY);
  const existingNotificationId = getWeeklyReviewNotificationId(weeklyReminderRecord.value);

  if (existingNotificationId && existingNotificationId !== WEEKLY_REVIEW_NOTIFICATION_ID) {
    await Notifications.cancelScheduledNotificationAsync(existingNotificationId).catch(() => null);
  }

  if (!resolvedPreferences.weeklyReviewRemindersEnabled) {
    await Notifications.cancelScheduledNotificationAsync(WEEKLY_REVIEW_NOTIFICATION_ID).catch(() => null);
    await writeScopedStorageValue(WEEKLY_REVIEW_NOTIFICATION_STORAGE_KEY, '');
    return null;
  }

  const requestPermissions = options?.requestPermissions ?? true;
  const hasPermission = requestPermissions
    ? await ensureNotificationPermissionsAsync()
    : ['granted', 'provisional'].includes(await getNotificationPermissionState());

  if (!hasPermission) {
    await writeScopedStorageValue(WEEKLY_REVIEW_NOTIFICATION_STORAGE_KEY, '');
    return null;
  }

  const weeklyReviewSound = getNotificationSound(null, resolvedPreferences, 'weekly-review');
  await ensureAndroidNotificationChannelsAsync().catch(() => null);
  const scheduledNotifications = await Notifications.getAllScheduledNotificationsAsync();
  const existingWeeklyReview = scheduledNotifications.find(
    (notification) => notification.identifier === WEEKLY_REVIEW_NOTIFICATION_ID
  );
  if (
    existingWeeklyReview &&
    existingWeeklyReview.content.categoryIdentifier === NOTIFICATION_CATEGORY_IDS.WEEKLY_REVIEW &&
    existingWeeklyReview.content.data?.soundId === weeklyReviewSound.soundId
  ) {
    await writeScopedStorageValue(WEEKLY_REVIEW_NOTIFICATION_STORAGE_KEY, WEEKLY_REVIEW_NOTIFICATION_ID);
    return {
      notificationId: WEEKLY_REVIEW_NOTIFICATION_ID,
      scheduledFor: 'weekly:sunday:18:00',
    };
  }
  if (existingWeeklyReview) {
    await Notifications.cancelScheduledNotificationAsync(WEEKLY_REVIEW_NOTIFICATION_ID).catch(() => null);
  }

  const weeklyReviewContent = getWeeklyReviewNotificationCopy();
  const weeklyReviewNotificationId = await scheduleLocalNotificationAsync(
    {
      identifier: WEEKLY_REVIEW_NOTIFICATION_ID,
      content: {
        title: weeklyReviewContent.title,
        body: weeklyReviewContent.body,
        sound: weeklyReviewSound.sound,
        categoryIdentifier: NOTIFICATION_CATEGORY_IDS.WEEKLY_REVIEW,
        data: {
          kind: 'weekly-review',
          soundId: weeklyReviewSound.soundId,
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        weekday: 1,
        hour: 18,
        minute: 0,
        channelId: weeklyReviewSound.channelId,
      },
    },
    'The weekly review reminder could not be scheduled.'
  );

  await writeScopedStorageValue(WEEKLY_REVIEW_NOTIFICATION_STORAGE_KEY, weeklyReviewNotificationId);

  return {
    notificationId: weeklyReviewNotificationId,
    scheduledFor: 'weekly:sunday:18:00',
  };
}

export async function syncNotificationStrategyAsync(
  preferences?: NotificationPreferences,
  options?: { requestPermissions?: boolean }
) {
  if (preferences) {
    await saveNotificationPreferences(preferences);
  }

  const resolvedPreferences = preferences ?? (await readNotificationPreferences());
  await syncWeeklyReviewReminderAsync(resolvedPreferences, options);

  const { hydrateAlarmRuntimeForCurrentUser, waitForAlarmHydration } = await import('@/lib/alarms');
  // One that is already running may have started from the old preferences.
  await waitForAlarmHydration();
  await hydrateAlarmRuntimeForCurrentUser();

  return resolvedPreferences;
}
