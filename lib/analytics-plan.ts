import type { CompletionMethod, RepeatSchedule, UseCaseType } from '../types/alarm';

/**
 * Which usage events exist and what each may carry. No React Native imports so
 * Deno can test it. Events never hold names, notes, codes, places or ids of a
 * checkpoint, circle or account: `cleanAnalyticsPayload` drops anything that
 * isn't listed here, and the server refuses free text too.
 */

/** The oldest events go first once a phone has been offline for this many. */
export const MAX_QUEUED_EVENTS = 250;
/** `record_usage_events` refuses more than this at once. */
export const ANALYTICS_BATCH_SIZE = 50;

/** Every page someone passes before their first checkpoint is saved. */
export type SetupStep = 'welcome' | 'how' | 'permissions' | 'account' | 'routine' | 'schedule' | 'proof_code';

type CheckpointPayload = {
  useCaseType?: UseCaseType;
  repeatSchedule?: RepeatSchedule;
  gracePeriodSeconds?: number;
  completionMethod?: CompletionMethod;
  checklistItemCount?: number;
};

export type AnalyticsPayloadMap = {
  onboarding_started: {
    source: 'app_launch' | 'manual';
  };
  setup_step_viewed: {
    step: SetupStep;
  };
  onboarding_completed: {
    mode: 'local' | 'optional_sign_in';
    /** Only sent by versions whose setup asked about the camera. */
    cameraPermission?: 'granted' | 'denied' | 'undetermined';
    notificationPermission: 'granted' | 'provisional' | 'denied' | 'undetermined';
  };
  use_case_selected: {
    source: 'create' | 'onboarding';
    useCaseType: UseCaseType;
  };
  demo_checkpoint_created: {
    useCaseType: UseCaseType;
  };
  demo_checkpoint_cleared: {
    useCaseType?: UseCaseType;
    timeToClearSeconds?: number;
  };
  recurring_checkpoint_saved: CheckpointPayload & {
    creationCountBeforeSave: number;
    source: 'new' | 'reuse';
    socialMode: 'private' | 'circle';
  };
  checkpoint_cleared: CheckpointPayload & {
    timeToClearSeconds?: number;
  };
  checkpoint_snoozed: CheckpointPayload & {
    snoozeMinutes: number;
  };
  checkpoint_missed: CheckpointPayload & {
    failureCount: number;
  };
  first_miss: CheckpointPayload;
  miss_recovery_action: CheckpointPayload & {
    /** Older versions also send `grace_pass`, which is retired. */
    action: 'reschedule' | 'edit' | 'retry' | 'log_late';
  };
  invite_sent: Record<string, never>;
  invite_accepted: Record<string, never>;
};

export type AnalyticsEventName = keyof AnalyticsPayloadMap;

export type AnalyticsValue = string | number | boolean;

export type AnalyticsEvent = {
  id: string;
  name: AnalyticsEventName;
  occurredAt: string;
  payload: Record<string, AnalyticsValue>;
};

const CHECKPOINT_FIELDS = [
  'useCaseType',
  'repeatSchedule',
  'gracePeriodSeconds',
  'completionMethod',
  'checklistItemCount',
] as const;

/** The only fields that leave the phone. */
export const ANALYTICS_EVENT_FIELDS: {
  [TName in AnalyticsEventName]: readonly (keyof AnalyticsPayloadMap[TName] & string)[];
} = {
  onboarding_started: ['source'],
  setup_step_viewed: ['step'],
  onboarding_completed: ['mode', 'cameraPermission', 'notificationPermission'],
  use_case_selected: ['source', 'useCaseType'],
  demo_checkpoint_created: ['useCaseType'],
  demo_checkpoint_cleared: ['useCaseType', 'timeToClearSeconds'],
  recurring_checkpoint_saved: [...CHECKPOINT_FIELDS, 'creationCountBeforeSave', 'source', 'socialMode'],
  checkpoint_cleared: [...CHECKPOINT_FIELDS, 'timeToClearSeconds'],
  checkpoint_snoozed: [...CHECKPOINT_FIELDS, 'snoozeMinutes'],
  checkpoint_missed: [...CHECKPOINT_FIELDS, 'failureCount'],
  first_miss: CHECKPOINT_FIELDS,
  miss_recovery_action: [...CHECKPOINT_FIELDS, 'action'],
  invite_sent: [],
  invite_accepted: [],
};

/** A fixed choice such as `wake_up`. Anything a person typed would rarely fit, and the server checks it too. */
export const ANALYTICS_CHOICE_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isAnalyticsEventName(value: unknown): value is AnalyticsEventName {
  return typeof value === 'string' && Object.hasOwn(ANALYTICS_EVENT_FIELDS, value);
}

export function cleanAnalyticsPayload(name: AnalyticsEventName, payload: unknown): Record<string, AnalyticsValue> {
  const cleaned: Record<string, AnalyticsValue> = {};

  if (!isRecord(payload)) {
    return cleaned;
  }

  for (const field of ANALYTICS_EVENT_FIELDS[name] as readonly string[]) {
    const value = payload[field];

    // Taking medicine says something about someone's health, so it isn't reported.
    if (value === 'medication') {
      cleaned[field] = 'not_reported';
    } else if (typeof value === 'string' && ANALYTICS_CHOICE_PATTERN.test(value)) {
      cleaned[field] = value;
    } else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
      cleaned[field] = value;
    }
  }

  return cleaned;
}

export function parseAnalyticsQueue(rawValue: string | null): AnalyticsEvent[] {
  if (!rawValue) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(rawValue);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.flatMap((value): AnalyticsEvent[] =>
      isRecord(value) &&
      isAnalyticsEventName(value.name) &&
      typeof value.id === 'string' &&
      typeof value.occurredAt === 'string'
        ? [
            {
              id: value.id,
              name: value.name,
              occurredAt: value.occurredAt,
              payload: cleanAnalyticsPayload(value.name, value.payload),
            },
          ]
        : []
    );
  } catch {
    return [];
  }
}

/** Oldest first, so the queue is sent in the order things happened. */
export function addToAnalyticsQueue(queue: AnalyticsEvent[], event: AnalyticsEvent) {
  return [...queue, event].slice(-MAX_QUEUED_EVENTS);
}

export function removeFromAnalyticsQueue(queue: AnalyticsEvent[], settled: AnalyticsEvent[]) {
  const settledIds = new Set(settled.map((event) => event.id));
  return queue.filter((event) => !settledIds.has(event.id));
}
