import {
  NOTIFICATION_ACTION_IDS,
  NOTIFICATION_CATEGORY_DEFINITIONS,
  NOTIFICATION_CATEGORY_IDS,
  getCheckpointInterruptionLevel,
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
    getCheckpointNotificationCategory({ completionMethod: 'confirm', useCaseType: 'medication' }),
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_DONE
  );
  // Waking up takes more than a tap from bed.
  assertEquals(
    getCheckpointNotificationCategory({ completionMethod: 'confirm', useCaseType: 'wake_up' }),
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

Deno.test('reminders tied to an open window get through Focus, evening nudges do not', () => {
  assertEquals(getCheckpointInterruptionLevel('primary'), 'timeSensitive');
  assertEquals(getCheckpointInterruptionLevel('urgency'), 'timeSensitive');
  assertEquals(getCheckpointInterruptionLevel('snooze'), 'timeSensitive');
  assertEquals(getCheckpointInterruptionLevel('readiness'), 'active');
});

Deno.test('the nudge button replies, and tapping the nudge itself opens Circles', () => {
  const nudge = { alarmEventId: 'event-1', kind: 'circle-nudge' };
  assertEquals(
    resolveNotificationResponseIntent({ ...nudge, actionIdentifier: NOTIFICATION_ACTION_IDS.REPLY_NUDGE }),
    { type: 'reply-nudge', alarmEventId: 'event-1' }
  );
  assertEquals(resolveNotificationResponseIntent(nudge), { type: 'open-circles' });
});

Deno.test('the app asks Apple for the Time Sensitive capability', async () => {
  const config = JSON.parse(await Deno.readTextFile(new URL('../app.json', import.meta.url)));
  assertEquals(
    config.expo.ios.entitlements['com.apple.developer.usernotifications.time-sensitive'],
    true
  );
});

Deno.test('every registered category opens the app cleanly with expected actions', () => {
  const categoryIds = NOTIFICATION_CATEGORY_DEFINITIONS.map((category) => category.identifier);
  assertEquals(categoryIds, [
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_SCAN,
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CHECKLIST,
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CONFIRM,
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_DONE,
    NOTIFICATION_CATEGORY_IDS.STILL_UP,
    NOTIFICATION_CATEGORY_IDS.WEEKLY_REVIEW,
    NOTIFICATION_CATEGORY_IDS.CIRCLE_NUDGE,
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

Deno.test('only Done and I’m up leave the app closed, and the native side knows its name', async () => {
  const backgroundActions = NOTIFICATION_CATEGORY_DEFINITIONS.flatMap((category) => category.actions)
    .filter((action) => !action.options.opensAppToForeground)
    .map((action) => action.identifier);
  assertEquals(backgroundActions, [NOTIFICATION_ACTION_IDS.MARK_DONE, NOTIFICATION_ACTION_IDS.IM_UP]);

  const swift = await Deno.readTextFile(
    new URL('../modules/checkpoint-done-taps/ios/CheckpointDoneTapsModule.swift', import.meta.url)
  );
  assertEquals(swift.includes(`markDoneActionIdentifier = "${NOTIFICATION_ACTION_IDS.MARK_DONE}"`), true);

  assertEquals(
    resolveNotificationResponseIntent({ actionIdentifier: NOTIFICATION_ACTION_IDS.MARK_DONE, alarmId: 'alarm-1' }),
    { type: 'mark-done', alarmId: 'alarm-1' }
  );
});

Deno.test('I’m up and a tap on the question both answer it, and neither opens a check-in', () => {
  for (const actionIdentifier of [NOTIFICATION_ACTION_IDS.IM_UP, 'expo.modules.notifications.actions.DEFAULT']) {
    assertEquals(
      resolveNotificationResponseIntent({ actionIdentifier, kind: 'still-up', stillUpRingId: 'ring-1' }),
      { type: 'still-up', ringId: 'ring-1' }
    );
  }
  assertEquals(resolveNotificationResponseIntent({ kind: 'still-up' }), { type: 'ignore' });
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

  for (const [fix, checkpointId] of [['alarms', 'wake'], ['camera', 'wake'], ['checkpoint', null]] as const) {
    assertEquals(
      resolveNotificationResponseIntent({
        actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
        kind: 'bedtime-check',
        fix,
        checkpointId,
      }),
      { type: 'open-fix', fix, checkpointId }
    );
  }

  assertEquals(
    resolveNotificationResponseIntent({
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    }),
    { type: 'ignore' }
  );
});

Deno.test('walking and tags open the app instead of offering Done', () => {
  const medication = { completionMethod: 'confirm', useCaseType: 'medication' } as const;
  assertEquals(
    getCheckpointNotificationCategory({ ...medication, proofMethod: 'walk' }),
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CONFIRM
  );
  assertEquals(
    getCheckpointNotificationCategory({ ...medication, proofMethod: 'tag', proofTagId: 'tag1:a1' }),
    NOTIFICATION_CATEGORY_IDS.CHECKPOINT_CONFIRM
  );
});
