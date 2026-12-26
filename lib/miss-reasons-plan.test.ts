import type { Alarm } from '../types/alarm.ts';
import {
  applySuggestionToAlarm,
  getMissSuggestion,
  type MissReason,
  type MissReasonRecord,
  normalizeMissReasons,
  removeMissReason,
  setMissReason,
  settleMissReasons,
} from './miss-reasons-plan.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

// Just after a 07:00 miss on Tuesday 15 Dec 2026.
const now = new Date('2026-12-15T07:05:00Z');

function walk(overrides: Partial<Alarm> = {}) {
  return {
    id: 'walk',
    hour: 7,
    minute: 0,
    repeatSchedule: 'daily',
    timezone: 'UTC',
    isActive: true,
    completionMethod: 'confirm',
    expectedQrPayload: '',
    gracePeriodSeconds: 120,
    scheduleRevision: 3,
    scheduledFor: '2026-12-16T07:00:00.000Z',
    ...overrides,
  } as Alarm;
}

function misses(...reasons: MissReason[]): MissReasonRecord[] {
  return reasons.map((reason, index) => ({
    missKey: `walk|${index}`,
    alarmId: 'walk',
    reason,
    at: new Date(now.getTime() - index * 24 * 60 * 60 * 1000).toISOString(),
  }));
}

function suggest(alarm: Alarm, records: MissReasonRecord[], isLastCallOn = false) {
  return getMissSuggestion(alarm, records, 'walk|0', isLastCallOn, now.getTime());
}

Deno.test('one reason, or two different ones, suggests nothing', () => {
  assertEquals(suggest(walk(), misses('too_early')), null);
  assertEquals(suggest(walk(), misses('too_early', 'forgot')), null);
});

Deno.test('each reason leads to its own change', () => {
  assertEquals(suggest(walk(), misses('too_early', 'too_early')), { kind: 'move_later', hour: 7, minute: 20 });
  assertEquals(suggest(walk(), misses('forgot', 'forgot')), { kind: 'turn_on_last_call' });
  assertEquals(suggest(walk(), misses('forgot', 'forgot'), true), { kind: 'longer_window', gracePeriodSeconds: 300 });
  assertEquals(suggest(walk({ completionMethod: 'scan' }), misses('not_home', 'not_home')), { kind: 'use_confirm' });
  assertEquals(suggest(walk({ proofMethod: 'tag', proofTagId: 'tag1:a1' }), misses('not_home', 'not_home')), {
    kind: 'use_confirm',
  });
  assertEquals(suggest(walk({ proofMethod: 'walk' }), misses('not_home', 'not_home')), {
    kind: 'longer_window',
    gracePeriodSeconds: 300,
  });
  assertEquals(suggest(walk(), misses('not_home', 'not_home')), { kind: 'longer_window', gracePeriodSeconds: 300 });
  assertEquals(suggest(walk(), misses('did_it', 'did_it')), { kind: 'longer_window', gracePeriodSeconds: 300 });
});

Deno.test('nothing is suggested when there is no longer window or the day would change', () => {
  assertEquals(suggest(walk({ gracePeriodSeconds: 900 }), misses('did_it', 'did_it')), null);
  assertEquals(suggest(walk({ hour: 23, minute: 50 }), misses('too_early', 'too_early')), {
    kind: 'longer_window',
    gracePeriodSeconds: 300,
  });
});

Deno.test('old, settled and other checkpoints’ reasons do not count', () => {
  const [first, second] = misses('forgot', 'forgot');
  assertEquals(suggest(walk(), [first, { ...second, at: '2026-11-01T07:05:00.000Z' }]), null);
  assertEquals(suggest(walk(), [first, { ...second, alarmId: 'pills' }]), null);
  assertEquals(suggest(walk(), settleMissReasons([first, second], 'walk')), null);
});

Deno.test('one-time, paused and already open checkpoints are left alone', () => {
  const records = misses('too_early', 'too_early');
  assertEquals(suggest(walk({ repeatSchedule: 'once' }), records), null);
  assertEquals(suggest(walk({ isActive: false }), records), null);
  assertEquals(suggest(walk({ scheduledFor: now.toISOString() }), records), null);
});

Deno.test('a miss keeps one reason, which can be changed or taken back', () => {
  const records = setMissReason(misses('forgot', 'forgot'), { ...misses('did_it')[0] });
  assertEquals(records.map((record) => record.reason), ['did_it', 'forgot']);
  assertEquals(removeMissReason(records, 'walk|0').length, 1);
});

Deno.test('moving later does not ask for today’s missed run again', () => {
  const moved = applySuggestionToAlarm(walk(), { kind: 'move_later', hour: 7, minute: 20 }, now);
  assertEquals(moved?.scheduledFor, '2026-12-16T07:20:00.000Z');
  assertEquals([moved?.hour, moved?.minute, moved?.scheduleRevision], [7, 20, 4]);
});

Deno.test('moving later keeps a pause in place', () => {
  const moved = applySuggestionToAlarm(
    walk({ scheduledFor: '2026-12-28T07:00:00.000Z' }),
    { kind: 'move_later', hour: 7, minute: 20 },
    now
  );
  assertEquals(moved?.scheduledFor, '2026-12-28T07:20:00.000Z');
});

Deno.test('switching to Confirm removes the code and keeps the next run', () => {
  const next = applySuggestionToAlarm(
    walk({ completionMethod: 'scan', expectedQrPayload: 'sink', proofCodeType: 'qr' }),
    { kind: 'use_confirm' },
    now
  );
  assertEquals(
    [next?.completionMethod, next?.expectedQrPayload, next?.proofCodeType, next?.scheduledFor],
    ['confirm', '', undefined, '2026-12-16T07:00:00.000Z']
  );

  const untagged = applySuggestionToAlarm(walk({ proofMethod: 'tag', proofTagId: 'tag1:a1' }), { kind: 'use_confirm' }, now);
  assertEquals([untagged?.proofMethod, untagged?.proofTagId], ['confirm', undefined]);
});

Deno.test('damaged reasons are dropped', () => {
  assertEquals(normalizeMissReasons('x'), []);
  assertEquals(normalizeMissReasons([null, { missKey: 'a', alarmId: 'b', reason: 'lazy', at: 'x' }, misses('forgot')[0]]).length, 1);
});
