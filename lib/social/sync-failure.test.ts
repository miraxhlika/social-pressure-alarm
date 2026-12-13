import { getFailedEventAction, getRejectedEventAction } from './sync-failure.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('a final server rejection is dropped', () => {
  assertEquals(getRejectedEventAction('proof_after_deadline', true), 'drop');
  assertEquals(getRejectedEventAction('outcome_already_confirmed', true), 'drop');
});

Deno.test('an event waits for its checkpoint to upload, unless the checkpoint was deleted', () => {
  assertEquals(getRejectedEventAction('alarm_not_found', true), 'wait');
  assertEquals(getRejectedEventAction('alarm_not_found', false), 'drop');
});

Deno.test('connection, session and server errors are retried', () => {
  assertEquals(getFailedEventAction(new TypeError('Network request failed')), 'retry');
  assertEquals(getFailedEventAction({ code: '', message: 'FetchError' }), 'retry');
  assertEquals(getFailedEventAction({ code: 'PGRST301', message: 'JWT expired' }), 'retry');
  assertEquals(getFailedEventAction({ code: '40001', message: 'serialization failure' }), 'retry');
  assertEquals(getFailedEventAction({ code: '23505', message: 'duplicate key' }), 'retry');
});

Deno.test('an event the database can never store is dropped', () => {
  assertEquals(getFailedEventAction({ code: '22P02', message: 'invalid uuid' }), 'drop');
  assertEquals(getFailedEventAction({ code: '23503', message: 'circle is gone' }), 'drop');
});
