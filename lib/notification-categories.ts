import type { ProofMethod, UseCaseType } from '../types/alarm';
import { normalizeBedtimeFix, type BedtimeFix } from './bedtime-check-plan';
import { canFinishFromLockScreen } from './lock-screen-done-plan';
import { BEDTIME_CHECK_KIND } from './notification-identity';

export const NOTIFICATION_CATEGORY_IDS = {
  CHECKPOINT_SCAN: 'checkpoint-scan',
  CHECKPOINT_CHECKLIST: 'checkpoint-checklist',
  CHECKPOINT_CONFIRM: 'checkpoint-confirm',
  /** A confirm checkpoint that Done can clear without opening the app. */
  CHECKPOINT_DONE: 'checkpoint-done',
  /** "Are you still up?" after a check-in. Also read by StillUpAnswer.swift. */
  STILL_UP: 'still-up',
  WEEKLY_REVIEW: 'weekly-review',
  /** Sent with nudge pushes by the send-circle-alert function. */
  CIRCLE_NUDGE: 'circle-nudge',
} as const;

export type NotificationCategoryId =
  (typeof NOTIFICATION_CATEGORY_IDS)[keyof typeof NOTIFICATION_CATEGORY_IDS];

export const NOTIFICATION_ACTION_IDS = {
  OPEN_SCANNER: 'open-scanner',
  SNOOZE_5M: 'snooze-5m',
  OPEN_CHECKLIST: 'open-checklist',
  OPEN_CHECK_IN: 'open-check-in',
  /** Also read by CheckpointDoneTapsModule.swift. */
  MARK_DONE: 'mark-done',
  /** Also read by StillUpAnswer.swift. */
  IM_UP: 'im-up',
  VIEW_PROGRESS: 'view-progress',
  REPLY_NUDGE: 'reply-nudge',
} as const;

export type NotificationActionId =
  (typeof NOTIFICATION_ACTION_IDS)[keyof typeof NOTIFICATION_ACTION_IDS];

export type NotificationCategoryActionDefinition = {
  identifier: NotificationActionId;
  buttonTitle: string;
  options: {
    opensAppToForeground: boolean;
  };
};

export type NotificationCategoryDefinition = {
  identifier: NotificationCategoryId;
  actions: readonly NotificationCategoryActionDefinition[];
};

export const NOTIFICATION_CATEGORY_DEFINITIONS: readonly NotificationCategoryDefinition[] = [
  {
    identifier: NOTIFICATION_CATEGORY_IDS.CHECKPOINT_SCAN,
    actions: [
      {
        identifier: NOTIFICATION_ACTION_IDS.OPEN_SCANNER,
        buttonTitle: 'Open scanner',
        options: { opensAppToForeground: true },
      },
      {
        identifier: NOTIFICATION_ACTION_IDS.SNOOZE_5M,
        buttonTitle: 'Snooze 5m',
        options: { opensAppToForeground: true },
      },
    ],
  },
  {
    identifier: NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CHECKLIST,
    actions: [
      {
        identifier: NOTIFICATION_ACTION_IDS.OPEN_CHECKLIST,
        buttonTitle: 'Open checklist',
        options: { opensAppToForeground: true },
      },
    ],
  },
  {
    identifier: NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CONFIRM,
    actions: [
      {
        identifier: NOTIFICATION_ACTION_IDS.OPEN_CHECK_IN,
        buttonTitle: 'Open check-in',
        options: { opensAppToForeground: true },
      },
    ],
  },
  {
    identifier: NOTIFICATION_CATEGORY_IDS.CHECKPOINT_DONE,
    actions: [
      {
        identifier: NOTIFICATION_ACTION_IDS.MARK_DONE,
        buttonTitle: 'Done',
        options: { opensAppToForeground: false },
      },
      {
        identifier: NOTIFICATION_ACTION_IDS.OPEN_CHECK_IN,
        buttonTitle: 'Open check-in',
        options: { opensAppToForeground: true },
      },
    ],
  },
  {
    identifier: NOTIFICATION_CATEGORY_IDS.STILL_UP,
    actions: [
      {
        identifier: NOTIFICATION_ACTION_IDS.IM_UP,
        buttonTitle: 'I’m up',
        options: { opensAppToForeground: false },
      },
    ],
  },
  {
    identifier: NOTIFICATION_CATEGORY_IDS.WEEKLY_REVIEW,
    actions: [
      {
        identifier: NOTIFICATION_ACTION_IDS.VIEW_PROGRESS,
        buttonTitle: 'View progress',
        options: { opensAppToForeground: true },
      },
    ],
  },
  {
    identifier: NOTIFICATION_CATEGORY_IDS.CIRCLE_NUDGE,
    actions: [
      {
        identifier: NOTIFICATION_ACTION_IDS.REPLY_NUDGE,
        buttonTitle: 'Reply “I’m on it”',
        options: { opensAppToForeground: true },
      },
    ],
  },
] as const;

export type CheckpointCategoryAlarmInput = {
  completionMethod?: 'confirm' | 'scan';
  proofMethod?: ProofMethod;
  proofTagId?: string;
  checklistItems?: { id: string; label: string }[];
  useCaseType?: UseCaseType;
};

export function getCheckpointNotificationCategory(
  alarm: CheckpointCategoryAlarmInput
): NotificationCategoryId {
  if (alarm.checklistItems && alarm.checklistItems.length > 0) {
    return NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CHECKLIST;
  }

  if (alarm.completionMethod === 'scan') {
    return NOTIFICATION_CATEGORY_IDS.CHECKPOINT_SCAN;
  }

  return canFinishFromLockScreen(alarm)
    ? NOTIFICATION_CATEGORY_IDS.CHECKPOINT_DONE
    : NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CONFIRM;
}

export function getCheckpointNotificationCategoryForKind(
  alarm: CheckpointCategoryAlarmInput,
  kind: 'primary' | 'urgency' | 'readiness' | 'snooze'
): NotificationCategoryId | undefined {
  if (kind === 'readiness') {
    return undefined;
  }

  return getCheckpointNotificationCategory(alarm);
}

/**
 * Time Sensitive reminders get through Focus and the scheduled summary. Only the
 * ones tied to an open window ask for it; an evening nudge can wait.
 */
export function getCheckpointInterruptionLevel(
  kind: 'primary' | 'urgency' | 'readiness' | 'snooze'
): 'active' | 'timeSensitive' {
  return kind === 'readiness' ? 'active' : 'timeSensitive';
}

export type NotificationResponseIntent =
  | { type: 'open-ringing'; alarmId: string; autoOpenScanner: boolean }
  | { type: 'snooze-alarm'; alarmId: string; requestedMinutes: number }
  | { type: 'mark-done'; alarmId: string }
  /** Tapping the notification itself answers too. */
  | { type: 'still-up'; ringId: string }
  | { type: 'open-circles' }
  | { type: 'reply-nudge'; alarmEventId: string }
  | { type: 'open-history' }
  | { type: 'open-fix'; fix: BedtimeFix; checkpointId: string | null }
  | { type: 'ignore' };

export function resolveNotificationResponseIntent(input: {
  actionIdentifier?: string | null;
  alarmId?: string | null;
  alarmEventId?: unknown;
  checkpointId?: unknown;
  fix?: unknown;
  kind?: unknown;
  stillUpRingId?: unknown;
}): NotificationResponseIntent {
  const actionId = typeof input.actionIdentifier === 'string' ? input.actionIdentifier : undefined;
  const alarmId =
    typeof input.alarmId === 'string' && input.alarmId.trim().length > 0
      ? input.alarmId.trim()
      : null;

  if (actionId === NOTIFICATION_ACTION_IDS.VIEW_PROGRESS) {
    return { type: 'open-history' };
  }

  if (typeof input.stillUpRingId === 'string' && input.stillUpRingId.length > 0) {
    return { type: 'still-up', ringId: input.stillUpRingId };
  }

  if (alarmId) {
    if (actionId === NOTIFICATION_ACTION_IDS.SNOOZE_5M) {
      return { type: 'snooze-alarm', alarmId, requestedMinutes: 5 };
    }

    if (actionId === NOTIFICATION_ACTION_IDS.MARK_DONE) {
      return { type: 'mark-done', alarmId };
    }

    if (actionId === NOTIFICATION_ACTION_IDS.OPEN_SCANNER) {
      return { type: 'open-ringing', alarmId, autoOpenScanner: true };
    }

    return { type: 'open-ringing', alarmId, autoOpenScanner: false };
  }

  if (
    actionId === NOTIFICATION_ACTION_IDS.REPLY_NUDGE &&
    typeof input.alarmEventId === 'string' &&
    input.alarmEventId.length > 0
  ) {
    return { type: 'reply-nudge', alarmEventId: input.alarmEventId };
  }

  // Every circle push is sent with a `circle-…` kind: missed, corrected, nudge, nudge reply, cheer.
  if (typeof input.kind === 'string' && input.kind.startsWith('circle-')) {
    return { type: 'open-circles' };
  }

  if (input.kind === 'weekly-review') {
    return { type: 'open-history' };
  }

  if (input.kind === BEDTIME_CHECK_KIND) {
    return {
      type: 'open-fix',
      fix: normalizeBedtimeFix(input.fix),
      checkpointId: typeof input.checkpointId === 'string' && input.checkpointId ? input.checkpointId : null,
    };
  }

  return { type: 'ignore' };
}
