import {
  alertOwnerAboutReports,
  countAcceptedTickets,
  getReportAlertMessage,
  type ReportAlertSteps,
} from './report-alert.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function setUp(changes: Partial<ReportAlertSteps> = {}) {
  const calls: unknown[] = [];
  const steps: ReportAlertSteps = {
    getWaitingReportIds: () => Promise.resolve(['r1']),
    getOwnerTokens: () => Promise.resolve(['phone', 'tablet']),
    send: (tokens, message) => {
      calls.push(['send', tokens, message.title]);
      return Promise.resolve(tokens.length);
    },
    markAlerted: (ids) => {
      calls.push(['mark', ids]);
      return Promise.resolve();
    },
    ...changes,
  };
  return { calls, steps };
}

async function getError(steps: ReportAlertSteps) {
  try {
    await alertOwnerAboutReports(steps);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('Expected it to fail');
}

Deno.test('a waiting report alerts every phone of the owner, then is marked', async () => {
  const { calls, steps } = setUp();
  assertEquals(await alertOwnerAboutReports(steps), 1);
  assertEquals(calls, [
    ['send', ['phone', 'tablet'], 'New report'],
    ['mark', ['r1']],
  ]);
});

Deno.test('several waiting reports make one alert', async () => {
  const { calls, steps } = setUp({ getWaitingReportIds: () => Promise.resolve(['r1', 'r2', 'r3']) });
  assertEquals(await alertOwnerAboutReports(steps), 3);
  assertEquals(calls, [
    ['send', ['phone', 'tablet'], '3 new reports'],
    ['mark', ['r1', 'r2', 'r3']],
  ]);
});

Deno.test('nothing is sent when no report is waiting', async () => {
  const { calls, steps } = setUp({ getWaitingReportIds: () => Promise.resolve([]) });
  assertEquals(await alertOwnerAboutReports(steps), 0);
  assertEquals(calls, []);
});

Deno.test('a report stays waiting until a phone was reached', async () => {
  const signedOut = setUp({ getOwnerTokens: () => Promise.resolve([]) });
  assertEquals(await getError(signedOut.steps), 'The owner has no phone to alert.');
  assertEquals(signedOut.calls, []);

  const refused = setUp({ send: () => Promise.resolve(0) });
  assertEquals(await getError(refused.steps), 'No phone accepted the report alert.');
  assertEquals(refused.calls, []);

  const offline = setUp({ send: () => Promise.reject(new Error('Expo push request failed: 503')) });
  assertEquals(await getError(offline.steps), 'Expo push request failed: 503');
  assertEquals(offline.calls, []);
});

Deno.test('refused messages in a 200 answer do not count as sent', () => {
  assertEquals(countAcceptedTickets({ data: [{ status: 'ok', id: '1' }, { status: 'error' }] }), 1);
  assertEquals(countAcceptedTickets({ data: [{ status: 'error' }] }), 0);
  for (const answer of [null, {}, { data: null }, { errors: [] }]) assertEquals(countAcceptedTickets(answer), 0);
});

Deno.test('the alert reads well for one report and for more', () => {
  assertEquals(getReportAlertMessage(1), { title: 'New report', body: 'Open open_reports in Supabase to read it.' });
  assertEquals(getReportAlertMessage(2).body, 'Open open_reports in Supabase to read them.');
});
