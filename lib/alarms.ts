import {
  Alarm,
  AlarmDefinition,
  AlarmEventRecord,
  AlarmNotificationKind,
  AlarmOutcome,
  AlarmRuntimeMetadata,
  AlarmSocialSettings,
  AlarmStore,
  CheckpointPreset,
  FailureHistoryEntry,
  MAX_CHECKPOINT_PRESETS,
  RepeatSchedule,
  RepeatWeekday,
  ShownProofMethod,
  SuccessHistoryEntry,
} from '@/types/alarm';
import { endRingsForRun, getAttentionOnThisPhone, removeRings } from '@/lib/alarm-engine';
import { wasClearedEarly } from '@/lib/alarm-history';
import { mergeAlarmDefinitions } from '@/lib/alarm-merge';
import {
  advanceRecurringOccurrence,
  createAlarmOccurrenceKey,
  createNextOccurrenceDate,
  enumerateElapsedOccurrences,
  formatRepeatDays,
  getDeviceTimezone,
  getRepeatRule,
  isValidTimezone,
  normalizeRepeat,
  RepeatRule,
  rezoneOneTimeOccurrence,
} from '@/lib/alarm-schedule';
import { normalizeAttention } from '@/lib/attention-plan';
import {
  normalizeChecklistItems,
  normalizeCompletionMethod,
  normalizeProof,
  normalizeShownProof,
} from '@/lib/checkpoint-completion';
import { normalizeUseCaseType } from '@/lib/checkpoint-templates';
import { normalizeNotificationSoundId } from '@/lib/notification-sounds';
import {
  getCheckpointStreaks,
  getStreaksByCheckpoint,
  isFoldedIntoStreak,
  mergeStreakCarries,
  normalizeStreakCarry,
  sortFailureHistory,
  sortSuccessHistory,
  trimStreakHistory,
  withStreakTotals,
} from '@/lib/checkpoint-streak';
import { rezoneRecurringRun } from '@/lib/day-off-plan';
import { applyGracePassEarning, normalizeGracePassCount, spendGracePass } from '@/lib/grace-pass';
import {
  applyUsedGracePasses,
  getUnsyncedGracePassEvents,
  mergeGracePassBanks,
} from '@/lib/grace-pass-sync';
import { canChangeLateLog, getUnsyncedLateLogs, mergeLateLog, setLateLog } from '@/lib/late-log-plan';
import { endCheckpointActivity, syncCheckpointLiveActivity } from '@/lib/live-activity';
import {
  createChangeLog,
  createTurnQueue,
  getChangedAlarmIds,
  ignoreOutdatedRows,
  settleUpload,
} from '@/lib/local-changes-plan';
import { readDoneTaps } from '@/lib/lock-screen-done';
import { planLockScreenClears } from '@/lib/lock-screen-done-plan';
import { getWeeklyCompletionStats } from '@/lib/progress';
import { settleRingRecord } from '@/lib/ring-record';
import { normalizeStillUpMinutes } from '@/lib/still-up-plan';
import { syncWidgetSnapshot } from '@/lib/widget-snapshot';
import { hasSocialBackendConfig } from '@/lib/social/config';
import {
  clearMyRemoteAlarms,
  deleteMyRemoteAlarm,
  listMyRemoteAlarms,
  upsertMyRemoteAlarms,
} from '@/lib/social/alarms';
import { isConnectionError, waitAtMost } from '@/lib/social/connection-plan';
import { listMyGracePassEvents, uploadGracePassEvents } from '@/lib/social/grace-passes';
import { uploadLateLogs } from '@/lib/social/late-logs';
import { getMyAccountProgressState } from '@/lib/social/progress';
import {
  enqueueAlarmEvent,
  enqueueAlarmEvents,
  flushAlarmEventQueue,
  migrateGuestAlarmEventQueueToScope,
} from '@/lib/social/queue';
import {
  GUEST_STORAGE_SCOPE,
  getActiveStorageScope,
  readScopedStorageValue,
  readScopedStorageValueForScope,
  removeScopedStorageValueForScope,
  writeScopedStorageValueForScope,
} from '@/lib/storage';

const STORAGE_KEY = 'social-pressure-alarm/store';
const RUNTIME_STORAGE_KEY = 'social-pressure-alarm/runtime';
const GUEST_MIGRATION_STATE_KEY = 'social-pressure-alarm/guest-migration-state';
export const ALARM_RUNTIME_CACHE_MAX_AGE_MS = 45_000;
/** How long a saved change waits for its upload before carrying on without it. */
const UPLOAD_WAIT_MS = 1_500;
/** Checkpoints that change while their reminders are being set get them set again, this often at most. */
const MAX_REMINDER_ROUNDS = 3;
/** A save this soon after a load set the reminders may have had its own replaced. */
const REMINDER_RECHECK_MS = 10_000;
/** Setting alarms never waits longer than this for the ring record. */
const RING_RECORD_WAIT_MS = 1_500;
const REMINDER_KINDS: readonly unknown[] = ['primary', 'urgency', 'readiness', 'ring'] satisfies AlarmNotificationKind[];

type HydrateAlarmRuntimeOptions = {
  force?: boolean;
  maxAgeMs?: number;
};

let hydratedAlarmStoreCache: {
  scope: string;
  store: AlarmStore;
  updatedAt: number;
} | null = null;
let hydrateAlarmRuntimeRequest: {
  promise: Promise<AlarmStore>;
  scope: string;
} | null = null;

/** Every read and write of the saved checkpoints takes its turn here. See `changeLocalState`. */
const runInTurn = createTurnQueue();
const alarmChanges = createChangeLog();
let storeResets = 0;
let lastReminderSyncAt = 0;

type CachedHydratedAlarmStoreOptions = {
  maxAgeMs?: number;
};

export function getCachedHydratedAlarmStoreForScope(
  scope: string,
  options: CachedHydratedAlarmStoreOptions = {}
) {
  if (!hydratedAlarmStoreCache || hydratedAlarmStoreCache.scope !== scope) {
    return null;
  }

  if (typeof options.maxAgeMs === 'number') {
    const cacheAgeMs = Date.now() - hydratedAlarmStoreCache.updatedAt;

    if (cacheAgeMs >= options.maxAgeMs) {
      return null;
    }
  }

  return hydratedAlarmStoreCache.store;
}

type LegacyAlarmInput = Partial<Alarm> & {
  title?: unknown;
  qrValue?: unknown;
  contactName?: unknown;
  message?: unknown;
  notificationId?: unknown;
};

type AlarmRuntimeStore = {
  alarms: Record<string, AlarmRuntimeMetadata>;
  pendingUpserts: string[];
  pendingDeletes: string[];
  /** Checkpoints known to have reached the account. One missing from it later was deleted on another phone. */
  uploadedAlarmIds: string[];
};

type GuestMigrationState = {
  guestFingerprint: string;
  migratedAt: string;
};

function createDefaultStore(): AlarmStore {
  return {
    alarms: [],
    lifetimeAlarmCreations: 0,
    currentStreak: 0,
    longestStreak: 0,
    failureHistory: [],
    successHistory: [],
    checkpointPresets: [],
    gracePasses: 0,
  };
}

function createDefaultRuntimeStore(): AlarmRuntimeStore {
  return {
    alarms: {},
    pendingUpserts: [],
    pendingDeletes: [],
    uploadedAlarmIds: [],
  };
}


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeGuestMigrationState(value: unknown): GuestMigrationState | null {
  if (!isRecord(value)) {
    return null;
  }

  const guestFingerprint = getTrimmedString(value.guestFingerprint);
  const migratedAt = getOptionalIsoString(value.migratedAt);

  if (!guestFingerprint || !migratedAt) {
    return null;
  }

  return {
    guestFingerprint,
    migratedAt,
  };
}

function getTrimmedString(value: unknown) {
  return typeof value === 'string' ? value.trim() : undefined;
}

function getBoundedNumber(value: unknown, minimum: number, maximum: number, fallback: number) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return fallback;
  }

  return Math.min(maximum, Math.max(minimum, Math.trunc(value)));
}

function getOptionalIsoString(value: unknown) {
  if (typeof value !== 'string') {
    return undefined;
  }

  return Number.isNaN(new Date(value).getTime()) ? undefined : value;
}

function getRequiredIsoString(value: unknown, fallback: string) {
  return getOptionalIsoString(value) ?? fallback;
}

function normalizeSocialSettings(value: unknown): AlarmSocialSettings | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const circleId = getTrimmedString(value.circleId);
  const shareSuccesses = typeof value.shareSuccesses === 'boolean' ? value.shareSuccesses : false;
  const shareMisses = typeof value.shareMisses === 'boolean' ? value.shareMisses : false;

  if (!circleId && !shareSuccesses && !shareMisses) {
    return undefined;
  }

  return {
    circleId,
    shareSuccesses,
    shareMisses,
  };
}

function normalizeAlarm(rawAlarm: unknown): Alarm | null {
  if (!isRecord(rawAlarm)) {
    return null;
  }

  const legacyAlarm = rawAlarm as LegacyAlarmInput;
  const id = getTrimmedString(legacyAlarm.id);

  if (!id) {
    return null;
  }

  const expectedQrPayload =
    getTrimmedString(legacyAlarm.expectedQrPayload) ??
    getTrimmedString(legacyAlarm.qrValue) ??
    getTrimmedString(legacyAlarm.message) ??
    '';
  const completionMethod = normalizeCompletionMethod(legacyAlarm.completionMethod, expectedQrPayload);

  const lastOutcome: AlarmOutcome | undefined =
    legacyAlarm.lastOutcome === 'confirmed' || legacyAlarm.lastOutcome === 'missed'
      ? legacyAlarm.lastOutcome
      : undefined;

  return {
    id,
    clientId: getTrimmedString(legacyAlarm.clientId) ?? id,
    hour: getBoundedNumber(legacyAlarm.hour, 0, 23, 7),
    minute: getBoundedNumber(legacyAlarm.minute, 0, 59, 0),
    label:
      getTrimmedString(legacyAlarm.label) ??
      getTrimmedString(legacyAlarm.title) ??
      getTrimmedString(legacyAlarm.contactName) ??
      'Checkpoint',
    useCaseType: normalizeUseCaseType(legacyAlarm.useCaseType),
    placeObject: getTrimmedString(legacyAlarm.placeObject),
    notes: getTrimmedString(legacyAlarm.notes),
    completionMethod,
    expectedQrPayload: completionMethod === 'scan' ? expectedQrPayload : '',
    proofCodeType:
      completionMethod === 'scan' && (legacyAlarm.proofCodeType === 'qr' || legacyAlarm.proofCodeType === 'barcode')
        ? legacyAlarm.proofCodeType
        : undefined,
    checklistItems: normalizeChecklistItems(legacyAlarm.checklistItems),
    soundId: normalizeNotificationSoundId(legacyAlarm.soundId),
    attention: normalizeAttention(legacyAlarm.attention),
    stillUpMinutes: normalizeStillUpMinutes(legacyAlarm.stillUpMinutes),
    ...normalizeProof(legacyAlarm.proofMethod, legacyAlarm.proofTagId),
    ...normalizeRepeat(legacyAlarm.repeatSchedule, legacyAlarm.repeatDays),
    timezone:
      getTrimmedString(legacyAlarm.timezone) && isValidTimezone(getTrimmedString(legacyAlarm.timezone) as string)
        ? (getTrimmedString(legacyAlarm.timezone) as string)
        : getDeviceTimezone(),
    scheduleRevision: getBoundedNumber(legacyAlarm.scheduleRevision, 1, Number.MAX_SAFE_INTEGER, 1),
    gracePeriodSeconds: getBoundedNumber(legacyAlarm.gracePeriodSeconds, 15, 3600, 120),
    isActive: typeof legacyAlarm.isActive === 'boolean' ? legacyAlarm.isActive : true,
    createdAt: getRequiredIsoString(legacyAlarm.createdAt, new Date().toISOString()),
    updatedAt: getOptionalIsoString(legacyAlarm.updatedAt) ?? getOptionalIsoString(legacyAlarm.createdAt),
    scheduledFor: getOptionalIsoString(legacyAlarm.scheduledFor),
    notificationIds: Array.isArray(legacyAlarm.notificationIds)
      ? legacyAlarm.notificationIds
          .map((value) => getTrimmedString(value))
          .filter((value): value is string => Boolean(value))
      : getTrimmedString(legacyAlarm.notificationId)
        ? [getTrimmedString(legacyAlarm.notificationId) as string]
        : undefined,
    socialSettings: normalizeSocialSettings(legacyAlarm.socialSettings),
    lastOutcome,
  };
}

function normalizeRuntimeMetadata(rawValue: unknown): AlarmRuntimeMetadata | null {
  if (!isRecord(rawValue)) {
    return null;
  }

  const isPracticeRun = rawValue.isPracticeRun === true;
  const scheduledFor = getOptionalIsoString(rawValue.scheduledFor);
  const notificationStrategyKey = getTrimmedString(rawValue.notificationStrategyKey);
  const notificationIds = Array.isArray(rawValue.notificationIds)
    ? rawValue.notificationIds
        .map((value) => getTrimmedString(value))
        .filter((value): value is string => Boolean(value))
    : [];
  const notificationRegistrations = Array.isArray(rawValue.notificationRegistrations)
    ? rawValue.notificationRegistrations.flatMap((value) => {
        if (!isRecord(value)) {
          return [];
        }

        const identifier = getTrimmedString(value.identifier);
        const kind = value.kind;
        const triggerSignature = getTrimmedString(value.triggerSignature);

        if (!identifier || !triggerSignature || !REMINDER_KINDS.includes(kind)) {
          return [];
        }

        return [{
          identifier,
          kind: kind as AlarmNotificationKind,
          triggerSignature,
          fallbackDates: kind === 'ring' && Array.isArray(value.fallbackDates)
            ? value.fallbackDates.flatMap((date) => getOptionalIsoString(date) ?? [])
            : undefined,
          weekday: typeof value.weekday === 'number' ? getBoundedNumber(value.weekday, 1, 7, 1) : undefined,
        }];
      })
    : [];

  if (notificationIds.length === 0 && notificationRegistrations.length === 0 && !scheduledFor && !isPracticeRun) {
    return null;
  }

  return {
    isPracticeRun,
    notificationIds,
    notificationRegistrations,
    scheduledFor,
    notificationStrategyKey,
  };
}

function normalizeRuntimeStore(rawValue: unknown): AlarmRuntimeStore {
  if (!isRecord(rawValue)) {
    return createDefaultRuntimeStore();
  }

  const alarms = isRecord(rawValue.alarms)
    ? Object.entries(rawValue.alarms).reduce<Record<string, AlarmRuntimeMetadata>>((result, [alarmId, value]) => {
        const normalizedMetadata = normalizeRuntimeMetadata(value);

        if (normalizedMetadata) {
          result[alarmId] = normalizedMetadata;
        }

        return result;
      }, {})
    : {};

  return {
    alarms,
    pendingUpserts: normalizeAlarmIds(rawValue.pendingUpserts),
    pendingDeletes: normalizeAlarmIds(rawValue.pendingDeletes),
    uploadedAlarmIds: normalizeAlarmIds(rawValue.uploadedAlarmIds),
  };
}

function normalizeAlarmIds(rawValue: unknown) {
  return Array.isArray(rawValue)
    ? rawValue.map((value) => getTrimmedString(value)).filter((value): value is string => Boolean(value))
    : [];
}

function normalizeFailureEntry(rawEntry: unknown): FailureHistoryEntry | null {
  if (!isRecord(rawEntry)) {
    return null;
  }

  const alarmId = getTrimmedString(rawEntry.alarmId);
  const failedAt = getOptionalIsoString(rawEntry.failedAt);

  if (!alarmId || !failedAt) {
    return null;
  }

  return {
    alarmId,
    label: getTrimmedString(rawEntry.label) ?? 'Checkpoint',
    scheduledFor: getOptionalIsoString(rawEntry.scheduledFor),
    failedAt,
    gracedAt: getOptionalIsoString(rawEntry.gracedAt),
    retryScheduledFor: getOptionalIsoString(rawEntry.retryScheduledFor),
    doneLateAt: getOptionalIsoString(rawEntry.doneLateAt),
    lateLoggedAt: getOptionalIsoString(rawEntry.lateLoggedAt),
    emergencyStoppedAt: getOptionalIsoString(rawEntry.emergencyStoppedAt),
  };
}

function normalizeSuccessEntry(rawEntry: unknown): SuccessHistoryEntry | null {
  if (!isRecord(rawEntry)) {
    return null;
  }

  const alarmId = getTrimmedString(rawEntry.alarmId);
  const confirmedAt = getOptionalIsoString(rawEntry.confirmedAt);

  if (!alarmId || !confirmedAt) {
    return null;
  }

  return {
    alarmId,
    label: getTrimmedString(rawEntry.label) ?? 'Checkpoint',
    scheduledFor: getOptionalIsoString(rawEntry.scheduledFor),
    confirmedAt,
    timeToScanSeconds: getBoundedNumber(rawEntry.timeToScanSeconds, 0, 86400, 0),
    gracePeriodSeconds: getBoundedNumber(rawEntry.gracePeriodSeconds, 15, 3600, 120),
    completionMethod:
      rawEntry.completionMethod === 'confirm' || rawEntry.completionMethod === 'scan'
        ? rawEntry.completionMethod
        : undefined,
    proofMethod: normalizeShownProof(rawEntry.proofMethod),
  };
}

function normalizeCheckpointPreset(rawPreset: unknown): CheckpointPreset | null {
  if (!isRecord(rawPreset)) {
    return null;
  }

  const id = getTrimmedString(rawPreset.id);
  const label = getTrimmedString(rawPreset.label);
  const expectedQrPayload = getTrimmedString(rawPreset.expectedQrPayload);
  const createdAt = getOptionalIsoString(rawPreset.createdAt);
  const lastUsedAt = getOptionalIsoString(rawPreset.lastUsedAt);

  if (!id || !label || !expectedQrPayload || !createdAt || !lastUsedAt) {
    return null;
  }

  return {
    id,
    label,
    expectedQrPayload,
    createdAt,
    lastUsedAt,
  };
}

function sortCheckpointPresets(entries: CheckpointPreset[]) {
  return [...entries]
    .sort((left, right) => new Date(right.lastUsedAt).getTime() - new Date(left.lastUsedAt).getTime())
    .slice(0, MAX_CHECKPOINT_PRESETS);
}

function normalizeTimestampKey(timestamp?: string) {
  if (!timestamp) {
    return undefined;
  }

  const timestampMs = new Date(timestamp).getTime();

  return Number.isNaN(timestampMs) ? timestamp.trim() : new Date(timestampMs).toISOString();
}

function getAlarmOccurrenceKey(scheduledFor?: string) {
  return normalizeTimestampKey(scheduledFor) ?? 'unscheduled';
}

export function createAlarmOutcomeIdempotencyKey(
  alarmId: string,
  scheduledFor: string | undefined,
  outcome: AlarmOutcome
) {
  void outcome;
  return createAlarmOccurrenceKey(alarmId, scheduledFor);
}

function hasFailureHistoryForOccurrence(
  failureHistory: FailureHistoryEntry[],
  alarmId: string,
  scheduledFor?: string
) {
  const occurrenceKey = getAlarmOccurrenceKey(scheduledFor);

  return failureHistory.some(
    (entry) => entry.alarmId === alarmId && getAlarmOccurrenceKey(entry.scheduledFor) === occurrenceKey
  );
}

function hasSuccessHistoryForOccurrence(
  successHistory: SuccessHistoryEntry[],
  alarmId: string,
  scheduledFor?: string
) {
  const occurrenceKey = getAlarmOccurrenceKey(scheduledFor);

  return successHistory.some(
    (entry) => entry.alarmId === alarmId && getAlarmOccurrenceKey(entry.scheduledFor) === occurrenceKey
  );
}

type ResolveAlarmOutcomeInStoreOptions = {
  resolvedAt?: string;
  capturedAt?: string;
  scheduledFor?: string;
  nextScheduledFor?: string;
  isActive?: boolean;
  /** Set when the person ended the alarm without checking in. */
  emergencyStoppedAt?: string;
  /** What the person did to check in, when it was more than a button. */
  shownProof?: ShownProofMethod;
};

export type ResolveAlarmOutcomeInStoreResult = {
  store: AlarmStore;
  alarm: Alarm;
  eventRecord: AlarmEventRecord | null;
  didRecordOutcome: boolean;
};

export function resolveAlarmOutcomeInStore(
  store: AlarmStore,
  alarmId: string,
  outcome: AlarmOutcome,
  options: ResolveAlarmOutcomeInStoreOptions = {}
): ResolveAlarmOutcomeInStoreResult | null {
  const alarm = store.alarms.find((candidate) => candidate.id === alarmId) ?? null;

  if (!alarm) {
    return null;
  }

  const resolvedAt = options.resolvedAt ?? new Date().toISOString();
  const resolvedTimestamp = new Date(resolvedAt).getTime();
  const scheduledFor = options.scheduledFor ?? alarm.scheduledFor;
  const scheduledTimestamp = scheduledFor ? new Date(scheduledFor).getTime() : resolvedTimestamp;
  const nextScheduledFor = options.nextScheduledFor ?? (
    alarm.repeatSchedule === 'once' || !scheduledFor
      ? alarm.scheduledFor
      : advanceRecurringOccurrence(
          scheduledFor,
          alarm.hour,
          alarm.minute,
          getRepeatRule(alarm),
          alarm.timezone
        ).toISOString()
  );
  const updatedAlarm: Alarm = {
    ...alarm,
    clientId: alarm.clientId ?? alarm.id,
    isActive: options.isActive ?? alarm.repeatSchedule !== 'once',
    notificationIds: alarm.repeatSchedule === 'once' ? undefined : alarm.notificationIds,
    notificationRegistrations:
      alarm.repeatSchedule === 'once' ? undefined : alarm.notificationRegistrations,
    notificationStrategyKey: alarm.repeatSchedule === 'once' ? undefined : alarm.notificationStrategyKey,
    scheduledFor: nextScheduledFor,
    lastOutcome: alarm.isPracticeRun ? undefined : outcome,
    updatedAt: resolvedAt,
  };
  const isAlreadyRecorded =
    isFoldedIntoStreak(store.streakCarry, alarm.id, scheduledFor, resolvedAt) ||
    (outcome === 'missed'
      ? hasFailureHistoryForOccurrence(store.failureHistory, alarm.id, scheduledFor)
      : hasSuccessHistoryForOccurrence(store.successHistory, alarm.id, scheduledFor));
  // Rehearsals advance the schedule without producing history, streaks or shared events.
  const didRecordOutcome = !alarm.isPracticeRun && !isAlreadyRecorded;
  const failureEntry: FailureHistoryEntry | null =
    didRecordOutcome && outcome === 'missed'
      ? {
          alarmId: alarm.id,
          label: alarm.label,
          scheduledFor,
          failedAt: resolvedAt,
          ...(options.emergencyStoppedAt ? { emergencyStoppedAt: options.emergencyStoppedAt } : {}),
        }
      : null;
  const successEntry: SuccessHistoryEntry | null =
    didRecordOutcome && outcome === 'confirmed'
      ? {
          alarmId: alarm.id,
          label: alarm.label,
          scheduledFor,
          confirmedAt: resolvedAt,
          timeToScanSeconds: Math.min(
            alarm.gracePeriodSeconds,
            Math.max(0, Math.round((resolvedTimestamp - scheduledTimestamp) / 1000))
          ),
          gracePeriodSeconds: alarm.gracePeriodSeconds,
          completionMethod: alarm.completionMethod,
          proofMethod: options.shownProof,
        }
      : null;
  const nextHistory = trimStreakHistory({
    failureHistory: failureEntry ? [failureEntry, ...store.failureHistory] : store.failureHistory,
    successHistory: successEntry ? [successEntry, ...store.successHistory] : store.successHistory,
    streakCarry: store.streakCarry,
  });
  const checkpointStreak = getCheckpointStreaks(nextHistory, alarm.id).current;
  const resolvedStore = withStreakTotals({
    ...store,
    alarms: sortAlarms(
      store.alarms.map((candidate) =>
        candidate.id === updatedAlarm.id ? stripAlarmRuntimeMetadata(updatedAlarm) : candidate
      )
    ),
    ...nextHistory,
  });
  // Every 7th consecutive clear banks a Grace Pass (max 1).
  const nextStore = successEntry
    ? applyGracePassEarning(resolvedStore, checkpointStreak, successEntry.confirmedAt)
    : resolvedStore;

  if (!didRecordOutcome) {
    return {
      store: nextStore,
      alarm: updatedAlarm,
      eventRecord: null,
      didRecordOutcome,
    };
  }

  const weeklyStats = getWeeklyCompletionStats(nextStore, resolvedTimestamp);
  const idempotencyKey = createAlarmOutcomeIdempotencyKey(alarm.id, scheduledFor, outcome);
  const eventRecord: AlarmEventRecord = {
    id: idempotencyKey,
    occurrenceKey: createAlarmOccurrenceKey(alarm.id, scheduledFor),
    clientId: createAlarmOutcomeIdempotencyKey(alarm.clientId ?? alarm.id, scheduledFor, outcome),
    idempotencyKey,
    alarmId: alarm.id,
    alarmLabel: alarm.label,
    scheduledFor,
    outcome,
    resolvedAt,
    capturedAt: options.capturedAt ?? resolvedAt,
    scheduleRevision: alarm.scheduleRevision,
    source: 'device',
    socialSettings: alarm.socialSettings,
    sharePayload: {
      currentStreak: checkpointStreak,
      longestStreak: nextStore.longestStreak,
      gracePeriodSeconds: alarm.gracePeriodSeconds,
      timeToScanSeconds:
        successEntry && !wasClearedEarly(successEntry) ? successEntry.timeToScanSeconds : undefined,
      completionMethod: alarm.completionMethod,
      proofMethod: successEntry?.proofMethod,
      checklistItemCount: alarm.checklistItems?.length ?? 0,
      weeklyCompletionRate: weeklyStats.completionRate,
      weeklySuccesses: weeklyStats.successes,
      weeklyFailures: weeklyStats.failures,
    },
  };

  return {
    store: nextStore,
    alarm: updatedAlarm,
    eventRecord,
    didRecordOutcome,
  };
}

export type ReconcileOverdueAlarmOutcomesInStoreResult = {
  store: AlarmStore;
  eventRecords: AlarmEventRecord[];
  dirtyAlarmIds: string[];
  resolvedCount: number;
};

export function reconcileOverdueAlarmOutcomesInStore(
  store: AlarmStore,
  now = Date.now()
): ReconcileOverdueAlarmOutcomesInStoreResult {
  const resolvedAt = new Date(now).toISOString();
  let nextStore = store;
  const eventRecords: AlarmEventRecord[] = [];
  const dirtyAlarmIds: string[] = [];
  let resolvedCount = 0;

  for (const alarm of store.alarms) {
    if (!alarm.isActive || !alarm.scheduledFor) {
      continue;
    }

    const deadlineTimestamp = getAlarmDeadlineTimestamp(alarm);

    if (!deadlineTimestamp || deadlineTimestamp >= now) {
      continue;
    }

    let cursor = alarm.scheduledFor;
    let hasMore = true;

    while (hasMore) {
      const elapsed = enumerateElapsedOccurrences({
        scheduledFor: cursor,
        hour: alarm.hour,
        minute: alarm.minute,
        repeat: getRepeatRule(alarm),
        timezone: alarm.timezone,
        gracePeriodSeconds: alarm.gracePeriodSeconds,
        now,
        limit: 100,
      });

      for (const occurrence of elapsed.occurrences) {
        const resolution = resolveAlarmOutcomeInStore(nextStore, alarm.id, 'missed', {
          resolvedAt,
          capturedAt: new Date(new Date(occurrence).getTime() + alarm.gracePeriodSeconds * 1000).toISOString(),
          scheduledFor: occurrence,
          nextScheduledFor:
            alarm.repeatSchedule === 'once'
              ? occurrence
              : advanceRecurringOccurrence(
                  occurrence,
                  alarm.hour,
                  alarm.minute,
                  getRepeatRule(alarm),
                  alarm.timezone
                ).toISOString(),
          isActive: alarm.repeatSchedule !== 'once',
        });

        if (!resolution) {
          continue;
        }

        nextStore = resolution.store;
        dirtyAlarmIds.push(alarm.id);
        // An expired rehearsal also needs its advanced schedule persisted.
        resolvedCount += resolution.didRecordOutcome || alarm.isPracticeRun ? 1 : 0;

        if (resolution.eventRecord) {
          eventRecords.push(resolution.eventRecord);
        }
      }

      cursor = elapsed.nextScheduledFor;
      hasMore = alarm.repeatSchedule !== 'once' && elapsed.hasMore;
    }
  }

  return {
    store: nextStore,
    eventRecords,
    dirtyAlarmIds: [...new Set(dirtyAlarmIds)],
    resolvedCount,
  };
}

function upsertCheckpointPreset(
  existingPresets: CheckpointPreset[],
  alarmLike: Pick<Alarm, 'label' | 'expectedQrPayload' | 'completionMethod'>
) {
  if (alarmLike.completionMethod !== 'scan' || !alarmLike.expectedQrPayload.trim()) {
    return existingPresets;
  }

  const now = new Date().toISOString();
  const matchingPreset =
    existingPresets.find(
      (preset) =>
        preset.label.toLowerCase() === alarmLike.label.toLowerCase() &&
        preset.expectedQrPayload === alarmLike.expectedQrPayload
    ) ?? null;

  if (matchingPreset) {
    return sortCheckpointPresets(
      existingPresets.map((preset) =>
        preset.id === matchingPreset.id
          ? {
              ...preset,
              label: alarmLike.label,
              expectedQrPayload: alarmLike.expectedQrPayload,
              lastUsedAt: now,
            }
          : preset
      )
    );
  }

  return sortCheckpointPresets([
    {
      id: `preset-${Date.now()}`,
      label: alarmLike.label,
      expectedQrPayload: alarmLike.expectedQrPayload,
      createdAt: now,
      lastUsedAt: now,
    },
    ...existingPresets,
  ]);
}

function stripAlarmRuntimeMetadata(alarm: Alarm): AlarmDefinition {
  const {
    isPracticeRun: _isPracticeRun,
    notificationIds: _notificationIds,
    notificationRegistrations: _notificationRegistrations,
    notificationStrategyKey: _notificationStrategyKey,
    ...alarmDefinition
  } = alarm;
  return alarmDefinition;
}

function mergeAlarmWithRuntimeMetadata(alarm: AlarmDefinition, runtimeMetadata?: AlarmRuntimeMetadata): Alarm {
  return {
    ...alarm,
    isPracticeRun: runtimeMetadata?.isPracticeRun,
    notificationIds: runtimeMetadata?.notificationIds,
    notificationRegistrations: runtimeMetadata?.notificationRegistrations,
  };
}

function getKnownAlarmNotificationIds(
  alarm?: Pick<AlarmRuntimeMetadata, 'notificationIds' | 'notificationRegistrations'>,
  runtimeMetadata?: AlarmRuntimeMetadata
) {
  return [...new Set([
    ...(alarm?.notificationIds ?? []),
    ...(alarm?.notificationRegistrations?.map((registration) => registration.identifier) ?? []),
    ...(runtimeMetadata?.notificationIds ?? []),
    ...(runtimeMetadata?.notificationRegistrations?.map((registration) => registration.identifier) ?? []),
  ])];
}

async function writeAlarmStoreForScope(scope: string, store: AlarmStore) {
  await writeScopedStorageValueForScope(
    STORAGE_KEY,
    scope,
    JSON.stringify({
      ...store,
      alarms: store.alarms.map(stripAlarmRuntimeMetadata),
    })
  );
}

async function writeRuntimeStoreForScope(scope: string, runtimeStore: AlarmRuntimeStore) {
  await writeScopedStorageValueForScope(RUNTIME_STORAGE_KEY, scope, JSON.stringify(runtimeStore));
}

async function readGuestMigrationStateForScope(scope: string) {
  const scopedValue = await readScopedStorageValueForScope(GUEST_MIGRATION_STATE_KEY, scope);

  if (!scopedValue.value) {
    return null;
  }

  try {
    return normalizeGuestMigrationState(JSON.parse(scopedValue.value));
  } catch {
    return null;
  }
}

async function writeGuestMigrationStateForScope(scope: string, state: GuestMigrationState) {
  await writeScopedStorageValueForScope(GUEST_MIGRATION_STATE_KEY, scope, JSON.stringify(state));
}

async function readPersistedAlarmStore(scope: string) {
  const scopedStore = await readScopedStorageValue(STORAGE_KEY, scope);
  return parsePersistedAlarmStore(scopedStore.value);
}

async function readPersistedAlarmStoreForScope(scope: string) {
  const scopedStore = await readScopedStorageValueForScope(STORAGE_KEY, scope);
  return parsePersistedAlarmStore(scopedStore.value);
}

function parsePersistedAlarmStore(rawValue: string | null) {
  if (!rawValue) {
    return createDefaultStore();
  }

  try {
    const parsed = JSON.parse(rawValue) as Partial<AlarmStore>;
    const normalizedAlarms = Array.isArray(parsed.alarms)
      ? parsed.alarms.map(normalizeAlarm).filter((alarm): alarm is Alarm => alarm !== null)
      : [];
    const normalizedFailureHistory = Array.isArray(parsed.failureHistory)
      ? parsed.failureHistory
          .map(normalizeFailureEntry)
          .filter((entry): entry is FailureHistoryEntry => entry !== null)
      : [];
    const normalizedSuccessHistory = Array.isArray(parsed.successHistory)
      ? parsed.successHistory
          .map(normalizeSuccessEntry)
          .filter((entry): entry is SuccessHistoryEntry => entry !== null)
      : [];
    const normalizedCheckpointPresets = Array.isArray(parsed.checkpointPresets)
      ? parsed.checkpointPresets
          .map(normalizeCheckpointPreset)
          .filter((preset): preset is CheckpointPreset => preset !== null)
      : [];

    return withStreakTotals({
      alarms: sortAlarms(normalizedAlarms),
      lifetimeAlarmCreations:
        typeof parsed.lifetimeAlarmCreations === 'number' ? parsed.lifetimeAlarmCreations : 0,
      // Always replayed from history by withStreakTotals.
      currentStreak: 0,
      longestStreak: typeof parsed.longestStreak === 'number' ? Math.max(0, parsed.longestStreak) : 0,
      failureHistory: sortFailureHistory(normalizedFailureHistory),
      successHistory: sortSuccessHistory(normalizedSuccessHistory),
      streakCarry: normalizeStreakCarry(parsed.streakCarry),
      checkpointPresets: sortCheckpointPresets(normalizedCheckpointPresets),
      gracePasses: normalizeGracePassCount(parsed.gracePasses),
      gracePassEarnedAt: getOptionalIsoString(parsed.gracePassEarnedAt),
    });
  } catch {
    return createDefaultStore();
  }
}

async function readPersistedRuntimeStore(scope: string) {
  const scopedRuntime = await readScopedStorageValue(RUNTIME_STORAGE_KEY, scope);
  return parsePersistedRuntimeStore(scopedRuntime.value);
}

async function readPersistedRuntimeStoreForScope(scope: string) {
  const scopedRuntime = await readScopedStorageValueForScope(RUNTIME_STORAGE_KEY, scope);
  return parsePersistedRuntimeStore(scopedRuntime.value);
}

function parsePersistedRuntimeStore(rawValue: string | null) {
  if (!rawValue) {
    return createDefaultRuntimeStore();
  }

  try {
    return normalizeRuntimeStore(JSON.parse(rawValue));
  } catch {
    return createDefaultRuntimeStore();
  }
}

type LocalAlarmState = {
  store: AlarmStore;
  runtimeStore: AlarmRuntimeStore;
};

async function readLocalAlarmState(activeScope?: string) {
  const scope = activeScope ?? (await getActiveStorageScope());
  return { scope, ...(await runInTurn(() => readSavedState(scope))) };
}

async function readSavedState(scope: string) {
  const [store, runtimeStore] = await Promise.all([
    readPersistedAlarmStore(scope),
    readPersistedRuntimeStore(scope),
  ]);
  return migrateAlarmRuntimeMetadata(store, runtimeStore);
}

async function readLocalAlarmStateForScope(scope: string) {
  const [store, runtimeStore] = await Promise.all([
    readPersistedAlarmStoreForScope(scope),
    readPersistedRuntimeStoreForScope(scope),
  ]);
  return migrateAlarmRuntimeMetadata(store, runtimeStore);
}

/** Saved with the next change. */
function migrateAlarmRuntimeMetadata(store: AlarmStore, runtimeStore: AlarmRuntimeStore): LocalAlarmState {
  const alarms = { ...runtimeStore.alarms };

  for (const alarm of store.alarms) {
    if (alarm.notificationIds?.length) {
      alarms[alarm.id] = {
        notificationIds: alarm.notificationIds,
        notificationRegistrations: alarm.notificationRegistrations,
        scheduledFor: alarm.scheduledFor,
      };
    }
  }

  const nextRuntimeStore = { ...runtimeStore, alarms };
  return { store: withRuntimeMetadata(store, nextRuntimeStore), runtimeStore: nextRuntimeStore };
}

function withRuntimeMetadata(store: AlarmStore, runtimeStore: AlarmRuntimeStore): AlarmStore {
  return {
    ...store,
    alarms: sortAlarms(
      store.alarms.map((alarm) =>
        mergeAlarmWithRuntimeMetadata(stripAlarmRuntimeMetadata(alarm), runtimeStore.alarms[alarm.id])
      )
    ),
  };
}

/**
 * The only way to change what is saved. `change` gets the latest state, so nothing saved a moment
 * earlier is lost. It cannot wait for anything, so a check-in never waits for the network here.
 * Leave out what stays the same. The change goes to `scope`, whoever is signed in by then.
 */
async function changeLocalState<T>(
  scope: string,
  change: (state: LocalAlarmState) => Partial<LocalAlarmState> & { changedAlarmIds?: string[]; result: T }
) {
  return runInTurn(async () => {
    const state = await readSavedState(scope);
    const { changedAlarmIds, result, runtimeStore = state.runtimeStore, store = state.store } = change(state);

    if (store === state.store && runtimeStore === state.runtimeStore) {
      return { result, store };
    }

    const nextStore = withRuntimeMetadata(store, runtimeStore);
    alarmChanges.note(changedAlarmIds ?? getChangedAlarmIds(state.store.alarms, store.alarms));
    await Promise.all([writeAlarmStoreForScope(scope, nextStore), writeRuntimeStoreForScope(scope, runtimeStore)]);

    // The Lock Screen and widgets already belong to whoever signed in or out meanwhile.
    if (store !== state.store && scope === (await getActiveStorageScope())) {
      publishStore(scope, nextStore);
    }

    return { result, store: nextStore };
  });
}

function publishStore(scope: string, store: AlarmStore) {
  hydratedAlarmStoreCache = {
    scope,
    store,
    updatedAt: Date.now(),
  };
  // Cleared, missed, paused, rescheduled, or deleted checkpoints drop their
  // Lock Screen countdown as soon as the store changes.
  void syncCheckpointLiveActivity(store.alarms).catch(() => null);
  // Every create, edit, delete, clear, miss, and hydration lands here, so the
  // Home Screen and Lock Screen widgets always see the latest checkpoint list.
  syncWidgetSnapshot(store);
  lookAtTomorrowMorning();
}

/** The evening notice depends on every checkpoint, so any change asks for another look. */
function lookAtTomorrowMorning() {
  void import('@/lib/bedtime-check').then(({ requestBedtimeCheck }) => requestBedtimeCheck()).catch(() => null);
}

function shouldSyncRemoteAlarms() {
  return hasSocialBackendConfig();
}

/** Sends the saved version of these checkpoints, which may be newer than the one the caller saw. */
async function uploadAlarms(scope: string, alarmIds: readonly string[]) {
  const mark = alarmChanges.mark();
  const { store, runtimeStore } = await readLocalAlarmState(scope);
  const alarms = store.alarms.filter((alarm) => alarmIds.includes(alarm.id));

  if (alarms.length === 0) {
    return;
  }

  await requireActiveScope(scope);
  await upsertMyRemoteAlarms(alarms.map(stripAlarmRuntimeMetadata), runtimeStore.uploadedAlarmIds);
  await changeLocalState(scope, (current) => ({
    runtimeStore: settleUpload(
      current.runtimeStore,
      alarms.map((alarm) => alarm.id),
      alarmChanges.since(mark),
      new Set(current.store.alarms.map((alarm) => alarm.id))
    ),
    result: null,
  }));
}

/**
 * Gives a change that is already saved here a moment to reach the account. A slow one carries on
 * and is marked as sent when it arrives. One that fails stays pending for a later load.
 */
async function waitForUpload(upload: Promise<unknown>) {
  await waitAtMost(upload, UPLOAD_WAIT_MS).catch(() => null);
}

async function deleteUploadedAlarm(scope: string, alarmId: string) {
  await requireActiveScope(scope);
  await deleteMyRemoteAlarm(alarmId);
  await changeLocalState(scope, ({ runtimeStore }) => ({
    runtimeStore: {
      ...runtimeStore,
      pendingDeletes: runtimeStore.pendingDeletes.filter((candidate) => candidate !== alarmId),
    },
    result: null,
  }));
}

/** Resolves to whether the account can be reached. What fails to send stays pending. */
async function flushPendingAlarmSync(scope: string) {
  const { store, runtimeStore } = await readLocalAlarmState(scope);
  const localIds = new Set(store.alarms.map((alarm) => alarm.id));

  for (const alarmId of runtimeStore.pendingDeletes) {
    await requireActiveScope(scope);

    try {
      await deleteUploadedAlarm(scope, alarmId);
    } catch (error) {
      if (isConnectionError(error)) {
        return false;
      }
    }
  }

  for (const alarmId of runtimeStore.pendingUpserts.filter((candidate) => localIds.has(candidate))) {
    await requireActiveScope(scope);

    try {
      await uploadAlarms(scope, [alarmId]);
    } catch (error) {
      if (isConnectionError(error)) {
        return false;
      }
    }
  }

  return true;
}

/** Someone signed in or out since this work began, so it must not touch reminders or the account. */
async function requireActiveScope(scope: string) {
  if (scope !== (await getActiveStorageScope())) {
    throw new Error('The signed-in account changed.');
  }
}

/** Repairs duplicates, marks runs that went by as missed and follows the phone's timezone. */
function settleLocalState({ store, runtimeStore }: LocalAlarmState) {
  // A checkpoint is semantically unique by its proof, time, and recurrence. Repair
  // older duplicate creations before reconciling notifications so the discarded
  // checkpoint's scheduled notifications are cancelled as orphans later.
  const deduplicatedAlarms = sortAlarms(mergeAlarmDefinitions([], store.alarms, []).alarms);
  const retainedAlarmIds = new Set(deduplicatedAlarms.map((alarm) => alarm.id));
  const duplicateAlarmIds = store.alarms
    .filter((alarm) => !retainedAlarmIds.has(alarm.id))
    .map((alarm) => alarm.id);
  const outcomeState = reconcileOverdueAlarmOutcomesInStore(
    duplicateAlarmIds.length === 0 ? store : { ...store, alarms: deduplicatedAlarms }
  );
  const currentTimezone = getDeviceTimezone();
  const timezoneChangedAlarmIds: string[] = [];
  const settledStore: AlarmStore = {
    ...outcomeState.store,
    alarms: outcomeState.store.alarms.map((alarm) => {
      if (!alarm.isActive || alarm.timezone === currentTimezone || getAlarmPhase(alarm) === 'ringing') {
        return alarm;
      }

      timezoneChangedAlarmIds.push(alarm.id);
      return {
        ...alarm,
        timezone: currentTimezone,
        scheduleRevision: alarm.scheduleRevision + 1,
        scheduledFor: (alarm.repeatSchedule === 'once'
          ? rezoneOneTimeOccurrence({
              scheduledFor: alarm.scheduledFor,
              hour: alarm.hour,
              minute: alarm.minute,
              fromTimezone: alarm.timezone,
              toTimezone: currentTimezone,
            })
          : rezoneRecurringRun(alarm, currentTimezone)
        ).toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }),
  };
  const idsToUpload = [...outcomeState.dirtyAlarmIds, ...timezoneChangedAlarmIds];

  return {
    store: settledStore,
    runtimeStore: shouldSyncRemoteAlarms()
      ? {
          ...runtimeStore,
          pendingUpserts: [...new Set([...runtimeStore.pendingUpserts, ...idsToUpload])].filter((alarmId) =>
            retainedAlarmIds.has(alarmId)
          ),
          pendingDeletes: [...new Set([...runtimeStore.pendingDeletes, ...duplicateAlarmIds])],
        }
      : runtimeStore,
    changedAlarmIds: getChangedAlarmIds(store.alarms, settledStore.alarms),
    eventRecords: outcomeState.eventRecords,
    idsToUpload,
  };
}

/**
 * Sets the reminders of these checkpoints, or of all of them, to match what is saved. Setting them
 * takes a while, so any checkpoint that changed meanwhile gets another round.
 */
async function syncReminders(scope: string, alarmIds?: readonly string[]): Promise<AlarmStore> {
  const {
    cancelAlarmNotificationAsync,
    cancelOrphanedAlarmNotificationsAsync,
    isNotificationPermissionRequiredError,
    scheduleAlarmNotificationAsync,
  } = await import('@/lib/notifications');
  let idsToSync = alarmIds;

  for (let round = 1; ; round += 1) {
    const mark = alarmChanges.mark();
    const { store, runtimeStore } = await readLocalAlarmState(scope);
    const isIncluded = (alarmId: string) => !idsToSync || idsToSync.includes(alarmId);
    const activeAlarmIds = store.alarms.filter((alarm) => alarm.isActive).map((alarm) => alarm.id);
    const stoppedIds = Object.keys(runtimeStore.alarms).filter(
      (alarmId) => isIncluded(alarmId) && !activeAlarmIds.includes(alarmId)
    );
    let reminders: Record<string, AlarmRuntimeMetadata> = {};
    const withoutPermissionIds: string[] = [];
    const now = Date.now();

    await requireActiveScope(scope);

    if (!idsToSync || idsToSync.some((alarmId) => !activeAlarmIds.includes(alarmId))) {
      await cancelOrphanedAlarmNotificationsAsync(activeAlarmIds);
    }

    for (const alarmId of stoppedIds) {
      await cancelAlarmNotificationAsync(runtimeStore.alarms[alarmId].notificationIds);
    }

    await removeRings(stoppedIds);

    // Alarms first, so a reminder that can't be set doesn't keep one from ringing.
    const rings = (alarm: Alarm) => getAttentionOnThisPhone(alarm) === 'alarm';
    const alarmsFirst = [...store.alarms].sort((left, right) => Number(rings(right)) - Number(rings(left)));
    // Looked at each time, because a run can open while the others are being set. Its alarms stay.
    const needsReminders = (alarm: Alarm) =>
      alarm.isActive &&
      isIncluded(alarm.id) &&
      (alarm.scheduledFor === undefined || new Date(alarm.scheduledFor).getTime() > Date.now());

    for (const [index, alarm] of alarmsFirst.entries()) {
      if (!needsReminders(alarm)) {
        continue;
      }

      // Signing out removes every alarm, so none may be set after that.
      await requireActiveScope(scope);

      try {
        const scheduled = await scheduleAlarmNotificationAsync(alarm, {
          scheduledFor: alarm.scheduledFor,
          laterAlarms: alarmsFirst.slice(index + 1).filter(needsReminders),
        });
        reminders = {
          ...withoutReminders(reminders, scheduled.evictedIds),
          [alarm.id]: {
            isPracticeRun: alarm.isPracticeRun,
            notificationIds: scheduled.notificationIds,
            notificationRegistrations: scheduled.notificationRegistrations,
            scheduledFor: scheduled.scheduledFor,
            notificationStrategyKey: scheduled.strategyKey,
          },
        };
      } catch (error) {
        if (!isNotificationPermissionRequiredError(error)) {
          throw error;
        }

        withoutPermissionIds.push(alarm.id);
      }
    }

    const { result, store: savedStore } = await changeLocalState(scope, (current) => {
      const changedIds = alarmChanges.since(mark);
      const removedIds = [...stoppedIds, ...withoutPermissionIds].filter((alarmId) => !changedIds.has(alarmId));
      const isMoved = (alarm: Alarm) =>
        !changedIds.has(alarm.id) &&
        reminders[alarm.id] !== undefined &&
        reminders[alarm.id].scheduledFor !== alarm.scheduledFor;
      const movedIds = current.store.alarms.filter(isMoved).map((alarm) => alarm.id);

      return {
        // Always a new store, so the screens and widgets get it with its reminders.
        store: {
          ...current.store,
          alarms: current.store.alarms.map((alarm) =>
            isMoved(alarm)
              ? {
                  ...alarm,
                  scheduledFor: reminders[alarm.id].scheduledFor,
                  updatedAt: new Date(now).toISOString(),
                }
              : alarm
          ),
        },
        runtimeStore: {
          ...current.runtimeStore,
          alarms: {
            ...Object.fromEntries(
              Object.entries(current.runtimeStore.alarms).filter(([alarmId]) => !removedIds.includes(alarmId))
            ),
            ...Object.fromEntries(Object.entries(reminders).filter(([alarmId]) => !changedIds.has(alarmId))),
          },
          pendingUpserts: shouldSyncRemoteAlarms()
            ? [...new Set([...current.runtimeStore.pendingUpserts, ...movedIds])]
            : current.runtimeStore.pendingUpserts,
        },
        result: { changedIds: [...changedIds], movedIds },
      };
    });

    if (result.movedIds.length > 0 && shouldSyncRemoteAlarms()) {
      void uploadAlarms(scope, result.movedIds).catch(() => null);
    }

    if (result.changedIds.length === 0 || round === MAX_REMINDER_ROUNDS) {
      await tidyStillUp(savedStore);
      return savedStore;
    }

    idsToSync = result.changedIds;
  }
}

/** A load that was setting reminders as this checkpoint was saved may have replaced them with older ones. */
function recheckReminders(scope: string, alarmId: string) {
  if (Date.now() - lastReminderSyncAt < REMINDER_RECHECK_MS) {
    void syncReminders(scope, [alarmId]).catch(() => null);
  }
}

function mergeRuntimeStoresForMergedAlarms(
  localRuntimeStore: AlarmRuntimeStore,
  guestRuntimeStore: AlarmRuntimeStore,
  alarmIdMap: Map<string, string>,
  knownAlarmIds: Set<string>,
  dirtyAlarmIds: Set<string>
) {
  const alarms = { ...localRuntimeStore.alarms };

  for (const [guestAlarmId, metadata] of Object.entries(guestRuntimeStore.alarms)) {
    const alarmId = alarmIdMap.get(guestAlarmId) ?? guestAlarmId;

    if (!knownAlarmIds.has(alarmId) || alarms[alarmId]) {
      continue;
    }

    alarms[alarmId] = metadata;
  }

  return {
    ...localRuntimeStore,
    alarms: Object.fromEntries(Object.entries(alarms).filter(([alarmId]) => knownAlarmIds.has(alarmId))),
    pendingUpserts: [...new Set([...localRuntimeStore.pendingUpserts, ...dirtyAlarmIds])],
  };
}

function getAlarmHistoryOccurrenceKey(
  alarmId: string,
  scheduledFor: string | undefined,
  outcome: AlarmOutcome,
  resolvedAt: string
) {
  return `${alarmId}::${normalizeTimestampKey(scheduledFor) ?? `resolved:${normalizeTimestampKey(resolvedAt) ?? 'unknown'}`}::${outcome}`;
}

function shouldPreferHistoryEntry(existingResolvedAt: string, incomingResolvedAt: string) {
  return new Date(incomingResolvedAt).getTime() < new Date(existingResolvedAt).getTime();
}

function getFailureHistoryKey(entry: FailureHistoryEntry) {
  return getAlarmHistoryOccurrenceKey(entry.alarmId, entry.scheduledFor, 'missed', entry.failedAt);
}

function getSuccessHistoryKey(entry: SuccessHistoryEntry) {
  return getAlarmHistoryOccurrenceKey(entry.alarmId, entry.scheduledFor, 'confirmed', entry.confirmedAt);
}

function remapFailureHistoryEntry(entry: FailureHistoryEntry, alarmIdMap: Map<string, string>) {
  return {
    ...entry,
    alarmId: alarmIdMap.get(entry.alarmId) ?? entry.alarmId,
  };
}

function remapSuccessHistoryEntry(entry: SuccessHistoryEntry, alarmIdMap: Map<string, string>) {
  return {
    ...entry,
    alarmId: alarmIdMap.get(entry.alarmId) ?? entry.alarmId,
  };
}

function mergeProgressHistories(
  localStore: AlarmStore,
  guestStore: AlarmStore,
  remoteProgress: Awaited<ReturnType<typeof getMyAccountProgressState>> | null,
  alarmIdMap: Map<string, string>
) {
  const streakCarry = mergeStreakCarries([localStore.streakCarry, guestStore.streakCarry], alarmIdMap);
  const failureHistoryByKey = new Map<string, FailureHistoryEntry>();
  const successHistoryByKey = new Map<string, SuccessHistoryEntry>();

  for (const entry of [
    ...(remoteProgress?.failureHistory ?? []),
    ...localStore.failureHistory.map((entry) => remapFailureHistoryEntry(entry, alarmIdMap)),
    ...guestStore.failureHistory.map((entry) => remapFailureHistoryEntry(entry, alarmIdMap)),
  ]) {
    // The server still returns attempts this phone has already folded into the streak.
    if (isFoldedIntoStreak(streakCarry, entry.alarmId, entry.scheduledFor, entry.failedAt)) {
      continue;
    }

    const historyKey = getFailureHistoryKey(entry);
    const existingEntry = failureHistoryByKey.get(historyKey);

    if (!existingEntry || shouldPreferHistoryEntry(existingEntry.failedAt, entry.failedAt)) {
      // The event history doesn't carry grace; keep it even when the remote copy of the same miss wins.
      const gracedAt = entry.gracedAt ?? existingEntry?.gracedAt;
      const retryScheduledFor = entry.retryScheduledFor ?? existingEntry?.retryScheduledFor;
      const emergencyStoppedAt = entry.emergencyStoppedAt ?? existingEntry?.emergencyStoppedAt;
      const lateLog = mergeLateLog(entry, existingEntry);
      failureHistoryByKey.set(historyKey, {
        ...entry,
        gracedAt,
        retryScheduledFor,
        ...lateLog,
        emergencyStoppedAt,
      });
    } else if (entry.gracedAt || entry.retryScheduledFor || entry.lateLoggedAt || entry.emergencyStoppedAt) {
      failureHistoryByKey.set(historyKey, {
        ...existingEntry,
        gracedAt: existingEntry.gracedAt ?? entry.gracedAt,
        retryScheduledFor: existingEntry.retryScheduledFor ?? entry.retryScheduledFor,
        ...mergeLateLog(existingEntry, entry),
        emergencyStoppedAt: existingEntry.emergencyStoppedAt ?? entry.emergencyStoppedAt,
      });
    }
  }

  for (const entry of [
    ...(remoteProgress?.successHistory ?? []),
    ...localStore.successHistory.map((entry) => remapSuccessHistoryEntry(entry, alarmIdMap)),
    ...guestStore.successHistory.map((entry) => remapSuccessHistoryEntry(entry, alarmIdMap)),
  ]) {
    if (isFoldedIntoStreak(streakCarry, entry.alarmId, entry.scheduledFor, entry.confirmedAt)) {
      continue;
    }

    const historyKey = getSuccessHistoryKey(entry);
    const existingEntry = successHistoryByKey.get(historyKey);

    if (!existingEntry || shouldPreferHistoryEntry(existingEntry.confirmedAt, entry.confirmedAt)) {
      successHistoryByKey.set(historyKey, entry);
    }
  }

  return {
    longestStreak: Math.max(
      localStore.longestStreak,
      guestStore.longestStreak,
      remoteProgress?.longestStreak ?? 0
    ),
    ...trimStreakHistory({
      failureHistory: [...failureHistoryByKey.values()],
      successHistory: [...successHistoryByKey.values()],
      streakCarry,
    }),
  };
}

function mergeCheckpointPresets(localStore: AlarmStore, guestStore: AlarmStore) {
  const presetsByKey = new Map<string, CheckpointPreset>();

  for (const preset of [...localStore.checkpointPresets, ...guestStore.checkpointPresets]) {
    const key = `${preset.label.trim().toLowerCase()}::${preset.expectedQrPayload}`;
    const existingPreset = presetsByKey.get(key);

    if (!existingPreset || new Date(preset.lastUsedAt).getTime() > new Date(existingPreset.lastUsedAt).getTime()) {
      presetsByKey.set(key, preset);
    }
  }

  return sortCheckpointPresets([...presetsByKey.values()]);
}

function hasMigratableGuestStoreData(store: AlarmStore) {
  return store.alarms.length > 0 || store.failureHistory.length > 0 || store.successHistory.length > 0;
}

function getGuestStoreFingerprint(store: AlarmStore) {
  return JSON.stringify({
    alarms: store.alarms
      .map((alarm) => `${alarm.id}:${alarm.updatedAt ?? alarm.createdAt}`)
      .sort(),
    failures: store.failureHistory.map(getFailureHistoryKey).sort(),
    successes: store.successHistory.map(getSuccessHistoryKey).sort(),
  });
}

async function enqueueRecentGuestHistoryForSync(
  guestStore: AlarmStore,
  mergedStore: AlarmStore,
  alarmIdMap: Map<string, string>
) {
  const events: AlarmEventRecord[] = [];
  const streaksByAlarmId = getStreaksByCheckpoint(mergedStore);

  for (const entry of guestStore.failureHistory) {
    const alarmId = alarmIdMap.get(entry.alarmId) ?? entry.alarmId;
    const alarm = mergedStore.alarms.find((candidate) => candidate.id === alarmId);
    const idempotencyKey = createAlarmOutcomeIdempotencyKey(alarmId, entry.scheduledFor, 'missed');

    events.push({
      id: idempotencyKey,
      occurrenceKey: createAlarmOccurrenceKey(alarmId, entry.scheduledFor),
      clientId: createAlarmOutcomeIdempotencyKey(entry.alarmId, entry.scheduledFor, 'missed'),
      idempotencyKey,
      alarmId,
      alarmLabel: entry.label,
      scheduledFor: entry.scheduledFor,
      outcome: 'missed',
      resolvedAt: entry.failedAt,
      capturedAt: entry.failedAt,
      scheduleRevision: alarm?.scheduleRevision ?? 1,
      source: 'device',
      socialSettings: alarm?.socialSettings,
      sharePayload: {
        currentStreak: 0,
        longestStreak: mergedStore.longestStreak,
        gracePeriodSeconds: alarm?.gracePeriodSeconds ?? 120,
        weeklyCompletionRate: 0,
        weeklySuccesses: 0,
        weeklyFailures: 0,
      },
    });
  }

  for (const entry of guestStore.successHistory) {
    const alarmId = alarmIdMap.get(entry.alarmId) ?? entry.alarmId;
    const alarm = mergedStore.alarms.find((candidate) => candidate.id === alarmId);
    const idempotencyKey = createAlarmOutcomeIdempotencyKey(alarmId, entry.scheduledFor, 'confirmed');

    events.push({
      id: idempotencyKey,
      occurrenceKey: createAlarmOccurrenceKey(alarmId, entry.scheduledFor),
      clientId: createAlarmOutcomeIdempotencyKey(entry.alarmId, entry.scheduledFor, 'confirmed'),
      idempotencyKey,
      alarmId,
      alarmLabel: entry.label,
      scheduledFor: entry.scheduledFor,
      outcome: 'confirmed',
      resolvedAt: entry.confirmedAt,
      capturedAt: entry.confirmedAt,
      scheduleRevision: alarm?.scheduleRevision ?? 1,
      source: 'device',
      socialSettings: alarm?.socialSettings,
      sharePayload: {
        currentStreak: streaksByAlarmId.get(alarmId)?.current ?? 0,
        longestStreak: mergedStore.longestStreak,
        gracePeriodSeconds: entry.gracePeriodSeconds,
        timeToScanSeconds: entry.timeToScanSeconds,
        completionMethod: entry.completionMethod,
        proofMethod: entry.proofMethod,
        weeklyCompletionRate: 0,
        weeklySuccesses: 0,
        weeklyFailures: 0,
      },
    });
  }

  await enqueueAlarmEvents(events);
  return events.length;
}

/** Takes back "Are you still up?" where it is no longer wanted. */
async function tidyStillUp(store: AlarmStore) {
  const stillUp = await import('@/lib/still-up');
  await stillUp.tidyStillUp(store.alarms);
}

type ResolvedRun = { alarm: Alarm; scheduledFor?: string; checkedInAt?: string };

/** After a check-in or a miss, nothing of that run may ring. Works offline and never fails. */
async function endRings({ alarm, scheduledFor }: ResolvedRun) {
  await endRingsForRun({ id: alarm.id, scheduledFor, gracePeriodSeconds: alarm.gracePeriodSeconds }).catch(() => null);

  if (!alarm.isActive) {
    await removeRings([alarm.id]).catch(() => null);
  }
}

/** After a check-in or a miss, the reminders already shown for that run go too. Never fails. */
async function dismissFinishedReminders(alarms: readonly Alarm[]) {
  const { dismissFinishedRemindersAsync } = await import('@/lib/notifications');
  await dismissFinishedRemindersAsync(alarms);
}

/**
 * Turns "Done" taps on reminders into clears. Runs before anything else looks at
 * the store, so a run finished from the Lock Screen is never marked missed first.
 */
async function applyLockScreenClears(scope: string) {
  const { remove, taps } = readDoneTaps();

  if (taps.length === 0) {
    return;
  }

  const {
    result: { clearedIds, clearedRuns, eventRecords },
    store: savedStore,
  } = await changeLocalState(scope, (state) => {
    let { store } = state;
    const clearedIds: string[] = [];
    const clearedRuns: ResolvedRun[] = [];
    const eventRecords: AlarmEventRecord[] = [];

    for (const clear of planLockScreenClears(store.alarms, taps)) {
      const resolution = resolveAlarmOutcomeInStore(store, clear.alarmId, 'confirmed', {
        scheduledFor: clear.scheduledFor,
        capturedAt: clear.capturedAt,
        resolvedAt: clear.capturedAt,
      });

      if (resolution) {
        store = resolution.store;
        clearedIds.push(clear.alarmId);
        clearedRuns.push({
          alarm: resolution.alarm,
          scheduledFor: clear.scheduledFor,
          checkedInAt: resolution.eventRecord ? clear.capturedAt : undefined,
        });

        if (resolution.eventRecord) {
          eventRecords.push(resolution.eventRecord);
        }
      }
    }

    return {
      store,
      runtimeStore: shouldSyncRemoteAlarms() && clearedIds.length > 0
        ? {
            ...state.runtimeStore,
            pendingUpserts: [...new Set([...state.runtimeStore.pendingUpserts, ...clearedIds])],
          }
        : state.runtimeStore,
      result: { clearedIds, clearedRuns, eventRecords },
    };
  });

  if (clearedIds.length === 0) {
    remove();
    return;
  }

  // Before anything else that takes time: the rest of the run could still ring.
  await Promise.all(clearedRuns.map(endRings));

  for (const { alarm, checkedInAt } of clearedRuns) {
    if (checkedInAt) {
      const { askStillUp } = await import('@/lib/still-up');
      await askStillUp(alarm, checkedInAt, savedStore.alarms);
    }
  }

  await enqueueAlarmEvents(eventRecords);
  // Only now: until the clear is saved, the tap is the only record of it.
  remove();
  // Ended here because no screen opens to do it, and before iOS suspends the app again.
  await Promise.all([
    ...clearedIds.map((alarmId) => endCheckpointActivity(alarmId)),
    dismissFinishedReminders(clearedRuns.map(({ alarm }) => alarm)),
  ]);
  void flushAlarmEventQueue();
}

async function readAccountState(scope: string) {
  const [listedAlarms, progress, gracePassEvents, rawGuestState, guestMigrationState] = await Promise.all([
    listMyRemoteAlarms(),
    getMyAccountProgressState().catch(() => null),
    listMyGracePassEvents().catch(() => null),
    scope === GUEST_STORAGE_SCOPE ? null : readLocalAlarmStateForScope(GUEST_STORAGE_SCOPE),
    scope === GUEST_STORAGE_SCOPE ? null : readGuestMigrationStateForScope(scope),
  ]);
  const guestFingerprint = rawGuestState ? getGuestStoreFingerprint(rawGuestState.store) : '';
  const shouldMigrateGuestState =
    rawGuestState !== null &&
    hasMigratableGuestStoreData(rawGuestState.store) &&
    guestMigrationState?.guestFingerprint !== guestFingerprint;

  return {
    listedAlarms,
    progress,
    gracePassEvents,
    guestFingerprint,
    shouldMigrateGuestState,
    guestState: shouldMigrateGuestState
      ? rawGuestState
      : { store: createDefaultStore(), runtimeStore: createDefaultRuntimeStore() },
  };
}

/** `changedIds` are the checkpoints that changed here after the account was asked. */
function mergeAccountState(
  { store, runtimeStore }: LocalAlarmState,
  account: Awaited<ReturnType<typeof readAccountState>>,
  changedIds: ReadonlySet<string>
) {
  const { guestState } = account;
  const { expectedAlarmIds, remoteAlarms, uploadedAlarmIds } = ignoreOutdatedRows(
    account.listedAlarms,
    runtimeStore,
    changedIds
  );
  const mergedAlarmState = mergeAlarmDefinitions(
    remoteAlarms,
    store.alarms,
    guestState.store.alarms,
    expectedAlarmIds
  );
  const progressState = mergeProgressHistories(
    store,
    guestState.store,
    account.progress,
    mergedAlarmState.alarmIdMap
  );
  const gracePassEvents = account.gracePassEvents ?? [];
  const failureHistory = applyUsedGracePasses(progressState.failureHistory, gracePassEvents);

  return {
    store: withStreakTotals({
      ...store,
      alarms: sortAlarms(mergedAlarmState.alarms),
      lifetimeAlarmCreations: Math.max(
        store.lifetimeAlarmCreations,
        guestState.store.lifetimeAlarmCreations,
        mergedAlarmState.alarms.length
      ),
      ...progressState,
      failureHistory,
      checkpointPresets: mergeCheckpointPresets(store, guestState.store),
      ...mergeGracePassBanks([store, guestState.store], failureHistory, gracePassEvents),
    }),
    runtimeStore: {
      ...mergeRuntimeStoresForMergedAlarms(
        runtimeStore,
        guestState.runtimeStore,
        mergedAlarmState.alarmIdMap,
        new Set(mergedAlarmState.alarms.map((alarm) => alarm.id)),
        mergedAlarmState.dirtyAlarmIds
      ),
      uploadedAlarmIds,
    },
    alarmIdMap: mergedAlarmState.alarmIdMap,
    dirtyAlarmIds: mergedAlarmState.dirtyAlarmIds,
  };
}

/**
 * Asks the account first and only then changes what is saved, all in one step, so a check-in or an
 * edit made while the network was slow is kept.
 */
async function hydrateAlarmRuntimeForCurrentUserUncached(activeScope: string) {
  // First, because the record compares what rang with what is set until now.
  await waitAtMost(settleRingRecord(), RING_RECORD_WAIT_MS).catch(() => null);
  await applyLockScreenClears(activeScope);

  const mark = alarmChanges.mark();
  const resetsBefore = storeResets;
  const isOnline = shouldSyncRemoteAlarms() && (await flushPendingAlarmSync(activeScope));
  const account = isOnline ? await readAccountState(activeScope).catch(() => null) : null;
  await requireActiveScope(activeScope);

  const { result: merged } = await changeLocalState(activeScope, (state) => {
    // After a reset, what the account answered is what the person just deleted.
    const accountState =
      account && storeResets === resetsBefore
        ? mergeAccountState(state, account, alarmChanges.since(mark))
        : null;
    const settledState = settleLocalState(accountState ?? state);

    return {
      store: settledState.store,
      runtimeStore: settledState.runtimeStore,
      changedAlarmIds: settledState.changedAlarmIds,
      result: {
        alarmIdMap: accountState?.alarmIdMap,
        eventRecords: settledState.eventRecords,
        idsToUpload: [...(accountState?.dirtyAlarmIds ?? []), ...settledState.idsToUpload],
      },
    };
  });

  await enqueueAlarmEvents(merged.eventRecords);

  if (account) {
    await uploadAlarms(activeScope, merged.idsToUpload).catch(() => null);
  }

  if (merged.eventRecords.length > 0) {
    void flushAlarmEventQueue();
  }

  const savedStore = await syncReminders(activeScope).finally(() => {
    lastReminderSyncAt = Date.now();
  });
  // Also after a miss nobody was there for, or a check-in on another phone.
  void dismissFinishedReminders(savedStore.alarms.filter((alarm) => alarm.isActive));

  if (!account || !merged.alarmIdMap) {
    return savedStore;
  }

  if (account.gracePassEvents) {
    // Anything that fails to upload is still missing next time, so it is tried again then.
    void uploadGracePassEvents(getUnsyncedGracePassEvents(savedStore, account.gracePassEvents)).catch(() => null);
  }

  if (account.progress) {
    void uploadLateLogs(
      getUnsyncedLateLogs(savedStore.failureHistory, account.progress.failureHistory)
    ).catch(() => null);
  }

  if (account.shouldMigrateGuestState) {
    await migrateGuestAlarmEventQueueToScope(activeScope, merged.alarmIdMap);
    await enqueueRecentGuestHistoryForSync(account.guestState.store, savedStore, merged.alarmIdMap);
    await writeGuestMigrationStateForScope(activeScope, {
      guestFingerprint: account.guestFingerprint,
      migratedAt: new Date().toISOString(),
    });
    void flushAlarmEventQueue();
  }

  return savedStore;
}

export async function hydrateAlarmRuntimeForCurrentUser(
  options: HydrateAlarmRuntimeOptions = {}
): Promise<AlarmStore> {
  const maxAgeMs = options.maxAgeMs ?? 0;
  const activeScope = await getActiveStorageScope();

  if (!options.force && maxAgeMs > 0 && hydratedAlarmStoreCache?.scope === activeScope) {
    const cacheAgeMs = Date.now() - hydratedAlarmStoreCache.updatedAt;

    if (cacheAgeMs < maxAgeMs) {
      return hydratedAlarmStoreCache.store;
    }
  }

  if (!options.force && hydrateAlarmRuntimeRequest?.scope === activeScope) {
    return hydrateAlarmRuntimeRequest.promise;
  }

  const nextPromise: Promise<AlarmStore> = hydrateAlarmRuntimeForCurrentUserUncached(activeScope).catch(async (error) => {
    // It stopped because someone signed in or out: load what belongs to them instead.
    if (activeScope === (await getActiveStorageScope())) {
      throw error;
    }

    if (hydrateAlarmRuntimeRequest?.promise === nextPromise) {
      hydrateAlarmRuntimeRequest = null;
    }

    return hydrateAlarmRuntimeForCurrentUser();
  });
  hydrateAlarmRuntimeRequest = {
    promise: nextPromise,
    scope: activeScope,
  };

  try {
    return await nextPromise;
  } finally {
    if (hydrateAlarmRuntimeRequest?.promise === nextPromise) {
      hydrateAlarmRuntimeRequest = null;
    }
  }
}

/** Resolves once no load is running that could still write checkpoints to this phone. */
export async function waitForAlarmHydration() {
  await hydrateAlarmRuntimeRequest?.promise.catch(() => null);
}

export async function readLocalAlarmStore(): Promise<AlarmStore> {
  const localState = await readLocalAlarmState();
  return localState.store;
}

export async function readAlarmStore(): Promise<AlarmStore> {
  const localState = await readLocalAlarmState();

  if (!shouldSyncRemoteAlarms()) {
    return localState.store;
  }

  if (localState.scope === GUEST_STORAGE_SCOPE || localState.store.alarms.length > 0) {
    return localState.store;
  }

  return hydrateAlarmRuntimeForCurrentUser();
}

function withoutReminders(alarms: Record<string, AlarmRuntimeMetadata>, notificationIds: readonly string[]) {
  return Object.fromEntries(
    Object.entries(alarms).map(([alarmId, metadata]) => [
      alarmId,
      {
        ...metadata,
        notificationIds: metadata.notificationIds?.filter((id) => !notificationIds.includes(id)),
        notificationRegistrations: metadata.notificationRegistrations?.filter(
          (registration) => !notificationIds.includes(registration.identifier)
        ),
      },
    ])
  );
}

/** Drops reminders that were cancelled to make room for another checkpoint. */
export async function forgetReminders(notificationIds: readonly string[]) {
  await changeLocalState(await getActiveStorageScope(), ({ runtimeStore }) => ({
    runtimeStore: { ...runtimeStore, alarms: withoutReminders(runtimeStore.alarms, notificationIds) },
    result: null,
  }));
}

export async function getAlarms() {
  const store = await readAlarmStore();
  return sortAlarms(store.alarms);
}

export async function resetAlarmStore() {
  const activeScope = await getActiveStorageScope();
  const defaultStore = createDefaultStore();
  const { cancelAllCheckpointNotificationsAsync } = await import('@/lib/notifications');

  await cancelAllCheckpointNotificationsAsync();
  await endCheckpointActivity();
  syncWidgetSnapshot(defaultStore);

  hydrateAlarmRuntimeRequest = null;
  await runInTurn(async () => {
    const { store } = await readSavedState(activeScope);
    // Tells a load that is still running not to bring any of this back.
    storeResets += 1;
    alarmChanges.note(store.alarms.map((alarm) => alarm.id));
    hydratedAlarmStoreCache = {
      scope: activeScope,
      store: defaultStore,
      updatedAt: Date.now(),
    };

    await Promise.all([
      removeScopedStorageValueForScope(STORAGE_KEY, activeScope),
      removeScopedStorageValueForScope(RUNTIME_STORAGE_KEY, activeScope),
    ]);
  });
  // A look that began before this could still set a notice about what is gone.
  lookAtTomorrowMorning();

  if (shouldSyncRemoteAlarms()) {
    try {
      await clearMyRemoteAlarms();
    } catch {
      // Clearing local demo data should still succeed offline.
    }
  }

  return defaultStore;
}

export async function clearUnusedCheckpointPresets() {
  const { result } = await changeLocalState(await getActiveStorageScope(), ({ store }) => {
    const linkedPresetKeys = new Set(
      store.alarms.map((alarm) => `${alarm.label.trim().toLowerCase()}::${alarm.expectedQrPayload}`)
    );
    const checkpointPresets = store.checkpointPresets.filter((preset) =>
      linkedPresetKeys.has(`${preset.label.trim().toLowerCase()}::${preset.expectedQrPayload}`)
    );
    const removedCount = store.checkpointPresets.length - checkpointPresets.length;

    return {
      store: removedCount > 0 ? { ...store, checkpointPresets } : store,
      result: { removedCount, remainingCount: checkpointPresets.length },
    };
  });

  return result;
}

export async function getAlarmById(id: string) {
  const alarms = await getAlarms();
  return alarms.find((alarm) => alarm.id === id) ?? null;
}

/** What saving `alarm` changes besides the list of checkpoints. */
function withSavedAlarm(runtimeStore: AlarmRuntimeStore, alarm: Alarm): AlarmRuntimeStore {
  return {
    ...runtimeStore,
    alarms: {
      ...runtimeStore.alarms,
      [alarm.id]: {
        isPracticeRun: alarm.isPracticeRun,
        notificationIds: alarm.notificationIds,
        notificationRegistrations: alarm.notificationRegistrations,
        scheduledFor: alarm.scheduledFor,
        notificationStrategyKey: alarm.notificationStrategyKey,
      },
    },
    pendingUpserts: shouldSyncRemoteAlarms()
      ? [...new Set([...runtimeStore.pendingUpserts, alarm.id])]
      : runtimeStore.pendingUpserts,
    pendingDeletes: runtimeStore.pendingDeletes.filter((candidate) => candidate !== alarm.id),
  };
}

export async function saveNewAlarm(alarm: Alarm) {
  const scope = await getActiveStorageScope();
  const alarmToSave: Alarm = {
    ...alarm,
    clientId: alarm.clientId ?? alarm.id,
    updatedAt: alarm.updatedAt ?? new Date().toISOString(),
  };
  const { store: savedStore } = await changeLocalState(scope, ({ store, runtimeStore }) => {
    const isSameCreation = (candidate: Alarm) =>
      candidate.id === alarmToSave.id ||
      (candidate.clientId !== undefined && candidate.clientId === alarmToSave.clientId);

    return {
      store: {
        ...store,
        alarms: [alarmToSave, ...store.alarms.filter((candidate) => !isSameCreation(candidate))],
        lifetimeAlarmCreations: store.lifetimeAlarmCreations + (store.alarms.some(isSameCreation) ? 0 : 1),
        checkpointPresets: upsertCheckpointPreset(store.checkpointPresets, alarmToSave),
      },
      runtimeStore: withSavedAlarm(runtimeStore, alarmToSave),
      result: null,
    };
  });
  recheckReminders(scope, alarmToSave.id);
  await tidyStillUp(savedStore);

  if (shouldSyncRemoteAlarms()) {
    await waitForUpload(uploadAlarms(scope, [alarmToSave.id]));
  }

  return savedStore;
}

export async function updateAlarm(updatedAlarm: Alarm, retryOf?: FailureHistoryEntry) {
  const scope = await getActiveStorageScope();
  const alarmToSave: Alarm = {
    ...updatedAlarm,
    clientId: updatedAlarm.clientId ?? updatedAlarm.id,
    updatedAt: new Date().toISOString(),
  };
  const { result: previous, store: savedStore } = await changeLocalState(scope, ({ store, runtimeStore }) => {
    const previousMetadata = runtimeStore.alarms[alarmToSave.id];

    // Deleted meanwhile, here or on another phone, and it stays that way.
    if (!store.alarms.some((alarm) => alarm.id === alarmToSave.id)) {
      return { result: { isDeleted: true, metadata: previousMetadata } };
    }

    const nextRuntimeStore = withSavedAlarm(runtimeStore, alarmToSave);

    if (!alarmToSave.notificationIds?.length) {
      delete nextRuntimeStore.alarms[alarmToSave.id];
    }

    return {
      store: {
        ...store,
        failureHistory: retryOf
          ? store.failureHistory.map((failure) =>
              getFailureHistoryKey(failure) === getFailureHistoryKey(retryOf)
                ? { ...failure, retryScheduledFor: alarmToSave.scheduledFor }
                : failure
            )
          : store.failureHistory,
        alarms: store.alarms.map((alarm) => (alarm.id === alarmToSave.id ? alarmToSave : alarm)),
        checkpointPresets: upsertCheckpointPreset(store.checkpointPresets, alarmToSave),
      },
      runtimeStore: nextRuntimeStore,
      result: { isDeleted: false, metadata: previousMetadata },
    };
  });

  if (previous.isDeleted || !alarmToSave.isActive) {
    void endCheckpointActivity(alarmToSave.id);
    const { cancelAlarmNotificationsForAlarmAsync } = await import('@/lib/notifications');
    await cancelAlarmNotificationsForAlarmAsync(
      alarmToSave.id,
      getKnownAlarmNotificationIds(alarmToSave, previous.metadata)
    );
  } else {
    recheckReminders(scope, alarmToSave.id);
  }

  await tidyStillUp(savedStore);

  if (shouldSyncRemoteAlarms()) {
    await waitForUpload(uploadAlarms(scope, [alarmToSave.id]));
  }

  return alarmToSave;
}

export async function restartAlarmNow(alarmOrId: Alarm | string, retryOf?: FailureHistoryEntry) {
  const alarm = typeof alarmOrId === 'string' ? await getAlarmById(alarmOrId) : alarmOrId;

  if (!alarm) {
    return null;
  }

  const { cancelAlarmNotificationsForAlarmAsync } = await import('@/lib/notifications');
  const restartedAlarm: Alarm = {
    ...alarm,
    isActive: true,
    isPracticeRun: undefined,
    lastOutcome: undefined,
    notificationIds: undefined,
    notificationRegistrations: undefined,
    notificationStrategyKey: undefined,
    scheduledFor: new Date().toISOString(),
  };

  if (getAttentionOnThisPhone(restartedAlarm) === 'alarm') {
    try {
      // Rings again if this retry is forgotten too, and keeps tomorrow's alarm if the app is closed now.
      const reminders = await registerReminders(restartedAlarm, true);
      return await updateAlarm({ ...restartedAlarm, ...reminders }, retryOf);
    } catch {
      // Without its rings it is a retry like that of a reminder.
    }
  }

  await cancelAlarmNotificationsForAlarmAsync(alarm.id, getKnownAlarmNotificationIds(alarm));
  return updateAlarm(restartedAlarm, retryOf);
}

export async function rescheduleAlarm(
  alarmOrId: Alarm | string,
  options?: {
    scheduledFor?: string;
  }
) {
  const alarm = typeof alarmOrId === 'string' ? await getAlarmById(alarmOrId) : alarmOrId;

  if (!alarm) {
    return null;
  }

  const { cancelAlarmNotificationAsync, scheduleAlarmNotificationAsync } = await import('@/lib/notifications');
  let scheduledNotificationIds: string[] | undefined;

  try {
    const scheduled = await scheduleAlarmNotificationAsync(
      {
        ...alarm,
        isActive: true,
        lastOutcome: undefined,
      },
      {
        scheduledFor: options?.scheduledFor,
      }
    );

    if (scheduled.isNothingSet) {
      throw new Error('iOS didn’t set the alarm, and notifications are off. Allow notifications in Settings and try again.');
    }

    scheduledNotificationIds = scheduled.notificationIds;

    const nextAlarm = await updateAlarm({
      ...alarm,
      isActive: true,
      lastOutcome: undefined,
      notificationIds: scheduled.notificationIds,
      notificationRegistrations: scheduled.notificationRegistrations,
      scheduledFor: scheduled.scheduledFor,
      notificationStrategyKey: scheduled.strategyKey,
    });

    return nextAlarm;
  } catch (error) {
    if (scheduledNotificationIds) {
      await cancelAlarmNotificationAsync(scheduledNotificationIds).catch(() => null);
    }

    throw error;
  }
}

export async function deleteAlarm(id: string) {
  const scope = await getActiveStorageScope();
  const { result: notificationIds, store: savedStore } = await changeLocalState(scope, ({ store, runtimeStore }) => ({
    store: withStreakTotals({
      ...store,
      alarms: store.alarms.filter((alarm) => alarm.id !== id),
    }),
    runtimeStore: {
      ...runtimeStore,
      alarms: Object.fromEntries(Object.entries(runtimeStore.alarms).filter(([alarmId]) => alarmId !== id)),
      pendingUpserts: runtimeStore.pendingUpserts.filter((candidate) => candidate !== id),
      uploadedAlarmIds: runtimeStore.uploadedAlarmIds.filter((candidate) => candidate !== id),
      pendingDeletes: shouldSyncRemoteAlarms()
        ? [...new Set([...runtimeStore.pendingDeletes, id])]
        : runtimeStore.pendingDeletes,
    },
    result: getKnownAlarmNotificationIds(
      store.alarms.find((candidate) => candidate.id === id),
      runtimeStore.alarms[id]
    ),
  }));

  void endCheckpointActivity(id);
  const { cancelAlarmNotificationsForAlarmAsync } = await import('@/lib/notifications');
  await cancelAlarmNotificationsForAlarmAsync(id, notificationIds);
  await tidyStillUp(savedStore);

  if (shouldSyncRemoteAlarms()) {
    await waitForUpload(deleteUploadedAlarm(scope, id));
  }

  return savedStore;
}

async function registerReminders(alarm: Alarm, isOpenRun = false): Promise<AlarmRuntimeMetadata> {
  const { scheduleAlarmNotificationAsync } = await import('@/lib/notifications');
  const scheduled = await scheduleAlarmNotificationAsync(alarm, { scheduledFor: alarm.scheduledFor, isOpenRun });

  return {
    notificationIds: scheduled.notificationIds,
    notificationRegistrations: scheduled.notificationRegistrations,
    scheduledFor: scheduled.scheduledFor,
    notificationStrategyKey: scheduled.strategyKey,
  };
}

/**
 * Moves a checkpoint's next run, for a day off or to undo one. Unlike
 * `rescheduleAlarm` this keeps the last result and works without notifications.
 */
export async function moveNextRun(alarm: Alarm, scheduledFor: string) {
  const { isNotificationPermissionRequiredError } = await import('@/lib/notifications');
  const movedAlarm: Alarm = { ...alarm, scheduledFor };

  try {
    return await updateAlarm({ ...movedAlarm, ...(await registerReminders(movedAlarm)) });
  } catch (error) {
    if (!isNotificationPermissionRequiredError(error)) {
      throw error;
    }

    return updateAlarm(movedAlarm);
  }
}

export async function resolveAlarm(
  id: string,
  outcome: AlarmOutcome,
  options: {
    scheduledFor?: string;
    capturedAt: string;
    /** The person ended the alarm without checking in. Allowed before the window closes. */
    emergencyStoppedAt?: string;
    /** What they did to check in. Left out when they confirmed with a button. */
    shownProof?: ShownProofMethod;
  }
) {
  const scope = await getActiveStorageScope();
  const { result, store: savedStore } = await changeLocalState(scope, ({ store, runtimeStore }) => {
    const alarm = store.alarms.find((candidate) => candidate.id === id);

    if (
      !alarm ||
      (options.scheduledFor &&
        normalizeTimestampKey(alarm.scheduledFor) !== normalizeTimestampKey(options.scheduledFor))
    ) {
      return { result: null };
    }

    if (!alarm.isActive) {
      return { result: options.scheduledFor ? null : { alarm, eventRecord: null, isResolved: false, run: undefined } };
    }

    const resolution = resolveAlarmOutcomeInStore(store, alarm.id, outcome, {
      scheduledFor: options.scheduledFor,
      capturedAt: options.capturedAt,
      resolvedAt: options.capturedAt,
      emergencyStoppedAt: options.emergencyStoppedAt,
      shownProof: options.shownProof,
    });

    if (!resolution) {
      return { result: null };
    }

    const nextRuntimeStore = withSavedAlarm(runtimeStore, resolution.alarm);

    if (!resolution.alarm.notificationIds?.length) {
      delete nextRuntimeStore.alarms[alarm.id];
    }

    return {
      store: resolution.store,
      runtimeStore: nextRuntimeStore,
      result: {
        alarm: resolution.alarm,
        eventRecord: resolution.eventRecord,
        isResolved: true,
        run: options.scheduledFor ?? alarm.scheduledFor,
      },
    };
  });

  if (!result?.isResolved) {
    return result?.alarm ?? null;
  }

  const { alarm: updatedAlarm, eventRecord } = result;
  const hasRings = updatedAlarm.notificationRegistrations?.some(({ kind }) => kind === 'ring') ?? false;
  const isOver = outcome === 'confirmed' || options.emergencyStoppedAt !== undefined || hasRings;
  await endRings({ alarm: updatedAlarm, scheduledFor: result.run });
  void dismissFinishedReminders([updatedAlarm]);

  // Now, because the app may be closed right after. Practice has no record, so it asks nothing.
  if (outcome === 'confirmed' && eventRecord) {
    const { askStillUp } = await import('@/lib/still-up');
    await askStillUp(updatedAlarm, options.capturedAt, savedStore.alarms);
  }

  // This run may still have reminders to come: the one at its start after an
  // early check-in, or the last call. Nobody should be asked again. Alarms also
  // set the repeats of one more run each time.
  if (isOver && updatedAlarm.isActive && updatedAlarm.notificationIds?.length && !updatedAlarm.isPracticeRun) {
    await syncReminders(scope, [updatedAlarm.id]).catch(() => null);
  }

  let upload: Promise<unknown> = Promise.resolve();

  if (shouldSyncRemoteAlarms()) {
    upload = uploadAlarms(scope, [updatedAlarm.id]);
    await waitForUpload(upload);
  }

  if (eventRecord) {
    await enqueueAlarmEvent(eventRecord);
    // The account takes the result only once it has the checkpoint.
    void upload.catch(() => null).then(() => flushAlarmEventQueue()).catch(() => null);
  }

  return updatedAlarm;
}

/** Spend the banked Grace Pass to forgive this checkpoint's latest miss. Returns the new streak. */
export async function spendGracePassForMissedCheckpoint(alarmId: string) {
  const { store: savedStore } = await changeLocalState(await getActiveStorageScope(), ({ store }) => {
    const nextStore = spendGracePass(store, alarmId);

    if (!nextStore) {
      throw new Error('No Grace Pass is available for this miss.');
    }

    return { store: nextStore, result: null };
  });

  if (shouldSyncRemoteAlarms()) {
    void uploadGracePassEvents(getUnsyncedGracePassEvents(savedStore, [])).catch(() => null);
  }

  return savedStore;
}

/**
 * Records that a missed checkpoint was done after its window closed, or removes that with `null`.
 * It stays a miss. Returns the miss as it was saved.
 */
export async function logMissLate(missed: FailureHistoryEntry, doneLateAt: Date | null) {
  const missKey = getFailureHistoryKey(missed);
  const { result: savedEntry } = await changeLocalState(await getActiveStorageScope(), ({ store }) => {
    const entry = store.failureHistory.find((candidate) => getFailureHistoryKey(candidate) === missKey);

    if (!entry) {
      throw new Error('This miss is no longer in your history.');
    }

    if (!canChangeLateLog(entry)) {
      throw new Error(
        entry.retryScheduledFor
          ? 'You already tried this one again.'
          : 'This can only be changed within 24 hours of the scheduled time.'
      );
    }

    const nextEntry = setLateLog(entry, doneLateAt);

    return {
      store: {
        ...store,
        failureHistory: store.failureHistory.map((candidate) => (candidate === entry ? nextEntry : candidate)),
      },
      result: nextEntry,
    };
  });

  if (shouldSyncRemoteAlarms()) {
    void uploadLateLogs([savedEntry]).catch(() => null);
  }

  return savedEntry;
}

export function createNextAlarmDate(hour: number, minute: number, now = new Date()) {
  const scheduledFor = new Date(now);
  scheduledFor.setSeconds(0, 0);
  scheduledFor.setHours(hour, minute, 0, 0);

  if (scheduledFor.getTime() <= now.getTime()) {
    scheduledFor.setDate(scheduledFor.getDate() + 1);
  }

  return scheduledFor;
}

export function createNextAlarmDateForSchedule(
  hour: number,
  minute: number,
  repeat: RepeatRule,
  now = new Date()
) {
  return createNextOccurrenceDate(hour, minute, repeat, now, getDeviceTimezone());
}

export function getAlarmDeadlineTimestamp(alarm: Alarm) {
  if (!alarm.scheduledFor) {
    return null;
  }

  return new Date(alarm.scheduledFor).getTime() + alarm.gracePeriodSeconds * 1000;
}

export function getAlarmPhase(alarm: Alarm, now = Date.now()) {
  if (!alarm.isActive) {
    return alarm.lastOutcome === 'missed' ? 'missed' : 'inactive';
  }

  if (!alarm.scheduledFor) {
    return 'unscheduled';
  }

  const scheduledTime = new Date(alarm.scheduledFor).getTime();
  const deadline = getAlarmDeadlineTimestamp(alarm);

  if (now < scheduledTime) {
    return 'scheduled';
  }

  if (deadline && now <= deadline) {
    return 'ringing';
  }

  return 'missed';
}

export function getNextActionableAlarm(alarms: Alarm[], now = Date.now()) {
  return alarms
    .filter((alarm) => alarm.isActive && alarm.scheduledFor && getAlarmPhase(alarm, now) === 'ringing')
    .sort((left, right) => {
      const leftTime = left.scheduledFor ? new Date(left.scheduledFor).getTime() : 0;
      const rightTime = right.scheduledFor ? new Date(right.scheduledFor).getTime() : 0;
      return leftTime - rightTime;
    })[0] ?? null;
}

export function formatAlarmTime(hour: number, minute: number) {
  const formatted = new Date(2026, 0, 1, hour, minute);
  return formatted.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatAlarmRuntimeTime(
  alarm: Pick<Alarm, 'hour' | 'minute' | 'isActive' | 'scheduledFor'>
) {
  if (alarm.isActive && alarm.scheduledFor) {
    const scheduledDate = new Date(alarm.scheduledFor);

    if (!Number.isNaN(scheduledDate.getTime())) {
      return scheduledDate.toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      });
    }
  }

  return formatAlarmTime(alarm.hour, alarm.minute);
}

export function formatScheduledFor(scheduledFor?: string) {
  if (!scheduledFor) {
    return 'Not scheduled';
  }

  const scheduledDate = new Date(scheduledFor);
  // Within the coming week a weekday is unambiguous; further out, add the date.
  const isBeyondThisWeek = scheduledDate.getTime() - Date.now() > 6 * 24 * 60 * 60 * 1000;

  return scheduledDate.toLocaleString([], {
    weekday: 'short',
    ...(isBeyondThisWeek ? { month: 'short', day: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatRepeatSchedule(alarm: { repeatSchedule: RepeatSchedule; repeatDays?: readonly RepeatWeekday[] }) {
  const rule = getRepeatRule(alarm);

  if (rule === 'once') {
    return 'One time';
  }

  if (rule === 'daily') {
    return 'Every day';
  }

  if (rule === 'weekdays') {
    return 'Weekdays';
  }

  return formatRepeatDays(rule.days);
}

export function sortAlarms(alarms: Alarm[]) {
  return [...alarms].sort((left, right) => {
    const leftTime = left.scheduledFor ? new Date(left.scheduledFor).getTime() : 0;
    const rightTime = right.scheduledFor ? new Date(right.scheduledFor).getTime() : 0;

    if (leftTime === rightTime) {
      return new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
    }

    return leftTime - rightTime;
  });
}
