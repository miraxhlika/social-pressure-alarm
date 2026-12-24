import {
  ANALYTICS_BATCH_SIZE,
  ANALYTICS_CHOICE_PATTERN,
  ANALYTICS_EVENT_FIELDS,
  MAX_QUEUED_EVENTS,
  addToAnalyticsQueue,
  cleanAnalyticsPayload,
  parseAnalyticsQueue,
  removeFromAnalyticsQueue,
  type AnalyticsEvent,
  type SetupStep,
} from './analytics-plan.ts';
import { FUNNEL_STEP } from './first-setup-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const readMigration = () => Deno.readTextFile('supabase/migrations/20261222120000_usage_events.sql');

function createEvent(id: string): AnalyticsEvent {
  return { id, name: 'invite_sent', occurredAt: '2026-12-22T08:00:00.000Z', payload: {} };
}

Deno.test('names, notes and ids never leave the phone', () => {
  assertEquals(
    cleanAnalyticsPayload('checkpoint_cleared', {
      checkpointId: 'alarm-1',
      circleId: 'circle-1',
      label: 'Call Ana',
      notes: 'before nine',
      useCaseType: 'wake_up',
      timeToClearSeconds: 12,
    }),
    { useCaseType: 'wake_up', timeToClearSeconds: 12 }
  );
});

Deno.test('text a person typed is dropped even in a listed field', () => {
  assertEquals(cleanAnalyticsPayload('use_case_selected', { source: 'create', useCaseType: 'Call Ana' }), {
    source: 'create',
  });
});

Deno.test('a medication checkpoint is counted without saying what it is', () => {
  assertEquals(cleanAnalyticsPayload('demo_checkpoint_created', { useCaseType: 'medication' }), {
    useCaseType: 'not_reported',
  });
});

Deno.test('missing and broken values are left out', () => {
  assertEquals(
    cleanAnalyticsPayload('demo_checkpoint_cleared', { useCaseType: undefined, timeToClearSeconds: Number.NaN }),
    {}
  );
  assertEquals(cleanAnalyticsPayload('invite_sent', null), {});
});

Deno.test('no event lists a field that could identify someone', () => {
  const fields = Object.values(ANALYTICS_EVENT_FIELDS).flat() as string[];
  assertEquals(
    fields.filter((field) => /(id|name|label|notes?|place|email|handle)$/i.test(field)),
    []
  );
});

Deno.test('a damaged queue starts over and unknown events are skipped', () => {
  assertEquals(parseAnalyticsQueue(null), []);
  assertEquals(parseAnalyticsQueue('{'), []);
  assertEquals(parseAnalyticsQueue('{}'), []);
  assertEquals(
    parseAnalyticsQueue(JSON.stringify([createEvent('a'), { ...createEvent('b'), name: 'toString' }, 4])),
    [createEvent('a')]
  );
});

Deno.test('a full queue drops the oldest event', () => {
  const full = Array.from({ length: MAX_QUEUED_EVENTS }, (_, index) => createEvent(String(index)));
  const next = addToAnalyticsQueue(full, createEvent('new'));
  assertEquals(next.length, MAX_QUEUED_EVENTS);
  assertEquals([next[0].id, next.at(-1)?.id], ['1', 'new']);
});

Deno.test('an event tracked while sending stays in the queue', () => {
  const sent = [createEvent('a'), createEvent('b')];
  assertEquals(removeFromAnalyticsQueue([...sent, createEvent('c')], sent), [createEvent('c')]);
});

Deno.test('the server uses the same limits as the app', async () => {
  const sql = await readMigration();
  assertEquals(sql.includes(`jsonb_array_length(events_input) > ${ANALYTICS_BATCH_SIZE}`), true);
  assertEquals(sql.includes(`'${ANALYTICS_CHOICE_PATTERN.source}'`), true);
});

Deno.test('the setup funnel knows every setup step, in order', async () => {
  const order: Record<SetupStep, number> = {
    welcome: 1,
    how: 2,
    permissions: 3,
    account: 4,
    routine: 5,
    schedule: 6,
    proof_code: 7,
  };
  const sql = await readMigration();
  for (const [step, position] of Object.entries(order)) {
    assertEquals(sql.includes(`(${position}, '${step}')`), true);
  }
});

Deno.test('the pages of setup move forward through the funnel', async () => {
  const sql = await readMigration();
  const positions = Object.values(FUNNEL_STEP).map((step) => Number(sql.match(`\\((\\d+), '${step}'\\)`)?.[1]));
  assertEquals(positions.every((position, index) => position > (positions[index - 1] ?? 0)), true);
});
