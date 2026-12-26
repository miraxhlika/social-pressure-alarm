import {
  CHECKPOINT_TEMPLATES,
  CheckpointNotificationCopySource,
  getCheckpointLiveCopy,
  getCheckpointNotificationCopy,
  getCheckpointReadinessNotificationCopy,
  getDefaultProof,
  getEnteredPlace,
  getUnscannedPrompt,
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
    'Get out of bed and scan the QR code at Bathroom sink. You have 10 min.'
  );
  assertEquals(
    getCheckpointNotificationCopy(makeSource(), 300).body,
    'Scan the QR code at Bathroom sink now. Snoozing does not count.'
  );
  assertEquals(
    getCheckpointReadinessNotificationCopy(makeSource()).body,
    'You’ll scan the QR code at Bathroom sink. Make sure it’s in place tonight.'
  );
});

Deno.test('a checkpoint without its own place names the code instead', () => {
  const expected = 'Get out of bed and scan your “Wake up” QR code. You have 10 min.';

  // Setup saves the name as the place when the field is left empty.
  assertEquals(getCheckpointNotificationCopy(makeSource({ placeObject: ' wake up ' })).body, expected);
  assertEquals(getCheckpointNotificationCopy(makeSource({ placeObject: undefined })).body, expected);
});

Deno.test('checkpoints keep their name in the title', () => {
  const source = makeSource({ useCaseType: 'custom', label: 'Vitamins', placeObject: 'Kitchen shelf' });

  assertEquals(getCheckpointNotificationCopy(source), {
    title: 'Time to check in: Vitamins',
    body: 'Go and scan the QR code at Kitchen shelf. You have 10 min.',
  });
  assertEquals(getCheckpointNotificationCopy({ ...source, proofCodeType: 'barcode' }, 120), {
    title: '2 min left: Vitamins',
    body: 'Scan the barcode at Kitchen shelf now. Snoozing does not count.',
  });
});

Deno.test('live copy names the place and the kind of code', () => {
  assertEquals(
    getCheckpointLiveCopy(makeSource()).description,
    'Get out of bed and scan the QR code at Bathroom sink.'
  );

  const barcode = getCheckpointLiveCopy(makeSource({ proofCodeType: 'barcode' }));
  assertEquals(barcode.description, 'Get out of bed and scan the barcode at Bathroom sink.');
  assertEquals(
    barcode.permissionDescription,
    'You need the camera to scan the barcode at Bathroom sink. Without it, this checkpoint can’t be cleared.'
  );
});

Deno.test('older checkpoints without a code type are recognised by their payload', () => {
  const copy = getCheckpointLiveCopy(
    makeSource({ proofCodeType: undefined, expectedQrPayload: '5901234123457' })
  );
  assertEquals(copy.description, 'Get out of bed and scan the barcode at Bathroom sink.');
});

Deno.test('only wake-ups ask for more than a button, and none needs a code where steps can be counted', () => {
  const getProofs = (canWalk: boolean) =>
    CHECKPOINT_TEMPLATES.map((template) => getDefaultProof(template.id, { canWalk })).filter(
      (proof) => proof !== 'confirm'
    );

  assertEquals(getProofs(true), ['walk']);
  assertEquals(getProofs(false), ['scan']);
});

Deno.test('walking and tags say what to do', () => {
  const walk = makeSource({ completionMethod: 'confirm', proofMethod: 'walk' });
  assertEquals(
    getCheckpointNotificationCopy(walk).body,
    'Get out of bed and walk 30 steps with your phone. You have 10 min.'
  );
  assertEquals(getCheckpointReadinessNotificationCopy(walk).body.includes('30 steps'), true);

  const tag = makeSource({ completionMethod: 'confirm', proofMethod: 'tag', proofTagId: 'tag1:a1' });
  assertEquals(
    getCheckpointNotificationCopy(tag, 60).body,
    'Get out of bed and tap your phone on the tag at Bathroom sink. Snoozing does not count.'
  );
  assertEquals(
    getUnscannedPrompt({ ...tag, useCaseType: 'custom', placeObject: 'Wake up' }),
    'Go and tap your phone on your tag.'
  );
});

Deno.test('confirm reminders are unchanged', () => {
  assertEquals(getCheckpointNotificationCopy(makeSource({ completionMethod: 'confirm' })), {
    title: 'Time to check in: Wake up',
    body: 'Get out of bed and onto your feet, then check in. You have 10 min.',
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
  // So does one with a tag. Walking goes nowhere in particular.
  const tag = { ...confirm, proofMethod: 'tag', proofTagId: 'tag1:a1', placeObject: 'Bathroom sink' } as const;
  assertEquals(getEnteredPlace(tag), 'Bathroom sink');
  assertEquals(getEnteredPlace({ ...confirm, proofMethod: 'walk', placeObject: 'Bathroom sink' }), '');
});
