import { getCheckpointStreaks } from './checkpoint-streak';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const day = (n: number) => new Date(Date.UTC(2026, 11, n, 8)).toISOString();

Deno.test('a checkpoint with no runs has no streak', () => {
  assertEquals(getCheckpointStreaks([], []), { current: 0, longest: 0 });
});

Deno.test('clears count up and a miss resets the current run', () => {
  const successes = [day(1), day(2), day(3), day(5)].map((at) => ({ confirmedAt: at, scheduledFor: at }));
  const failures = [{ failedAt: day(4), scheduledFor: day(4) }];
  assertEquals(getCheckpointStreaks(successes, failures), { current: 1, longest: 3 });
});

Deno.test('a miss forgiven by a Grace Pass keeps the run going', () => {
  const successes = [day(1), day(3)].map((at) => ({ confirmedAt: at, scheduledFor: at }));
  const failures = [{ failedAt: day(2), scheduledFor: day(2), gracedAt: day(2) }];
  assertEquals(getCheckpointStreaks(successes, failures), { current: 2, longest: 2 });
});

Deno.test('order follows the scheduled run, not the order entries were stored', () => {
  const successes = [day(3), day(1)].map((at) => ({ confirmedAt: at, scheduledFor: at }));
  const failures = [{ failedAt: day(2) }];
  assertEquals(getCheckpointStreaks(successes, failures), { current: 1, longest: 1 });
});

Deno.test('entries with unreadable dates are ignored', () => {
  assertEquals(
    getCheckpointStreaks([{ confirmedAt: 'not a date' }], [{ failedAt: '' }]),
    { current: 0, longest: 0 }
  );
});
