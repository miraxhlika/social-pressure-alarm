import {
  Alarm,
  AlarmDefinition,
  AlarmEventRecord,
  AlarmOutcome,
  AlarmRuntimeMetadata,
  AlarmSocialSettings,
  AlarmStore,
  CheckpointPreset,
  FailureHistoryEntry,
  MAX_CHECKPOINT_PRESETS,
  RepeatSchedule,
  RepeatWeekday,
  SuccessHistoryEntry,
} from '@/types/alarm';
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
import { normalizeChecklistItems, normalizeCompletionMethod } from '@/lib/checkpoint-completion';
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
import {
  applyLateLogs,
  canChangeLateLog,
  getUnsyncedLateLogs,
  mergeLateLog,
  setLateLog,
} from '@/lib/late-log-plan';
import { endCheckpointActivity, syncCheckpointLiveActivity } from '@/lib/live-activity';
import { readDoneTaps } from '@/lib/lock-screen-done';
import { planLockScreenClears } from '@/lib/lock-screen-done-plan';
import { getWeeklyCompletionStats } from '@/lib/progress';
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
/** How long a saved check-in waits for its upload before carrying on without it. */
const UPLOAD_WAIT_MS = 1_500;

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

/** Late times saved since the app opened, by miss. See `writeLocalAlarmState`. */
const savedLateLogs = new Map<string, FailureHistoryEntry>();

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

        if (!identifier || !triggerSignature || (kind !== 'primary' && kind !== 'urgency' && kind !== 'readiness')) {
          return [];
        }

        return [{
          identifier,
          kind: kind as 'primary' | 'urgency' | 'readiness',
          triggerSignature,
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

function markAlarmsUploaded(runtimeStore: AlarmRuntimeStore, alarmIds: string[]): AlarmRuntimeStore {
  return {
    ...runtimeStore,
    pendingUpserts: runtimeStore.pendingUpserts.filter((alarmId) => !alarmIds.includes(alarmId)),
    uploadedAlarmIds: [...new Set([...runtimeStore.uploadedAlarmIds, ...alarmIds])],
  };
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

/** Changes to this state go back to the scope it came from, whoever is signed in by then. */
async function readLocalAlarmState(activeScope?: string) {
  const scope = activeScope ?? (await getActiveStorageScope());
  const [store, runtimeStore] = await Promise.all([
    readPersistedAlarmStore(scope),
    readPersistedRuntimeStore(scope),
  ]);
  const state = await migrateAlarmRuntimeMetadata(store, runtimeStore, (nextStore, nextRuntimeStore) =>
    writeLocalAlarmState(scope, nextStore, nextRuntimeStore)
  );
  return { scope, ...state };
}

async function readLocalAlarmStateForScope(scope: string) {
  const [store, runtimeStore] = await Promise.all([
    readPersistedAlarmStoreForScope(scope),
    readPersistedRuntimeStoreForScope(scope),
  ]);
  return migrateAlarmRuntimeMetadata(store, runtimeStore, (nextStore, nextRuntimeStore) =>
    writeLocalAlarmStateForScope(scope, nextStore, nextRuntimeStore)
  );
}

async function migrateAlarmRuntimeMetadata(
  store: AlarmStore,
  runtimeStore: AlarmRuntimeStore,
  writeState: (store: AlarmStore, runtimeStore: AlarmRuntimeStore) => Promise<unknown>
) {
  let nextRuntimeStore = runtimeStore;
  let didMigrateRuntimeMetadata = false;

  const nextStore: AlarmStore = {
    ...store,
    alarms: sortAlarms(
      store.alarms.map((alarm) => {
        if (alarm.notificationIds?.length) {
          nextRuntimeStore = {
            ...nextRuntimeStore,
            alarms: {
              ...nextRuntimeStore.alarms,
              [alarm.id]: {
                notificationIds: alarm.notificationIds,
                notificationRegistrations: alarm.notificationRegistrations,
                scheduledFor: alarm.scheduledFor,
              },
            },
          };
          didMigrateRuntimeMetadata = true;
        }

        return mergeAlarmWithRuntimeMetadata(
          stripAlarmRuntimeMetadata(alarm),
          nextRuntimeStore.alarms[alarm.id]
        );
      })
    ),
  };

  if (didMigrateRuntimeMetadata) {
    await writeState(nextStore, nextRuntimeStore);
  }

  return {
    store: nextStore,
    runtimeStore: nextRuntimeStore,
  };
}

async function writeLocalAlarmState(scope: string, storeToWrite: AlarmStore, runtimeStore: AlarmRuntimeStore) {
  // A load reads the store, waits for the network, then writes. A late time saved in between
  // isn't in what it read, so it is put back here, with nothing to wait for before the write.
  const store =
    savedLateLogs.size > 0
      ? { ...storeToWrite, failureHistory: applyLateLogs(storeToWrite.failureHistory, [...savedLateLogs.values()]) }
      : storeToWrite;
  await writeLocalAlarmStateForScope(scope, store, runtimeStore);

  // The Lock Screen and widgets already belong to whoever signed in or out meanwhile.
  if (scope !== (await getActiveStorageScope())) {
    return store;
  }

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
  return store;
}

async function writeLocalAlarmStateForScope(scope: string, store: AlarmStore, runtimeStore: AlarmRuntimeStore) {
  await Promise.all([writeAlarmStoreForScope(scope, store), writeRuntimeStoreForScope(scope, runtimeStore)]);
}

function shouldSyncRemoteAlarms() {
  return hasSocialBackendConfig();
}

async function flushPendingAlarmSync(scope: string, store: AlarmStore, runtimeStore: AlarmRuntimeStore) {
  if (!shouldSyncRemoteAlarms()) {
    return { runtimeStore, isOnline: false };
  }

  let nextRuntimeStore = runtimeStore;
  let isOnline = true;

  for (const alarmId of runtimeStore.pendingDeletes) {
    await requireActiveScope(scope);

    try {
      await deleteMyRemoteAlarm(alarmId);
      nextRuntimeStore = {
        ...nextRuntimeStore,
        pendingDeletes: nextRuntimeStore.pendingDeletes.filter((candidate) => candidate !== alarmId),
      };
    } catch (error) {
      // Keep pending deletes for the next sync attempt.
      if (isConnectionError(error)) {
        isOnline = false;
        break;
      }
    }
  }

  for (const alarmId of isOnline ? runtimeStore.pendingUpserts : []) {
    await requireActiveScope(scope);

    const alarm = store.alarms.find((candidate) => candidate.id === alarmId);

    if (!alarm) {
      nextRuntimeStore = {
        ...nextRuntimeStore,
        pendingUpserts: nextRuntimeStore.pendingUpserts.filter((candidate) => candidate !== alarmId),
      };
      continue;
    }

    try {
      await upsertMyRemoteAlarms([stripAlarmRuntimeMetadata(alarm)], nextRuntimeStore.uploadedAlarmIds);
      nextRuntimeStore = markAlarmsUploaded(nextRuntimeStore, [alarmId]);
    } catch (error) {
      // Keep pending upserts for the next sync attempt.
      if (isConnectionError(error)) {
        isOnline = false;
        break;
      }
    }
  }

  if (
    nextRuntimeStore.pendingDeletes.length !== runtimeStore.pendingDeletes.length ||
    nextRuntimeStore.pendingUpserts.length !== runtimeStore.pendingUpserts.length
  ) {
    await writeRuntimeStoreForScope(scope, nextRuntimeStore);
  }

  return { runtimeStore: nextRuntimeStore, isOnline };
}

/** Someone signed in or out since this work began, so it must not touch reminders or the account. */
async function requireActiveScope(scope: string) {
  if (scope !== (await getActiveStorageScope())) {
    throw new Error('The signed-in account changed.');
  }
}

async function reconcileOverdueAlarmOutcomesForState(store: AlarmStore, runtimeStore: AlarmRuntimeStore) {
  const outcomeState = reconcileOverdueAlarmOutcomesInStore(store);

  if (outcomeState.resolvedCount === 0) {
    return {
      store,
      runtimeStore,
      resolvedCount: 0,
    };
  }

  let nextRuntimeStore = runtimeStore;

  if (outcomeState.dirtyAlarmIds.length > 0 && shouldSyncRemoteAlarms()) {
    const dirtyAlarms = outcomeState.store.alarms
      .filter((alarm) => outcomeState.dirtyAlarmIds.includes(alarm.id))
      .map(stripAlarmRuntimeMetadata);

    try {
      await upsertMyRemoteAlarms(dirtyAlarms, nextRuntimeStore.uploadedAlarmIds);
      nextRuntimeStore = markAlarmsUploaded(nextRuntimeStore, outcomeState.dirtyAlarmIds);
    } catch {
      nextRuntimeStore = {
        ...nextRuntimeStore,
        pendingUpserts: [...new Set([...nextRuntimeStore.pendingUpserts, ...outcomeState.dirtyAlarmIds])],
      };
    }
  }

  for (const eventRecord of outcomeState.eventRecords) {
    await enqueueAlarmEvent(eventRecord);
  }

  if (outcomeState.eventRecords.length > 0) {
    void flushAlarmEventQueue();
  }

  return {
    store: outcomeState.store,
    runtimeStore: nextRuntimeStore,
    resolvedCount: outcomeState.resolvedCount,
  };
}

async function reconcileAlarmOutcomesAndSchedules(scope: string, store: AlarmStore, runtimeStore: AlarmRuntimeStore) {
  await requireActiveScope(scope);
  // A checkpoint is semantically unique by its proof, time, and recurrence. Repair
  // older duplicate creations before reconciling notifications so the discarded
  // checkpoint's scheduled notifications are cancelled as orphans below.
  const deduplicatedAlarms = sortAlarms(mergeAlarmDefinitions([], store.alarms, []).alarms);
  const retainedAlarmIds = new Set(deduplicatedAlarms.map((alarm) => alarm.id));
  const duplicateAlarmIds = store.alarms
    .filter((alarm) => !retainedAlarmIds.has(alarm.id))
    .map((alarm) => alarm.id);
  const normalizedStore =
    deduplicatedAlarms.length === store.alarms.length
      ? store
      : {
          ...store,
          alarms: deduplicatedAlarms,
        };
  const normalizedRuntimeStore =
    duplicateAlarmIds.length === 0 || !shouldSyncRemoteAlarms()
      ? runtimeStore
      : {
          ...runtimeStore,
          pendingDeletes: [...new Set([...runtimeStore.pendingDeletes, ...duplicateAlarmIds])],
        };
  const outcomeState = await reconcileOverdueAlarmOutcomesForState(normalizedStore, normalizedRuntimeStore);
  const currentTimezone = getDeviceTimezone();
  const timezoneChangedAlarmIds: string[] = [];
  const timezoneAdjustedStore: AlarmStore = {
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

  if (outcomeState.resolvedCount > 0) {
    await writeLocalAlarmState(scope, timezoneAdjustedStore, outcomeState.runtimeStore);
  }

  if (timezoneChangedAlarmIds.length > 0 && shouldSyncRemoteAlarms()) {
    await upsertMyRemoteAlarms(
      timezoneAdjustedStore.alarms
        .filter((alarm) => timezoneChangedAlarmIds.includes(alarm.id))
        .map(stripAlarmRuntimeMetadata),
      outcomeState.runtimeStore.uploadedAlarmIds
    ).catch(() => null);
  }

  return reconcileAlarmSchedules(scope, timezoneAdjustedStore, outcomeState.runtimeStore);
}

async function reconcileAlarmSchedules(scope: string, store: AlarmStore, runtimeStore: AlarmRuntimeStore) {
  const {
    cancelAlarmNotificationAsync,
    cancelOrphanedAlarmNotificationsAsync,
    isNotificationPermissionRequiredError,
    scheduleAlarmNotificationAsync,
  } = await import('@/lib/notifications');
  const knownAlarmIds = new Set(store.alarms.map((alarm) => alarm.id));
  let nextRuntimeStore: AlarmRuntimeStore = {
    ...runtimeStore,
    alarms: { ...runtimeStore.alarms },
  };
  let nextAlarms = [...store.alarms];
  const alarmsToSyncRemotely = [] as AlarmDefinition[];
  const now = Date.now();

  await requireActiveScope(scope);
  await cancelOrphanedAlarmNotificationsAsync(
    nextAlarms.filter((alarm) => alarm.isActive).map((alarm) => alarm.id)
  );

  for (const [alarmId, metadata] of Object.entries(runtimeStore.alarms)) {
    if (knownAlarmIds.has(alarmId)) {
      continue;
    }

    if (metadata.notificationIds?.length) {
      await cancelAlarmNotificationAsync(metadata.notificationIds);
    }

    delete nextRuntimeStore.alarms[alarmId];
  }

  for (const alarm of nextAlarms) {
    const runtimeMetadata = nextRuntimeStore.alarms[alarm.id];

    if (!alarm.isActive) {
      if (runtimeMetadata?.notificationIds?.length) {
        await cancelAlarmNotificationAsync(runtimeMetadata.notificationIds);
      }

      delete nextRuntimeStore.alarms[alarm.id];
      continue;
    }

    const scheduledForTimestamp = alarm.scheduledFor ? new Date(alarm.scheduledFor).getTime() : null;

    if (scheduledForTimestamp !== null && scheduledForTimestamp <= now) {
      continue;
    }

    let scheduled: Awaited<ReturnType<typeof scheduleAlarmNotificationAsync>>;

    try {
      scheduled = await scheduleAlarmNotificationAsync(alarm, {
        scheduledFor: alarm.scheduledFor,
      });
    } catch (error) {
      if (isNotificationPermissionRequiredError(error)) {
        delete nextRuntimeStore.alarms[alarm.id];
        continue;
      }

      throw error;
    }

    if (scheduled.evictedIds.length > 0) {
      nextRuntimeStore = withoutReminders(nextRuntimeStore, scheduled.evictedIds);
    }

    nextRuntimeStore.alarms[alarm.id] = {
      notificationIds: scheduled.notificationIds,
      notificationRegistrations: scheduled.notificationRegistrations,
      scheduledFor: scheduled.scheduledFor,
      notificationStrategyKey: scheduled.strategyKey,
    };

    if (scheduled.scheduledFor !== alarm.scheduledFor) {
      const nextAlarm = {
        ...alarm,
        scheduledFor: scheduled.scheduledFor,
        updatedAt: new Date(now).toISOString(),
      };

      nextAlarms = nextAlarms.map((candidate) => (candidate.id === alarm.id ? nextAlarm : candidate));
      alarmsToSyncRemotely.push(stripAlarmRuntimeMetadata(nextAlarm));
    }
  }

  if (alarmsToSyncRemotely.length > 0 && shouldSyncRemoteAlarms()) {
    try {
      await upsertMyRemoteAlarms(alarmsToSyncRemotely, nextRuntimeStore.uploadedAlarmIds);
    } catch {
      nextRuntimeStore = {
        ...nextRuntimeStore,
        pendingUpserts: [
          ...new Set([...nextRuntimeStore.pendingUpserts, ...alarmsToSyncRemotely.map((alarm) => alarm.id)]),
        ],
      };
    }
  }

  return {
    store: {
      ...store,
      alarms: sortAlarms(
        nextAlarms.map((alarm) => mergeAlarmWithRuntimeMetadata(alarm, nextRuntimeStore.alarms[alarm.id]))
      ),
    },
    runtimeStore: nextRuntimeStore,
  };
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
      const lateLog = mergeLateLog(entry, existingEntry);
      failureHistoryByKey.set(historyKey, { ...entry, gracedAt, retryScheduledFor, ...lateLog });
    } else if (entry.gracedAt || entry.retryScheduledFor || entry.lateLoggedAt) {
      failureHistoryByKey.set(historyKey, {
        ...existingEntry,
        gracedAt: existingEntry.gracedAt ?? entry.gracedAt,
        retryScheduledFor: existingEntry.retryScheduledFor ?? entry.retryScheduledFor,
        ...mergeLateLog(existingEntry, entry),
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
        weeklyCompletionRate: 0,
        weeklySuccesses: 0,
        weeklyFailures: 0,
      },
    });
  }

  await enqueueAlarmEvents(events);
  return events.length;
}

/**
 * Turns "Done" taps on reminders into clears. Runs before anything else looks at
 * the store, so a run finished from the Lock Screen is never marked missed first.
 */
async function applyLockScreenClears(localState: Awaited<ReturnType<typeof readLocalAlarmState>>) {
  const { remove, taps } = readDoneTaps();

  if (taps.length === 0) {
    return localState;
  }

  let { store } = localState;
  const clearedIds: string[] = [];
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

      if (resolution.eventRecord) {
        eventRecords.push(resolution.eventRecord);
      }
    }
  }

  if (clearedIds.length === 0) {
    remove();
    return localState;
  }

  const runtimeStore = shouldSyncRemoteAlarms()
    ? {
        ...localState.runtimeStore,
        pendingUpserts: [...new Set([...localState.runtimeStore.pendingUpserts, ...clearedIds])],
      }
    : localState.runtimeStore;

  await writeLocalAlarmState(localState.scope, store, runtimeStore);
  await enqueueAlarmEvents(eventRecords);
  // Only now: until the clear is saved, the tap is the only record of it.
  remove();
  // Ended here because no screen opens to do it, and before iOS suspends the app again.
  await Promise.all(clearedIds.map((alarmId) => endCheckpointActivity(alarmId)));
  void flushAlarmEventQueue();

  return { ...localState, store, runtimeStore };
}

async function hydrateAlarmRuntimeForCurrentUserUncached(activeScope: string) {
  const localState = await applyLockScreenClears(await readLocalAlarmState(activeScope));

  if (!shouldSyncRemoteAlarms()) {
    const reconciledState = await reconcileAlarmOutcomesAndSchedules(
      activeScope,
      localState.store,
      localState.runtimeStore
    );
    return writeLocalAlarmState(activeScope, reconciledState.store, reconciledState.runtimeStore);
  }

  const pendingSync = await flushPendingAlarmSync(activeScope, localState.store, localState.runtimeStore);
  let nextRuntimeStore = pendingSync.runtimeStore;

  try {
    if (!pendingSync.isOnline) {
      throw new Error('The account can’t be reached right now.');
    }

    const [listedRemoteAlarms, remoteProgress, remoteGracePassEvents, rawGuestState, guestMigrationState] = await Promise.all([
      listMyRemoteAlarms(),
      getMyAccountProgressState().catch(() => null),
      listMyGracePassEvents().catch(() => null),
      activeScope === GUEST_STORAGE_SCOPE
        ? Promise.resolve({
            store: createDefaultStore(),
            runtimeStore: createDefaultRuntimeStore(),
          })
        : readLocalAlarmStateForScope(GUEST_STORAGE_SCOPE),
      activeScope === GUEST_STORAGE_SCOPE ? Promise.resolve(null) : readGuestMigrationStateForScope(activeScope),
    ]);
    await requireActiveScope(activeScope);
    // A delete that has not reached the account yet must not bring the checkpoint back here.
    const pendingDeletes = new Set(nextRuntimeStore.pendingDeletes);
    const remoteAlarms = listedRemoteAlarms.filter((alarm) => !pendingDeletes.has(alarm.id));
    const guestFingerprint = getGuestStoreFingerprint(rawGuestState.store);
    const shouldMigrateGuestState =
      activeScope !== GUEST_STORAGE_SCOPE &&
      hasMigratableGuestStoreData(rawGuestState.store) &&
      guestMigrationState?.guestFingerprint !== guestFingerprint;
    const guestState = shouldMigrateGuestState
      ? rawGuestState
      : {
          store: createDefaultStore(),
          runtimeStore: createDefaultRuntimeStore(),
        };
    const mergedAlarmState = mergeAlarmDefinitions(
      remoteAlarms,
      localState.store.alarms,
      guestState.store.alarms,
      new Set(nextRuntimeStore.uploadedAlarmIds)
    );
    const knownAlarmIds = new Set(mergedAlarmState.alarms.map((alarm) => alarm.id));
    nextRuntimeStore = mergeRuntimeStoresForMergedAlarms(
      nextRuntimeStore,
      guestState.runtimeStore,
      mergedAlarmState.alarmIdMap,
      knownAlarmIds,
      mergedAlarmState.dirtyAlarmIds
    );
    nextRuntimeStore = { ...nextRuntimeStore, uploadedAlarmIds: remoteAlarms.map((alarm) => alarm.id) };

    if (mergedAlarmState.dirtyAlarmIds.size > 0) {
      try {
        const uploadedAlarms = await upsertMyRemoteAlarms(
          mergedAlarmState.alarms
            .filter((alarm) => mergedAlarmState.dirtyAlarmIds.has(alarm.id))
            .map(stripAlarmRuntimeMetadata)
        );
        nextRuntimeStore = markAlarmsUploaded(
          nextRuntimeStore,
          uploadedAlarms.map((alarm) => alarm.id)
        );
      } catch {
        // Keep merged local data visible and mark account-scope writes as unsynced for retry.
      }
    }

    const progressState = mergeProgressHistories(
      localState.store,
      guestState.store,
      remoteProgress,
      mergedAlarmState.alarmIdMap
    );
    const gracePassEvents = remoteGracePassEvents ?? [];
    const failureHistory = applyUsedGracePasses(progressState.failureHistory, gracePassEvents);
    const mergedStore = withStreakTotals({
      ...localState.store,
      alarms: sortAlarms(mergedAlarmState.alarms),
      lifetimeAlarmCreations: Math.max(
        localState.store.lifetimeAlarmCreations,
        guestState.store.lifetimeAlarmCreations,
        mergedAlarmState.alarms.length
      ),
      ...progressState,
      failureHistory,
      checkpointPresets: mergeCheckpointPresets(localState.store, guestState.store),
      ...mergeGracePassBanks([localState.store, guestState.store], failureHistory, gracePassEvents),
    });

    const reconciledState = await reconcileAlarmOutcomesAndSchedules(activeScope, mergedStore, nextRuntimeStore);
    const savedStore = await writeLocalAlarmState(activeScope, reconciledState.store, reconciledState.runtimeStore);

    if (remoteGracePassEvents) {
      // Anything that fails to upload is still missing next time, so it is tried again then.
      void uploadGracePassEvents(
        getUnsyncedGracePassEvents(reconciledState.store, remoteGracePassEvents)
      ).catch(() => null);
    }

    if (remoteProgress) {
      void uploadLateLogs(
        getUnsyncedLateLogs(savedStore.failureHistory, remoteProgress.failureHistory)
      ).catch(() => null);
    }

    if (shouldMigrateGuestState) {
      await migrateGuestAlarmEventQueueToScope(activeScope, mergedAlarmState.alarmIdMap);
      await enqueueRecentGuestHistoryForSync(guestState.store, reconciledState.store, mergedAlarmState.alarmIdMap);
      await writeGuestMigrationStateForScope(activeScope, {
        guestFingerprint,
        migratedAt: new Date().toISOString(),
      });
      void flushAlarmEventQueue();
    }

    return savedStore;
  } catch {
    const reconciledState = await reconcileAlarmOutcomesAndSchedules(activeScope, localState.store, nextRuntimeStore);
    return writeLocalAlarmState(activeScope, reconciledState.store, reconciledState.runtimeStore);
  }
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

function withoutReminders(runtimeStore: AlarmRuntimeStore, notificationIds: readonly string[]): AlarmRuntimeStore {
  return {
    ...runtimeStore,
    alarms: Object.fromEntries(
      Object.entries(runtimeStore.alarms).map(([alarmId, metadata]) => [
        alarmId,
        {
          ...metadata,
          notificationIds: metadata.notificationIds?.filter((id) => !notificationIds.includes(id)),
          notificationRegistrations: metadata.notificationRegistrations?.filter(
            (registration) => !notificationIds.includes(registration.identifier)
          ),
        },
      ])
    ),
  };
}

/** Drops reminders that were cancelled to make room for another checkpoint. */
export async function forgetReminders(notificationIds: readonly string[]) {
  const { scope, runtimeStore } = await readLocalAlarmState();
  await writeRuntimeStoreForScope(scope, withoutReminders(runtimeStore, notificationIds));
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
  hydratedAlarmStoreCache = {
    scope: activeScope,
    store: defaultStore,
    updatedAt: Date.now(),
  };

  await Promise.all([
    removeScopedStorageValueForScope(STORAGE_KEY, activeScope),
    removeScopedStorageValueForScope(RUNTIME_STORAGE_KEY, activeScope),
  ]);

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
  const { scope, store, runtimeStore } = await readLocalAlarmState();
  const linkedPresetKeys = new Set(
    store.alarms.map((alarm) => `${alarm.label.trim().toLowerCase()}::${alarm.expectedQrPayload}`)
  );
  const nextCheckpointPresets = store.checkpointPresets.filter((preset) =>
    linkedPresetKeys.has(`${preset.label.trim().toLowerCase()}::${preset.expectedQrPayload}`)
  );
  const removedCount = store.checkpointPresets.length - nextCheckpointPresets.length;

  if (removedCount > 0) {
    await writeLocalAlarmState(
      scope,
      {
        ...store,
        checkpointPresets: nextCheckpointPresets,
      },
      runtimeStore
    );
  }

  return {
    removedCount,
    remainingCount: nextCheckpointPresets.length,
  };
}

export async function getAlarmById(id: string) {
  const alarms = await getAlarms();
  return alarms.find((alarm) => alarm.id === id) ?? null;
}

export async function saveNewAlarm(alarm: Alarm) {
  const { scope, store, runtimeStore } = await readLocalAlarmState();
  const now = new Date().toISOString();
  const alarmToSave: Alarm = {
    ...alarm,
    clientId: alarm.clientId ?? alarm.id,
    updatedAt: alarm.updatedAt ?? now,
  };
  const isExistingCreation = store.alarms.some(
    (candidate) =>
      candidate.id === alarmToSave.id ||
      (candidate.clientId !== undefined && candidate.clientId === alarmToSave.clientId)
  );

  const nextStore: AlarmStore = {
    ...store,
    alarms: sortAlarms([
      stripAlarmRuntimeMetadata(alarmToSave),
      ...store.alarms.filter(
        (candidate) =>
          candidate.id !== alarmToSave.id &&
          (candidate.clientId === undefined || candidate.clientId !== alarmToSave.clientId)
      ),
    ]),
    lifetimeAlarmCreations: store.lifetimeAlarmCreations + (isExistingCreation ? 0 : 1),
    checkpointPresets: upsertCheckpointPreset(store.checkpointPresets, alarmToSave),
  };
  let nextRuntimeStore: AlarmRuntimeStore = {
    ...runtimeStore,
    alarms: {
      ...runtimeStore.alarms,
      [alarmToSave.id]: {
        isPracticeRun: alarmToSave.isPracticeRun,
        notificationIds: alarmToSave.notificationIds,
        notificationRegistrations: alarmToSave.notificationRegistrations,
        scheduledFor: alarmToSave.scheduledFor,
        notificationStrategyKey: alarmToSave.notificationStrategyKey,
      },
    },
    pendingUpserts: shouldSyncRemoteAlarms()
      ? [...new Set([...runtimeStore.pendingUpserts, alarmToSave.id])]
      : runtimeStore.pendingUpserts,
    pendingDeletes: runtimeStore.pendingDeletes.filter((candidate) => candidate !== alarmToSave.id),
  };

  await writeLocalAlarmState(scope, nextStore, nextRuntimeStore);

  if (shouldSyncRemoteAlarms()) {
    try {
      await upsertMyRemoteAlarms([stripAlarmRuntimeMetadata(alarmToSave)]);
      nextRuntimeStore = markAlarmsUploaded(nextRuntimeStore, [alarmToSave.id]);
      await writeRuntimeStoreForScope(scope, nextRuntimeStore);
    } catch {
      // Keep the checkpoint cached locally and retry its remote write later.
    }
  }

  return nextStore;
}

export async function updateAlarm(updatedAlarm: Alarm, retryOf?: FailureHistoryEntry) {
  const { scope, store, runtimeStore } = await readLocalAlarmState();
  const now = new Date().toISOString();
  const alarmToSave: Alarm = {
    ...updatedAlarm,
    clientId: updatedAlarm.clientId ?? updatedAlarm.id,
    updatedAt: now,
  };

  if (!alarmToSave.isActive) {
    void endCheckpointActivity(alarmToSave.id);
    const { cancelAlarmNotificationsForAlarmAsync } = await import('@/lib/notifications');
    await cancelAlarmNotificationsForAlarmAsync(
      alarmToSave.id,
      getKnownAlarmNotificationIds(alarmToSave, runtimeStore.alarms[alarmToSave.id])
    );
  }

  const nextStore: AlarmStore = {
    ...store,
    failureHistory: retryOf
      ? store.failureHistory.map((failure) =>
          getFailureHistoryKey(failure) === getFailureHistoryKey(retryOf)
            ? { ...failure, retryScheduledFor: alarmToSave.scheduledFor }
            : failure
        )
      : store.failureHistory,
    alarms: sortAlarms(
      store.alarms.map((alarm) =>
        alarm.id === alarmToSave.id ? stripAlarmRuntimeMetadata(alarmToSave) : alarm
      )
    ),
    checkpointPresets: upsertCheckpointPreset(store.checkpointPresets, alarmToSave),
  };
  let nextRuntimeStore: AlarmRuntimeStore = {
    ...runtimeStore,
    alarms: {
      ...runtimeStore.alarms,
      [alarmToSave.id]: {
        isPracticeRun: alarmToSave.isPracticeRun,
        notificationIds: alarmToSave.notificationIds,
        notificationRegistrations: alarmToSave.notificationRegistrations,
        scheduledFor: alarmToSave.scheduledFor,
        notificationStrategyKey: alarmToSave.notificationStrategyKey,
      },
    },
    pendingUpserts: shouldSyncRemoteAlarms()
      ? [...new Set([...runtimeStore.pendingUpserts, alarmToSave.id])]
      : runtimeStore.pendingUpserts,
    pendingDeletes: runtimeStore.pendingDeletes.filter((candidate) => candidate !== alarmToSave.id),
  };

  if (!alarmToSave.notificationIds?.length) {
    delete nextRuntimeStore.alarms[alarmToSave.id];
  }

  await writeLocalAlarmState(scope, nextStore, nextRuntimeStore);

  if (shouldSyncRemoteAlarms()) {
    try {
      await waitAtMost(
        upsertMyRemoteAlarms([stripAlarmRuntimeMetadata(alarmToSave)], nextRuntimeStore.uploadedAlarmIds),
        UPLOAD_WAIT_MS
      );
      nextRuntimeStore = markAlarmsUploaded(nextRuntimeStore, [alarmToSave.id]);
      await writeRuntimeStoreForScope(scope, nextRuntimeStore);
    } catch {
      // Keep the update queued for the next hydration pass.
    }
  }

  return alarmToSave;
}

export async function restartAlarmNow(alarmOrId: Alarm | string, retryOf?: FailureHistoryEntry) {
  const alarm = typeof alarmOrId === 'string' ? await getAlarmById(alarmOrId) : alarmOrId;

  if (!alarm) {
    return null;
  }

  const { cancelAlarmNotificationsForAlarmAsync } = await import('@/lib/notifications');
  await cancelAlarmNotificationsForAlarmAsync(alarm.id, getKnownAlarmNotificationIds(alarm));

  return updateAlarm({
    ...alarm,
    isActive: true,
    isPracticeRun: undefined,
    lastOutcome: undefined,
    notificationIds: undefined,
    notificationRegistrations: undefined,
    notificationStrategyKey: undefined,
    scheduledFor: new Date().toISOString(),
  }, retryOf);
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
  const { scope, store, runtimeStore } = await readLocalAlarmState();
  const alarm = store.alarms.find((candidate) => candidate.id === id);
  const runtimeMetadata = runtimeStore.alarms[id];
  const { cancelAlarmNotificationsForAlarmAsync } = await import('@/lib/notifications');

  void endCheckpointActivity(id);
  await cancelAlarmNotificationsForAlarmAsync(
    id,
    getKnownAlarmNotificationIds(alarm, runtimeMetadata)
  );

  const nextStore = withStreakTotals({
    ...store,
    alarms: store.alarms.filter((alarm) => alarm.id !== id),
  });
  let nextRuntimeStore: AlarmRuntimeStore = {
    ...runtimeStore,
    alarms: Object.fromEntries(
      Object.entries(runtimeStore.alarms).filter(([alarmId]) => alarmId !== id)
    ),
    pendingUpserts: runtimeStore.pendingUpserts.filter((candidate) => candidate !== id),
    uploadedAlarmIds: runtimeStore.uploadedAlarmIds.filter((candidate) => candidate !== id),
    pendingDeletes: shouldSyncRemoteAlarms()
      ? [...new Set([...runtimeStore.pendingDeletes, id])]
      : runtimeStore.pendingDeletes,
  };

  await writeLocalAlarmState(scope, nextStore, nextRuntimeStore);

  if (shouldSyncRemoteAlarms()) {
    try {
      await deleteMyRemoteAlarm(id);
      nextRuntimeStore = {
        ...nextRuntimeStore,
        pendingDeletes: nextRuntimeStore.pendingDeletes.filter((candidate) => candidate !== id),
      };
      await writeRuntimeStoreForScope(scope, nextRuntimeStore);
    } catch {
      // Keep the delete queued for future hydration.
    }
  }

  return nextStore;
}

async function registerReminders(alarm: Alarm): Promise<AlarmRuntimeMetadata> {
  const { scheduleAlarmNotificationAsync } = await import('@/lib/notifications');
  const scheduled = await scheduleAlarmNotificationAsync(alarm, { scheduledFor: alarm.scheduledFor });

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
  }
) {
  const { scope, store, runtimeStore } = await readLocalAlarmState();
  const alarm = store.alarms.find((candidate) => candidate.id === id) ?? null;

  if (!alarm) {
    return null;
  }

  if (options?.scheduledFor && alarm.scheduledFor !== options.scheduledFor) {
    return null;
  }

  if (!alarm.isActive) {
    return options?.scheduledFor ? null : alarm;
  }

  const resolution = resolveAlarmOutcomeInStore(store, alarm.id, outcome, {
    scheduledFor: options.scheduledFor,
    capturedAt: options.capturedAt,
    resolvedAt: options.capturedAt,
  });

  if (!resolution) {
    return null;
  }

  const updatedAlarm = resolution.alarm;
  const nextStore = resolution.store;
  let nextRuntimeStore: AlarmRuntimeStore = {
    ...runtimeStore,
    alarms: {
      ...runtimeStore.alarms,
      [updatedAlarm.id]: {
        isPracticeRun: updatedAlarm.isPracticeRun,
        notificationIds: updatedAlarm.notificationIds,
        notificationRegistrations: updatedAlarm.notificationRegistrations,
        scheduledFor: updatedAlarm.scheduledFor,
        notificationStrategyKey: updatedAlarm.notificationStrategyKey,
      },
    },
    pendingUpserts: shouldSyncRemoteAlarms()
      ? [...new Set([...runtimeStore.pendingUpserts, updatedAlarm.id])]
      : runtimeStore.pendingUpserts,
  };

  if (!updatedAlarm.notificationIds?.length) {
    delete nextRuntimeStore.alarms[updatedAlarm.id];
  }

  await writeLocalAlarmState(scope, nextStore, nextRuntimeStore);

  // This run may still have reminders to come: the one at its start after an
  // early check-in, or the last call. Nobody should be asked again.
  if (outcome === 'confirmed' && updatedAlarm.isActive && updatedAlarm.notificationIds?.length && !updatedAlarm.isPracticeRun) {
    const registered = await registerReminders(updatedAlarm).catch(() => null);

    if (registered) {
      // Read again: making room may have dropped another checkpoint's reminders.
      const { runtimeStore: latestRuntimeStore } = await readLocalAlarmState(scope);
      nextRuntimeStore = {
        ...latestRuntimeStore,
        alarms: { ...latestRuntimeStore.alarms, [updatedAlarm.id]: registered },
      };
      await writeRuntimeStoreForScope(scope, nextRuntimeStore);
    }
  }

  let upload: Promise<unknown> = Promise.resolve();

  if (shouldSyncRemoteAlarms()) {
    try {
      upload = upsertMyRemoteAlarms([stripAlarmRuntimeMetadata(updatedAlarm)], nextRuntimeStore.uploadedAlarmIds);
      await waitAtMost(upload, UPLOAD_WAIT_MS);
      nextRuntimeStore = markAlarmsUploaded(nextRuntimeStore, [updatedAlarm.id]);
      await writeRuntimeStoreForScope(scope, nextRuntimeStore);
    } catch {
      // Keep the remote alarm state dirty while the local alarm flow continues.
    }
  }

  if (resolution.eventRecord) {
    await enqueueAlarmEvent(resolution.eventRecord);
    // The account takes the result only once it has the checkpoint.
    void upload.catch(() => null).then(() => flushAlarmEventQueue());
  }

  return updatedAlarm;
}

/** Spend the banked Grace Pass to forgive this checkpoint's latest miss. Returns the new streak. */
export async function spendGracePassForMissedCheckpoint(alarmId: string) {
  const { scope, store, runtimeStore } = await readLocalAlarmState();
  const nextStore = spendGracePass(store, alarmId);

  if (!nextStore) {
    throw new Error('No Grace Pass is available for this miss.');
  }

  await writeLocalAlarmState(scope, nextStore, runtimeStore);

  if (shouldSyncRemoteAlarms()) {
    void uploadGracePassEvents(getUnsyncedGracePassEvents(nextStore, [])).catch(() => null);
  }

  return nextStore;
}

/**
 * Records that a missed checkpoint was done after its window closed, or removes that with `null`.
 * It stays a miss. Returns the miss as it was saved.
 */
export async function logMissLate(missed: FailureHistoryEntry, doneLateAt: Date | null) {
  const { scope, store, runtimeStore } = await readLocalAlarmState();
  const missKey = getFailureHistoryKey(missed);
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

  const savedEntry = setLateLog(entry, doneLateAt);
  savedLateLogs.set(missKey, savedEntry);
  await writeLocalAlarmState(scope, store, runtimeStore);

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
