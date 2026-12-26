import { buildAlarmSocialSettings, getSocialSettingsMode } from './create-sharing-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const SHARED = { selectedCircleId: 'c1', shareMisses: true, shareSuccesses: false, socialMode: 'circle' } as const;

Deno.test('nothing is shared until a circle and an outcome are both picked', () => {
  assertEquals(buildAlarmSocialSettings({ ...SHARED, socialMode: 'private' }), undefined);
  assertEquals(buildAlarmSocialSettings({ ...SHARED, selectedCircleId: null }), undefined);
  assertEquals(buildAlarmSocialSettings({ ...SHARED, shareMisses: false }), undefined);
  assertEquals(buildAlarmSocialSettings(SHARED), { circleId: 'c1', shareMisses: true, shareSuccesses: false });
});

Deno.test('saved settings that share nothing open as private', () => {
  assertEquals(getSocialSettingsMode(undefined), 'private');
  assertEquals(getSocialSettingsMode({ circleId: 'c1', shareMisses: false, shareSuccesses: false }), 'private');
  assertEquals(getSocialSettingsMode({ shareMisses: true, shareSuccesses: true }), 'private');
  assertEquals(getSocialSettingsMode({ circleId: 'c1', shareMisses: false, shareSuccesses: true }), 'circle');
});
