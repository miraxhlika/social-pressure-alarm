import {
  getCompletionMethodLabel,
  getProof,
  getProofFields,
  normalizeChecklistItems,
  normalizeCompletionMethod,
  normalizeProof,
  normalizeSharedCompletionDetails,
} from './checkpoint-completion';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('legacy alarms with a saved code stay scan checkpoints', () => {
  assertEquals(normalizeCompletionMethod(undefined, 'QR-123'), 'scan');
  assertEquals(normalizeCompletionMethod(undefined, ''), 'confirm');
});

Deno.test('scan without a code falls back to confirm', () => {
  assertEquals(normalizeCompletionMethod('scan', '  '), 'confirm');
  assertEquals(normalizeCompletionMethod('scan', 'QR-123'), 'scan');
  assertEquals(normalizeCompletionMethod('confirm', 'QR-123'), 'confirm');
  assertEquals(normalizeCompletionMethod('photo', ''), 'confirm');
});

Deno.test('checklist items are trimmed, deduped, and capped', () => {
  const items = normalizeChecklistItems([
    { id: 'a', label: '  Keys ' },
    { id: 'a', label: 'Wallet' },
    { id: 'b', label: '   ' },
    { id: 'c', label: 'x'.repeat(80) },
    { id: 'd', label: 'Phone' },
    { id: 'e', label: 'Badge' },
    { id: 'f', label: 'Water' },
    { id: 'g', label: 'Snack' },
    { id: 'h', label: 'Umbrella' },
  ]);

  if (!items) {
    throw new Error('Expected checklist items');
  }

  assertEquals(items.length, 6);
  assertEquals(items[0], { id: 'a', label: 'Keys' });
  assertEquals(items[1].label, 'Wallet');
  assertEquals(items[1].id !== 'a', true);
  assertEquals(items[2].label.length, 60);
  assertEquals(new Set(items.map((item) => item.id)).size, 6);
});

Deno.test('empty or invalid checklists normalize to undefined', () => {
  assertEquals(normalizeChecklistItems(undefined), undefined);
  assertEquals(normalizeChecklistItems([]), undefined);
  assertEquals(normalizeChecklistItems([{ id: 'a', label: '' }, 'Keys']), undefined);
});

Deno.test('shared completion details only expose method and count', () => {
  assertEquals(
    normalizeSharedCompletionDetails({ completionMethod: 'confirm', checklistItemCount: 3, labels: ['Keys'] }),
    { completionMethod: 'confirm', checklistItemCount: 3 }
  );
  assertEquals(normalizeSharedCompletionDetails({ completionMethod: 'nope', checklistItemCount: -1 }), {
    completionMethod: undefined,
    checklistItemCount: 0,
  });
  assertEquals(getCompletionMethodLabel(undefined), 'Code scanned');
  assertEquals(getCompletionMethodLabel('confirm'), 'Confirmed by you');
});

const TAG = `tag1:${'a1'.repeat(32)}`;

Deno.test('one place decides how a checkpoint is finished', () => {
  assertEquals(getProof({ completionMethod: 'confirm' }), 'confirm');
  assertEquals(getProof({ completionMethod: 'confirm', proofMethod: 'confirm' }), 'confirm');
  assertEquals(getProof({ completionMethod: 'confirm', proofMethod: 'walk' }), 'walk');
  assertEquals(getProof({ completionMethod: 'confirm', proofMethod: 'tag', proofTagId: TAG }), 'tag');
  // Nobody could ever tap a tag that isn't known.
  assertEquals(getProof({ completionMethod: 'confirm', proofMethod: 'tag' }), 'confirm');
  // An older version switched this one to a code and left the walk behind.
  assertEquals(getProof({ completionMethod: 'scan', proofMethod: 'walk' }), 'scan');
});

Deno.test('walking and tags are saved so that an older version can still check in', () => {
  assertEquals(getProofFields('walk'), { completionMethod: 'confirm', proofMethod: 'walk' });
  assertEquals(getProofFields('tag', TAG), { completionMethod: 'confirm', proofMethod: 'tag', proofTagId: TAG });
  // A plain confirm is written down too, or a copy without it would bring the walk back.
  assertEquals(getProofFields('confirm', TAG), { completionMethod: 'confirm', proofMethod: 'confirm' });
  assertEquals(getProofFields('scan', TAG), { completionMethod: 'scan', proofMethod: 'confirm' });
});

Deno.test('damaged proof fields are dropped', () => {
  assertEquals(normalizeProof('jump', TAG), {});
  assertEquals(normalizeProof('tag', '04A2B91C'), {});
  assertEquals(normalizeProof('walk', TAG), { proofMethod: 'walk' });
});

Deno.test('history says what was really done', () => {
  assertEquals(getCompletionMethodLabel('confirm', 'walk'), 'Walked 30 steps');
  assertEquals(getCompletionMethodLabel('confirm', 'tag'), 'Tag tapped');
  // A walk that fell back to the button.
  assertEquals(getCompletionMethodLabel('confirm'), 'Confirmed by you');
  assertEquals(normalizeSharedCompletionDetails({ completionMethod: 'confirm', proofMethod: 'walk' }).proofMethod, 'walk');
  assertEquals(normalizeSharedCompletionDetails({ proofMethod: 'confirm' }).proofMethod, undefined);
});
