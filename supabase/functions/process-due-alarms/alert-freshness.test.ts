import { ALERT_MAX_AGE_MS, isAlertStillUseful } from './alert-freshness.ts';

const NOW = Date.UTC(2026, 11, 13, 7, 0, 0);
const at = (ageMs: number) => new Date(NOW - ageMs).toISOString();

function assertEquals<T>(actual: T, expected: T) {
  if (actual !== expected) {
    throw new Error(`Expected ${expected}, received ${actual}`);
  }
}

Deno.test('a fresh miss is sent, also after a short outage', () => {
  assertEquals(isAlertStillUseful({ kind: 'missed_checkpoint', created_at: at(0) }, at(60_000), NOW), true);
  assertEquals(isAlertStillUseful({ kind: 'missed_checkpoint', created_at: at(0) }, at(ALERT_MAX_AGE_MS), NOW), true);
});

Deno.test('an old miss is not sent, even when it was only just queued', () => {
  assertEquals(
    isAlertStillUseful({ kind: 'missed_checkpoint', created_at: at(0) }, at(ALERT_MAX_AGE_MS + 1), NOW),
    false
  );
});

Deno.test('a correction counts from when it was made, not from the run', () => {
  const oldRun = at(6 * ALERT_MAX_AGE_MS);
  assertEquals(isAlertStillUseful({ kind: 'outcome_correction', created_at: at(60_000) }, oldRun, NOW), true);
  assertEquals(isAlertStillUseful({ kind: 'outcome_correction', created_at: oldRun }, oldRun, NOW), false);
});
