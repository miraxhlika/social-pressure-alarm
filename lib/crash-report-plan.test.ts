import { CRASH_REPORT_OPTIONS, cleanCrashReport, redactMessage } from './crash-report-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('a crash report keeps the error and drops everything personal', () => {
  const cleaned = cleanCrashReport({
    type: undefined,
    release: '1.1.0',
    breadcrumbs: [{ message: 'Call Ana' }],
    extra: { label: 'Call Ana' },
    request: { url: 'https://example.com/?code=Ana' },
    server_name: 'Ana’s Mac',
    user: { id: 'Ana', email: 'ana@example.com' },
    contexts: {
      app: { app_version: '1.1.0', device_app_hash: 'Ana' },
      device: { name: 'Ana’s iPhone', model: 'iPhone18,1' },
      os: { name: 'iOS', version: '26.5' },
      expo_constants: { session_id: 'Ana' },
    },
    exception: {
      values: [{ type: 'Error', value: 'Could not save "Call Ana"', stacktrace: { frames: [{ lineno: 4 }] } }],
    },
  });

  assertEquals(JSON.stringify(cleaned).includes('Ana'), false);
  assertEquals(cleaned.release, '1.1.0');
  assertEquals(cleaned.contexts, {
    app: { app_version: '1.1.0' },
    device: { model: 'iPhone18,1' },
    os: { name: 'iOS', version: '26.5' },
  });
  assertEquals(cleaned.exception?.values?.[0], {
    type: 'Error',
    value: 'Could not save "…"',
    stacktrace: { frames: [{ lineno: 4 }] },
  });
});

Deno.test('a report without details survives cleaning', () => {
  assertEquals(cleanCrashReport({ type: undefined, message: 'Plain error' }).message, 'Plain error');
});

Deno.test('messages lose quoted text, email addresses and link details', () => {
  assertEquals(redactMessage('No checkpoint “Call Ana” for ana@example.com'), 'No checkpoint "…" for …');
  assertEquals(redactMessage('Failed https://example.com/a?code=1#x now'), 'Failed https://example.com/a now');
  assertEquals(redactMessage("Cannot read property 'time' of undefined"), "Cannot read property 'time' of undefined");
});

Deno.test('native crashes, which skip the cleaning, start with nothing personal', () => {
  assertEquals(CRASH_REPORT_OPTIONS.maxBreadcrumbs, 0);
  assertEquals(CRASH_REPORT_OPTIONS.sendDefaultPii, false);
  assertEquals(CRASH_REPORT_OPTIONS.enableMemoryIntrospection, false);
});
