import { normalizeReturnTo } from './create-route-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('returns to the screens that open the form', () => {
  for (const path of ['/', '/alarms', '/circles', '/account', '/history', '/missed?alarmId=1', '/checkpoint/abc']) {
    assertEquals(normalizeReturnTo(path), path);
  }
});

Deno.test('goes to Today for anything else', () => {
  for (const path of [undefined, '', 'alarms', '//evil.example', 'https://evil.example', '/ringing', '/alarmsx']) {
    assertEquals(normalizeReturnTo(path), '/');
  }
});
