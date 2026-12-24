/** Rejects after `ms`. The work itself carries on, unless `onTimeout` stops it. */
export function waitAtMost<T>(work: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeLimit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      // Supabase tries a failed read three more times, but never one with this name.
      reject(Object.assign(new Error('The connection is too slow right now.'), { name: 'AbortError' }));
      onTimeout?.();
    }, ms);
  });

  return Promise.race([work, timeLimit]).finally(() => clearTimeout(timer));
}

/** Writes that end up the same when a timed-out one did arrive and is sent again. */
const REPEATABLE_WRITES = ['user_alarms', 'alarm_events', 'grace_pass_events', 'rpc/resolve_alarm_occurrence'];

/** Signing in, functions and writes like creating a circle, which would happen twice, get all the time they need. */
export function hasTimeLimit(url: string, method = 'GET') {
  const target = url.split('/rest/v1/')[1]?.split('?')[0];
  return target !== undefined && (method === 'GET' || REPEATABLE_WRITES.includes(target));
}

/** The limit is on the server starting to answer, so a long history can still take its time to download. */
export function withTimeLimit(send: typeof fetch, ms: number): typeof fetch {
  return (input, init) => {
    if (!hasTimeLimit(String(input), init?.method) || init?.signal?.aborted) {
      return send(input, init);
    }

    const controller = new AbortController();
    const abort = () => controller.abort();
    init?.signal?.addEventListener('abort', abort, { once: true });

    return waitAtMost(send(input, { ...init, signal: controller.signal }), ms, abort);
  };
}

/** Whether a request got no answer at all, so the next one would only be another wait. */
export function isConnectionError(error: unknown) {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  // Supabase leaves the code of a failed request empty, and names a session it could not renew.
  const { code, name } = error as { code?: unknown; name?: unknown };
  return code === '' || name === 'AbortError' || name === 'AuthRetryableFetchError';
}
