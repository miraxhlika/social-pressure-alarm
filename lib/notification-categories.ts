export const NOTIFICATION_CATEGORY_IDS = {
  CHECKPOINT_SCAN: 'checkpoint-scan',
  CHECKPOINT_CHECKLIST: 'checkpoint-checklist',
  CHECKPOINT_CONFIRM: 'checkpoint-confirm',
  WEEKLY_REVIEW: 'weekly-review',
} as const;

export type NotificationCategoryId =
  (typeof NOTIFICATION_CATEGORY_IDS)[keyof typeof NOTIFICATION_CATEGORY_IDS];

export const NOTIFICATION_ACTION_IDS = {
  OPEN_SCANNER: 'open-scanner',
  SNOOZE_5M: 'snooze-5m',
  OPEN_CHECKLIST: 'open-checklist',
  OPEN_CHECK_IN: 'open-check-in',
  VIEW_PROGRESS: 'view-progress',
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
    identifier: NOTIFICATION_CATEGORY_IDS.WEEKLY_REVIEW,
    actions: [
      {
        identifier: NOTIFICATION_ACTION_IDS.VIEW_PROGRESS,
        buttonTitle: 'View progress',
        options: { opensAppToForeground: true },
      },
    ],
  },
] as const;

export type CheckpointCategoryAlarmInput = {
  completionMethod?: 'confirm' | 'scan';
  checklistItems?: readonly { id: string; label: string }[];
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

  return NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CONFIRM;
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

export type NotificationResponseIntent =
  | { type: 'open-ringing'; alarmId: string; autoOpenScanner: boolean }
  | { type: 'snooze-alarm'; alarmId: string; requestedMinutes: number }
  | { type: 'open-circles' }
  | { type: 'open-history' }
  | { type: 'ignore' };

export function resolveNotificationResponseIntent(input: {
  actionIdentifier?: string | null;
  alarmId?: string | null;
  kind?: unknown;
}): NotificationResponseIntent {
  const actionId = typeof input.actionIdentifier === 'string' ? input.actionIdentifier : undefined;
  const alarmId =
    typeof input.alarmId === 'string' && input.alarmId.trim().length > 0
      ? input.alarmId.trim()
      : null;

  if (actionId === NOTIFICATION_ACTION_IDS.VIEW_PROGRESS) {
    return { type: 'open-history' };
  }

  if (alarmId) {
    if (actionId === NOTIFICATION_ACTION_IDS.SNOOZE_5M) {
      return { type: 'snooze-alarm', alarmId, requestedMinutes: 5 };
    }

    if (actionId === NOTIFICATION_ACTION_IDS.OPEN_SCANNER) {
      return { type: 'open-ringing', alarmId, autoOpenScanner: true };
    }

    return { type: 'open-ringing', alarmId, autoOpenScanner: false };
  }

  // Every circle push is sent with a `circle-…` kind: missed, corrected, nudge, cheer.
  if (typeof input.kind === 'string' && input.kind.startsWith('circle-')) {
    return { type: 'open-circles' };
  }

  if (input.kind === 'weekly-review') {
    return { type: 'open-history' };
  }

  return { type: 'ignore' };
}
