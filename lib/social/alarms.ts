import { getSocialSessionForSync, getSupabaseClient } from '@/lib/social/client';
import { clearMyGracePassEvents } from '@/lib/social/grace-passes';
import { normalizeAttention } from '@/lib/attention-plan';
import { normalizeChecklistItems, normalizeCompletionMethod, normalizeProof } from '@/lib/checkpoint-completion';
import { normalizeUseCaseType } from '@/lib/checkpoint-templates';
import { normalizeNotificationSoundId } from '@/lib/notification-sounds';
import { normalizeStillUpMinutes } from '@/lib/still-up-plan';
import { getActiveStorageScope } from '@/lib/storage';
import { getDeviceTimezone, isValidTimezone, normalizeRepeat } from '@/lib/alarm-schedule';
import { AlarmDefinition, AlarmSocialSettings, RepeatSchedule } from '@/types/alarm';

type RemoteAlarmRow = {
  id: string;
  user_id: string;
  label: string;
  expected_qr_payload: string;
  hour: number;
  minute: number;
  use_case_type: string;
  place_object?: string | null;
  notes?: string | null;
  completion_method?: string | null;
  proof_code_type?: string | null;
  checklist_items?: unknown;
  sound_id?: string | null;
  attention?: string | null;
  still_up_minutes?: number | null;
  proof_method?: string | null;
  proof_tag_id?: string | null;
  repeat_schedule: RepeatSchedule;
  repeat_days?: number[] | null;
  timezone?: string | null;
  schedule_revision?: number | null;
  grace_period_seconds: number;
  is_active: boolean;
  scheduled_for?: string | null;
  last_outcome?: 'confirmed' | 'missed' | null;
  social_settings?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getTrimmedString(value: unknown) {
  return typeof value === 'string' ? value.trim() : undefined;
}

function mapSocialSettings(value: unknown): AlarmSocialSettings | undefined {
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

function mapRemoteAlarmRow(row: RemoteAlarmRow): AlarmDefinition {
  const completionMethod = normalizeCompletionMethod(row.completion_method, row.expected_qr_payload ?? '');

  return {
    id: row.id,
    clientId: row.id,
    hour: row.hour,
    minute: row.minute,
    label: row.label,
    useCaseType: normalizeUseCaseType(row.use_case_type),
    placeObject: row.place_object ?? undefined,
    notes: row.notes ?? undefined,
    completionMethod,
    expectedQrPayload: completionMethod === 'scan' ? row.expected_qr_payload : '',
    proofCodeType:
      completionMethod === 'scan' && (row.proof_code_type === 'qr' || row.proof_code_type === 'barcode')
        ? row.proof_code_type
        : undefined,
    checklistItems: normalizeChecklistItems(row.checklist_items),
    soundId: normalizeNotificationSoundId(row.sound_id),
    attention: normalizeAttention(row.attention),
    stillUpMinutes: normalizeStillUpMinutes(row.still_up_minutes),
    ...normalizeProof(row.proof_method, row.proof_tag_id),
    ...normalizeRepeat(row.repeat_schedule, row.repeat_days),
    timezone: row.timezone && isValidTimezone(row.timezone) ? row.timezone : getDeviceTimezone(),
    scheduleRevision: Math.max(1, Math.trunc(row.schedule_revision ?? 1)),
    gracePeriodSeconds: row.grace_period_seconds,
    isActive: row.is_active,
    createdAt: row.created_at,
    // Postgres writes `+00:00` where the phone writes `Z`. In one spelling, a load changes nothing by itself.
    scheduledFor: row.scheduled_for ? new Date(row.scheduled_for).toISOString() : undefined,
    socialSettings: mapSocialSettings(row.social_settings),
    lastOutcome: row.last_outcome ?? undefined,
    updatedAt: row.updated_at,
  };
}

function mapAlarmDefinitionForWrite(alarm: AlarmDefinition, userId: string) {
  return {
    id: alarm.id,
    user_id: userId,
    label: alarm.label,
    expected_qr_payload: alarm.completionMethod === 'scan' ? alarm.expectedQrPayload : '',
    completion_method: alarm.completionMethod,
    proof_code_type: alarm.completionMethod === 'scan' ? alarm.proofCodeType ?? null : null,
    checklist_items: alarm.checklistItems ?? [],
    sound_id: alarm.soundId ?? null,
    // Left out when unset: this phone may not have seen a choice made on another one.
    ...(alarm.attention ? { attention: alarm.attention } : {}),
    // 0 is a choice too.
    ...(alarm.stillUpMinutes === undefined ? {} : { still_up_minutes: alarm.stillUpMinutes }),
    ...(alarm.proofMethod ? { proof_method: alarm.proofMethod, proof_tag_id: alarm.proofTagId ?? null } : {}),
    place_object: alarm.placeObject ?? null,
    notes: alarm.notes ?? null,
    hour: alarm.hour,
    minute: alarm.minute,
    use_case_type: alarm.useCaseType,
    repeat_schedule: alarm.repeatSchedule,
    repeat_days: alarm.repeatSchedule === 'custom' ? alarm.repeatDays ?? [] : null,
    timezone: alarm.timezone,
    schedule_revision: alarm.scheduleRevision,
    grace_period_seconds: alarm.gracePeriodSeconds,
    is_active: alarm.isActive,
    scheduled_for: alarm.scheduledFor ?? null,
    last_outcome: alarm.lastOutcome ?? null,
    social_settings: alarm.socialSettings ?? {},
    created_at: alarm.createdAt,
  };
}

let lastWrite: Promise<unknown> = Promise.resolve();

/** One after another, so an older upload that nobody waited for cannot arrive last. */
function writeInOrder<T>(write: () => Promise<T>) {
  const nextWrite = lastWrite.then(write);
  lastWrite = nextWrite.catch(() => null);
  return nextWrite;
}

async function getRequiredAlarmSyncContext() {
  const client = getSupabaseClient();
  const session = await getSocialSessionForSync();

  if (!client || !session?.user) {
    throw new Error('Sign in to sync account checkpoints.');
  }

  return {
    client,
    user: session.user,
  };
}

export async function listMyRemoteAlarms() {
  const { client, user } = await getRequiredAlarmSyncContext();
  const { data, error } = await client
    .from('user_alarms')
    .select(
      'id, user_id, label, expected_qr_payload, completion_method, proof_code_type, checklist_items, sound_id, attention, still_up_minutes, proof_method, proof_tag_id, place_object, notes, hour, minute, use_case_type, repeat_schedule, repeat_days, timezone, schedule_revision, grace_period_seconds, is_active, scheduled_for, last_outcome, social_settings, created_at, updated_at'
    )
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    // Every sync reads this again, and a check-in waits for it: three more tries take 7 seconds.
    .retry(false);

  if (error) {
    throw error;
  }

  return ((data ?? []) as RemoteAlarmRow[]).map(mapRemoteAlarmRow);
}

/**
 * Upload checkpoints. Any listed in `uploadedAlarmIds` were on the account before, so if the account
 * no longer has them they were deleted on another phone and are skipped rather than created again.
 */
export async function upsertMyRemoteAlarms(
  alarmsToUpload: AlarmDefinition[],
  uploadedAlarmIds: readonly string[] = []
) {
  const ownerId = await getActiveStorageScope();
  return writeInOrder(() => uploadAlarms(ownerId, alarmsToUpload, uploadedAlarmIds));
}

async function uploadAlarms(
  ownerId: string,
  alarmsToUpload: AlarmDefinition[],
  uploadedAlarmIds: readonly string[]
) {
  if (alarmsToUpload.length === 0) {
    return [] as AlarmDefinition[];
  }

  const { client, user } = await getRequiredAlarmSyncContext();

  if (user.id !== ownerId) {
    throw new Error('These checkpoints belong to another account.');
  }

  const knownIds = alarmsToUpload.map((alarm) => alarm.id).filter((id) => uploadedAlarmIds.includes(id));
  let alarms = alarmsToUpload;

  if (knownIds.length > 0) {
    const { data: existingRows, error: existingError } = await client
      .from('user_alarms')
      .select('id')
      .eq('user_id', user.id)
      .in('id', knownIds)
      .retry(false);

    if (existingError) {
      throw existingError;
    }

    const existingIds = new Set(((existingRows ?? []) as { id: string }[]).map((row) => row.id));
    alarms = alarmsToUpload.filter((alarm) => !knownIds.includes(alarm.id) || existingIds.has(alarm.id));
  }

  if (alarms.length === 0) {
    return [] as AlarmDefinition[];
  }

  const { data, error } = await client
    .from('user_alarms')
    .upsert(
      alarms.map((alarm) => mapAlarmDefinitionForWrite(alarm, user.id)),
      {
        onConflict: 'user_id,id',
      }
    )
    .select(
      'id, user_id, label, expected_qr_payload, completion_method, proof_code_type, checklist_items, sound_id, attention, still_up_minutes, proof_method, proof_tag_id, place_object, notes, hour, minute, use_case_type, repeat_schedule, repeat_days, timezone, schedule_revision, grace_period_seconds, is_active, scheduled_for, last_outcome, social_settings, created_at, updated_at'
    );

  if (error) {
    throw error;
  }

  return ((data ?? []) as RemoteAlarmRow[]).map(mapRemoteAlarmRow);
}

export async function deleteMyRemoteAlarm(alarmId: string) {
  const { client, user } = await getRequiredAlarmSyncContext();
  const { error } = await writeInOrder(async () =>
    client.from('user_alarms').delete().eq('user_id', user.id).eq('id', alarmId)
  );

  if (error) {
    throw error;
  }
}

export async function clearMyRemoteAlarms() {
  const { client, user } = await getRequiredAlarmSyncContext();
  const { error } = await writeInOrder(async () => client.from('user_alarms').delete().eq('user_id', user.id));

  if (error) {
    throw error;
  }
}

export async function clearMyRemoteCheckpointData() {
  const { client, user } = await getRequiredAlarmSyncContext();
  const { error: historyError } = await client.from('alarm_events').delete().eq('user_id', user.id);

  if (historyError) {
    throw historyError;
  }

  await clearMyGracePassEvents();

  const { error: alarmsError } = await writeInOrder(async () =>
    client.from('user_alarms').delete().eq('user_id', user.id)
  );

  if (alarmsError) {
    throw alarmsError;
  }
}
