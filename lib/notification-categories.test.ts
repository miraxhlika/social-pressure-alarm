import {
  NOTIFICATION_ACTION_IDS,
  NOTIFICATION_CATEGORY_DEFINITIONS,
  NOTIFICATION_CATEGORY_IDS,
  getCheckpointNotificationCategory,
  getCheckpointNotificationCategoryForKind,
  resolveNotificationResponseIntent,
} from './notification-categories.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('category selection maps scan, checklist, and confirm checkpoints cleanly', () => {
  assertEquals(
    getCheckpointNotificationCategory({ completionMethod: 'scan' }),
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_SCAN
  );
  assertEquals(
    getCheckpointNotificationCategory({ completionMethod: 'confirm' }),
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CONFIRM
  );
  assertEquals(
    getCheckpointNotificationCategory({
      completionMethod: 'scan',
      checklistItems: [{ id: '1', label: 'Keys' }],
    }),
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CHECKLIST
  );
  assertEquals(
    getCheckpointNotificationCategory({
      completionMethod: 'confirm',
      checklistItems: [{ id: '1', label: 'Water' }],
    }),
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CHECKLIST
  );
});

Deno.test('readiness reminders omit live check-in action categories', () => {
  assertEquals(
    getCheckpointNotificationCategoryForKind({ completionMethod: 'scan' }, 'primary'),
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_SCAN
  );
  assertEquals(
    getCheckpointNotificationCategoryForKind({ completionMethod: 'scan' }, 'urgency'),
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_SCAN
  );
  assertEquals(
    getCheckpointNotificationCategoryForKind({ completionMethod: 'scan' }, 'snooze'),
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_SCAN
  );
  assertEquals(
    getCheckpointNotificationCategoryForKind({ completionMethod: 'scan' }, 'readiness'),
    undefined
  );
});

Deno.test('every registered category opens the app cleanly with expected actions', () => {
  const categoryIds = NOTIFICATION_CATEGORY_DEFINITIONS.map((category) => category.identifier);
  assertEquals(categoryIds, [
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_SCAN,
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CHECKLIST,
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CONFIRM,
    NOTIFICATION_CATEGORY_IDS.WEEKLY_REVIEW,
  ]);

  const scanCategory = NOTIFICATION_CATEGORY_DEFINITIONS.find(
    (category) => category.identifier === NOTIFICATION_CATEGORY_IDS.CHECKPOINT_SCAN
  );
  assertEquals(
    scanCategory?.actions.map((action) => ({
      id: action.identifier,
      opensAppToForeground: action.options.opensAppToForeground,
    })),
    [
      { id: NOTIFICATION_ACTION_IDS.OPEN_SCANNER, opensAppToForeground: true },
      { id: NOTIFICATION_ACTION_IDS.SNOOZE_5M, opensAppToForeground: true },
    ]
  );
});

Deno.test('notification response intent handles custom actions and default taps', () => {
  assertEquals(
    resolveNotificationResponseIntent({
      actionIdentifier: NOTIFICATION_ACTION_IDS.OPEN_SCANNER,
      alarmId: 'alarm-1',
    }),
    { type: 'open-ringing', alarmId: 'alarm-1', autoOpenScanner: true }
  );

  assertEquals(
    resolveNotificationResponseIntent({
      actionIdentifier: NOTIFICATION_ACTION_IDS.SNOOZE_5M,
      alarmId: 'alarm-1',
    }),
    { type: 'snooze-alarm', alarmId: 'alarm-1', requestedMinutes: 5 }
  );

  assertEquals(
    resolveNotificationResponseIntent({
      actionIdentifier: NOTIFICATION_ACTION_IDS.OPEN_CHECKLIST,
      alarmId: 'alarm-2',
    }),
    { type: 'open-ringing', alarmId: 'alarm-2', autoOpenScanner: false }
  );

  assertEquals(
    resolveNotificationResponseIntent({
      actionIdentifier: NOTIFICATION_ACTION_IDS.OPEN_CHECK_IN,
      alarmId: 'alarm-3',
    }),
    { type: 'open-ringing', alarmId: 'alarm-3', autoOpenScanner: false }
  );

  assertEquals(
    resolveNotificationResponseIntent({
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
      alarmId: 'alarm-1',
    }),
    { type: 'open-ringing', alarmId: 'alarm-1', autoOpenScanner: false }
  );

  assertEquals(
    resolveNotificationResponseIntent({
      actionIdentifier: NOTIFICATION_ACTION_IDS.VIEW_PROGRESS,
      kind: 'weekly-review',
    }),
    { type: 'open-history' }
  );

  assertEquals(
    resolveNotificationResponseIntent({
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
      kind: 'weekly-review',
    }),
    { type: 'open-history' }
  );

  for (const kind of [
    'circle-missed-checkpoint',
    'circle-checkpoint-corrected',
    'circle-nudge',
    'circle-cheer',
  ]) {
    assertEquals(
      resolveNotificationResponseIntent({
        actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
        kind,
      }),
      { type: 'open-circles' }
    );
  }

  assertEquals(
    resolveNotificationResponseIntent({
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    }),
    { type: 'ignore' }
  );
});
