import {
  getNotificationIdsForAlarms,
  getOptionalNotificationsToEvict,
  getOrphanedNotificationIds,
  getRingRegistrationId,
  orderOptionalNotifications,
  splitReminderIds,
} from './notification-identity.ts';

const scheduled = [
  {
    identifier: 'checkpoint:alarm-a:r1:primary:daily',
    content: { data: { alarmId: 'alarm-a' } },
  },
  {
    identifier: 'checkpoint:alarm-a:r2:primary:daily',
    content: { data: { alarmId: 'alarm-a' } },
  },
  {
    identifier: 'checkpoint:alarm-b:r1:primary:daily',
    content: { data: { alarmId: 'alarm-b' } },
  },
  {
    identifier: 'weekly-review:1',
    content: { data: { kind: 'weekly-review' } },
  },
  {
    identifier: 'checkpoint:legacy-without-payload',
    content: { data: {} },
  },
];

Deno.test('alarm-scoped cancellation finds every revision without stored identifiers', () => {
  const identifiers = getNotificationIdsForAlarms(scheduled, ['alarm-a']);

  if (identifiers.length !== 2 || identifiers.some((identifier) => !identifier.includes('alarm-a'))) {
    throw new Error(`Unexpected identifiers: ${JSON.stringify(identifiers)}`);
  }
});

Deno.test('alarm-scoped cancellation can preserve a newly reconciled request', () => {
  const identifiers = getNotificationIdsForAlarms(
    scheduled,
    ['alarm-a'],
    ['checkpoint:alarm-a:r2:primary:daily']
  );

  if (identifiers.length !== 1 || identifiers[0] !== 'checkpoint:alarm-a:r1:primary:daily') {
    throw new Error(`Unexpected identifiers: ${JSON.stringify(identifiers)}`);
  }
});

Deno.test('orphan cleanup ignores active alarms and non-checkpoint reminders', () => {
  const identifiers = getOrphanedNotificationIds(scheduled, ['alarm-b']);

  if (
    identifiers.length !== 3 ||
    identifiers.filter((identifier) => identifier.includes('alarm-a')).length !== 2 ||
    !identifiers.includes('checkpoint:legacy-without-payload') ||
    identifiers.includes('weekly-review:1')
  ) {
    throw new Error(`Unexpected identifiers: ${JSON.stringify(identifiers)}`);
  }
});

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function makeScheduled(alarmId: string, kind: string, slot: string) {
  return { identifier: `checkpoint:${alarmId}:r1:${kind}:${slot}`, content: { data: { alarmId, kind } } };
}

const full = [
  makeScheduled('alarm-a', 'primary', 'w2'),
  makeScheduled('alarm-a', 'urgency', 'w2'),
  makeScheduled('alarm-a', 'urgency', 'w3'),
  makeScheduled('alarm-a', 'readiness', 'w1'),
  makeScheduled('alarm-b', 'primary', 'w2'),
  makeScheduled('alarm-b', 'urgency', 'w2'),
  makeScheduled('alarm-b', 'urgency', 'w3'),
  makeScheduled('alarm-b', 'snooze', 'soon'),
  { identifier: 'weekly-review:1', content: { data: { kind: 'weekly-review' } } },
];

Deno.test('room is made from the extras of other checkpoints only', () => {
  assertEquals(getOptionalNotificationsToEvict(full, 'alarm-c', 99).toSorted(), [
    'checkpoint:alarm-a:r1:readiness:w1',
    'checkpoint:alarm-a:r1:urgency:w2',
    'checkpoint:alarm-a:r1:urgency:w3',
    'checkpoint:alarm-b:r1:urgency:w2',
    'checkpoint:alarm-b:r1:urgency:w3',
  ]);
  assertEquals(getOptionalNotificationsToEvict(full, 'alarm-a', 99).toSorted(), [
    'checkpoint:alarm-b:r1:urgency:w2',
    'checkpoint:alarm-b:r1:urgency:w3',
  ]);
});

Deno.test('no more is cancelled than needed, evening preps first, then one checkpoint at a time', () => {
  assertEquals(getOptionalNotificationsToEvict(full, 'alarm-c', 0), []);
  assertEquals(getOptionalNotificationsToEvict(full, 'alarm-c', -3), []);
  assertEquals(getOptionalNotificationsToEvict(full, 'alarm-c', 1), ['checkpoint:alarm-a:r1:readiness:w1']);
  assertEquals(getOptionalNotificationsToEvict(full, 'alarm-c', 3), [
    'checkpoint:alarm-a:r1:readiness:w1',
    'checkpoint:alarm-b:r1:urgency:w3',
    'checkpoint:alarm-b:r1:urgency:w2',
  ]);
});

Deno.test('the bedtime check gives way last, and makes room only from extras', () => {
  const bedtime = { identifier: 'bedtime-check:1', content: { data: { kind: 'bedtime-check', checkpointId: 'alarm-a' } } };

  assertEquals(getOptionalNotificationsToEvict([bedtime, ...full], 'alarm-c', 99).at(-1), 'bedtime-check:1');
  assertEquals(getOptionalNotificationsToEvict([bedtime, ...full], 'alarm-c', 5).includes('bedtime-check:1'), false);
  assertEquals(getOptionalNotificationsToEvict([bedtime, ...full], null, 1), ['checkpoint:alarm-a:r1:readiness:w1']);
  assertEquals(getOptionalNotificationsToEvict([bedtime], null, 1), []);
  assertEquals(getOrphanedNotificationIds([bedtime], []), []);
});

Deno.test('a checkpoint that lost some extras keeps the ones it still has', () => {
  const planned = ['w2', 'w3', 'w4'].map((slot) => ({
    identifier: `checkpoint:alarm-a:r1:urgency:${slot}`,
    kind: 'urgency',
  }));
  const readiness = { identifier: 'checkpoint:alarm-a:r1:readiness:w1', kind: 'readiness' };
  const dated = { identifier: 'checkpoint:alarm-a:r1:primary:2026-12-28', kind: 'primary' };
  // Lost its Monday last call, so there is room for two.
  const scheduled = [planned[1], planned[2], readiness];

  assertEquals(orderOptionalNotifications([...planned, readiness, dated], scheduled), [
    dated,
    planned[1],
    planned[2],
    planned[0],
    readiness,
  ]);
  assertEquals(orderOptionalNotifications(planned, []), planned);
});

Deno.test('real alarms are told apart from notifications by their id', () => {
  const ring = getRingRegistrationId('0b1c');
  const split = splitReminderIds(['checkpoint:a:r1:readiness:w1', ring, ring]);

  if (JSON.stringify(split) !== '{"notificationIds":["checkpoint:a:r1:readiness:w1"],"systemAlarmIds":["0b1c"]}') {
    throw new Error(`Unexpected split: ${JSON.stringify(split)}`);
  }
});
