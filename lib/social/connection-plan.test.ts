import { hasTimeLimit, isConnectionError, waitAtMost, withTimeLimit } from './connection-plan.ts';

const REST = 'https://project.supabase.co/rest/v1';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function getErrorName(work: Promise<unknown>) {
  return work.then(
    () => null,
    (error: Error) => error.name
  );
}

/** Never answers, and like the fetch in Expo reports being stopped as a plain error. */
function createSilentServer() {
  const signals: AbortSignal[] = [];
  const send = ((_input: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      const signal = init?.signal;

      if (signal) {
        signals.push(signal);
        signal.addEventListener('abort', () => reject(new Error('fetch failed: canceled')));
      }
    })) as typeof fetch;

  return { send, signals };
}

Deno.test('waiting stops at the limit, and the work it left behind may fail quietly', async () => {
  let fail = (_error: Error) => {};
  const work = new Promise<string>((_resolve, reject) => {
    fail = reject;
  });

  assertEquals(await getErrorName(waitAtMost(work, 5)), 'AbortError');
  fail(new Error('Too late.'));
  await new Promise((resolve) => setTimeout(resolve, 0));
});

Deno.test('work that finishes in time keeps its result or its own error', async () => {
  assertEquals(await waitAtMost(Promise.resolve('done'), 1000), 'done');
  assertEquals(await getErrorName(waitAtMost(Promise.reject(new TypeError('No connection.')), 1000)), 'TypeError');
});

Deno.test('a request the server never answers is stopped under the name Supabase does not retry', async () => {
  const { send, signals } = createSilentServer();

  assertEquals(await getErrorName(withTimeLimit(send, 5)(`${REST}/user_alarms?select=id`)), 'AbortError');
  assertEquals(signals[0].aborted, true);
});

Deno.test('a caller can still stop its own request', async () => {
  const { send, signals } = createSilentServer();
  const caller = new AbortController();
  const request = withTimeLimit(send, 1000)(`${REST}/user_alarms`, { signal: caller.signal });
  caller.abort();

  assertEquals(await getErrorName(request), 'Error');
  assertEquals(signals[0].aborted, true);
});

Deno.test('only reads and writes that can be repeated have a limit', () => {
  assertEquals(hasTimeLimit(`${REST}/alarm_events?select=*`), true);
  assertEquals(hasTimeLimit(`${REST}/circle_memberships?select=*`, 'GET'), true);
  assertEquals(hasTimeLimit(`${REST}/user_alarms?on_conflict=user_id%2Cid`, 'POST'), true);
  assertEquals(hasTimeLimit(`${REST}/user_alarms?id=eq.1`, 'DELETE'), true);
  assertEquals(hasTimeLimit(`${REST}/rpc/resolve_alarm_occurrence`, 'POST'), true);
  assertEquals(hasTimeLimit(`${REST}/circles`, 'POST'), false);
  assertEquals(hasTimeLimit(`${REST}/alarm_event_reactions`, 'POST'), false);
  assertEquals(hasTimeLimit('https://project.supabase.co/auth/v1/token?grant_type=refresh_token', 'POST'), false);
  assertEquals(hasTimeLimit('https://project.supabase.co/functions/v1/delete-account', 'POST'), false);
});

Deno.test('a request that got no answer is told apart from one the server refused', async () => {
  const timeout = await waitAtMost(new Promise(() => {}), 1).catch((error: unknown) => error);

  assertEquals(isConnectionError({ code: '', message: 'fetch failed' }), true);
  assertEquals(isConnectionError(timeout), true);
  assertEquals(isConnectionError(Object.assign(new Error('Offline.'), { name: 'AuthRetryableFetchError' })), true);
  assertEquals(isConnectionError({ code: '42501', message: 'row-level security' }), false);
  // One checkpoint the server keeps refusing without a code must not stop the rest from syncing.
  assertEquals(isConnectionError({ message: '<html>413 Too Large</html>' }), false);
  assertEquals(isConnectionError(null), false);
});
