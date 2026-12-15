import {
  CHECKPOINT_TEMPLATES,
  CheckpointNotificationCopySource,
  getCheckpointLiveCopy,
  getCheckpointNotificationCopy,
  getCheckpointReadinessNotificationCopy,
  getEnteredPlace,
} from './checkpoint-templates';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function makeSource(overrides: Partial<CheckpointNotificationCopySource> = {}): CheckpointNotificationCopySource {
  return {
    useCaseType: 'wake_up',
    label: 'Wake up',
    placeObject: 'Bathroom sink',
    completionMethod: 'scan',
    proofCodeType: 'qr',
    gracePeriodSeconds: 600,
    ...overrides,
  };
}

Deno.test('scan reminders send people to the saved place', () => {
  assertEquals(
    getCheckpointNotificationCopy(makeSource()).body,
    'Open the app, stand up, get to Bathroom sink, and scan within 10 min.'
  );
  assertEquals(
    getCheckpointNotificationCopy(makeSource(), 300).body,
    'Open the app, get to Bathroom sink, and scan now.'
  );
  assertEquals(
    getCheckpointReadinessNotificationCopy(makeSource()).body,
    'Keep Bathroom sink ready tonight so the wake-up proof is clean in the morning.'
  );
});

Deno.test('a checkpoint without its own place names the code instead', () => {
  const expected = 'Open the app, stand up, get to your “Wake up” code, and scan within 10 min.';

  // Setup saves the name as the place when the field is left empty.
  assertEquals(getCheckpointNotificationCopy(makeSource({ placeObject: ' wake up ' })).body, expected);
  assertEquals(getCheckpointNotificationCopy(makeSource({ placeObject: undefined })).body, expected);
});

Deno.test('custom checkpoints keep their name in the title', () => {
  const source = makeSource({ useCaseType: 'custom', label: 'Vitamins', placeObject: 'Kitchen shelf' });

  assertEquals(getCheckpointNotificationCopy(source), {
    title: 'Checkpoint live: Vitamins',
    body: 'Get to Kitchen shelf and scan within 10 min.',
  });
  assertEquals(getCheckpointNotificationCopy({ ...source, proofCodeType: 'barcode' }, 120), {
    title: '2 min left: Vitamins',
    body: 'Reach Kitchen shelf and scan the saved barcode now.',
  });
});

Deno.test('live copy names the place and the kind of code', () => {
  assertEquals(
    getCheckpointLiveCopy(makeSource()).description,
    'Stand up, get all the way to Bathroom sink, and scan the saved QR code.'
  );

  const barcode = getCheckpointLiveCopy(makeSource({ proofCodeType: 'barcode' }));
  assertEquals(barcode.description, 'Stand up, get all the way to Bathroom sink, and scan the saved barcode.');
  assertEquals(
    barcode.permissionDescription,
    'Allow camera access so you can scan the barcode for Bathroom sink and prove you are out of bed.'
  );
});

Deno.test('older checkpoints without a code type are recognised by their payload', () => {
  const copy = getCheckpointLiveCopy(
    makeSource({ proofCodeType: undefined, expectedQrPayload: '5901234123457' })
  );
  assertEquals(copy.description, 'Stand up, get all the way to Bathroom sink, and scan the saved barcode.');
});

Deno.test('only wake-ups suggest scanning first', () => {
  assertEquals(
    CHECKPOINT_TEMPLATES.filter((template) => template.defaultCompletionMethod === 'scan').map(
      (template) => template.id
    ),
    ['wake_up']
  );
});

Deno.test('confirm reminders are unchanged', () => {
  assertEquals(getCheckpointNotificationCopy(makeSource({ completionMethod: 'confirm' })), {
    title: 'Time to check in: Wake up',
    body: 'Get out of bed and onto your feet, then hold to confirm. You have 10 min.',
  });
});

Deno.test('only a place someone chose counts as their place', () => {
  const confirm = { useCaseType: 'wake_up', label: 'Wake up', completionMethod: 'confirm' } as const;

  assertEquals(getEnteredPlace({ ...confirm, placeObject: 'Bathroom sink' }), '');
  assertEquals(getEnteredPlace({ ...confirm, placeObject: ' Kitchen ' }), 'Kitchen');
  assertEquals(getEnteredPlace({ ...confirm, placeObject: 'wake up' }), '');
  assertEquals(getEnteredPlace({ ...confirm, placeObject: undefined }), '');
  // A scan checkpoint really does send people to the example place.
  assertEquals(getEnteredPlace({ ...confirm, completionMethod: 'scan', placeObject: 'Bathroom sink' }), 'Bathroom sink');
});
