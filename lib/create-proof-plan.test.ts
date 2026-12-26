import { buildSavedCodeId, getLinkModeLabel, getProofChoices, isRepeatScan } from './create-proof-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const PHONE = { canTapTag: true, savedProof: null, stepAccess: 'undetermined' } as const;

Deno.test('the way to finish that suits the routine comes first', () => {
  assertEquals(getProofChoices({ ...PHONE, useCaseType: 'wake_up' }), ['walk', 'scan', 'tag', 'confirm']);
  assertEquals(getProofChoices({ ...PHONE, useCaseType: 'medication' }), ['confirm', 'walk', 'scan', 'tag']);
});

Deno.test('what this phone can’t do is left out, unless the checkpoint already uses it', () => {
  const phone = { canTapTag: false, stepAccess: 'unavailable' } as const;
  assertEquals(getProofChoices({ ...phone, savedProof: null, useCaseType: 'wake_up' }), ['scan', 'confirm']);
  assertEquals(getProofChoices({ ...phone, savedProof: 'walk', useCaseType: 'wake_up' }), ['scan', 'walk', 'confirm']);
  assertEquals(getProofChoices({ ...phone, savedProof: 'tag', useCaseType: 'custom' }), ['confirm', 'scan', 'tag']);
});

Deno.test('the same code again within three seconds is one scan', () => {
  const scan = { payload: 'abc', purpose: 'link', scannedAt: 10_000 } as const;
  assertEquals(isRepeatScan(null, scan), false);
  assertEquals(isRepeatScan(scan, { ...scan, scannedAt: 12_999 }), true);
  assertEquals(isRepeatScan(scan, { ...scan, scannedAt: 13_000 }), false);
  assertEquals(isRepeatScan(scan, { ...scan, payload: 'def', scannedAt: 10_100 }), false);
  assertEquals(isRepeatScan(scan, { ...scan, purpose: 'test', scannedAt: 10_100 }), false);
});

Deno.test('a code has a short name that stays the same and hides what it holds', () => {
  assertEquals(buildSavedCodeId(''), 'CP-0000-0000-0000');
  assertEquals(buildSavedCodeId('a'), 'CP-0000-0061-0001');
  assertEquals(/^CP-[0-9A-F]{4}-[0-9A-F]{4}-001F$/.test(buildSavedCodeId('https://example.com/a-long-code')), true);
});

Deno.test('a code without a date says where it came from', () => {
  assertEquals(getLinkModeLabel('saved', 'qr'), 'Saved code');
  assertEquals(getLinkModeLabel('make', 'qr'), 'Made here');
  assertEquals(getLinkModeLabel('scan', 'qr'), 'Scanned QR');
  assertEquals(getLinkModeLabel('scan', 'barcode'), 'Scanned barcode');
});
