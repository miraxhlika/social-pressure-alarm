import { parseFeedSharePayload } from './feed-payload.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('a server-recorded miss keeps what it knows and leaves the stats unset', () => {
  // Exactly what claim_due_alarm_occurrences writes.
  assertEquals(parseFeedSharePayload({ gracePeriodSeconds: 600 }), { gracePeriodSeconds: 600 });
});

Deno.test('a phone-recorded event keeps every stat', () => {
  const payload = {
    currentStreak: 4,
    longestStreak: 9,
    gracePeriodSeconds: 300,
    timeToScanSeconds: 42,
    weeklyCompletionRate: 80,
    weeklySuccesses: 4,
    weeklyFailures: 1,
  };
  const parsed = parseFeedSharePayload(payload);

  for (const [key, value] of Object.entries(payload)) {
    assertEquals(parsed[key as keyof typeof payload], value);
  }
});

Deno.test('missing or malformed metadata never throws', () => {
  assertEquals(parseFeedSharePayload(null).currentStreak, undefined);
  assertEquals(parseFeedSharePayload('oops').gracePeriodSeconds, undefined);
  assertEquals(parseFeedSharePayload({ currentStreak: '3', weeklyFailures: -2 }).currentStreak, undefined);
  assertEquals(parseFeedSharePayload({ weeklyFailures: -2 }).weeklyFailures, 0);
});

Deno.test('a late time is shown only when it is a real time', () => {
  const doneLateAt = '2026-12-20T08:20:00.000Z';

  assertEquals(parseFeedSharePayload({ doneLateAt, lateLoggedAt: doneLateAt }).doneLateAt, doneLateAt);
  // Removed again.
  assertEquals(parseFeedSharePayload({ lateLoggedAt: doneLateAt }).doneLateAt, undefined);
  assertEquals(parseFeedSharePayload({ doneLateAt: 'later', lateLoggedAt: doneLateAt }).doneLateAt, undefined);
  assertEquals(parseFeedSharePayload({ doneLateAt: 1766218800, lateLoggedAt: doneLateAt }).doneLateAt, undefined);
});
