import type { Alarm, AlarmStore } from '../types/alarm';
import {
  MAX_WIDGET_LATER_CHECKPOINTS,
  WIDGET_APP_GROUP_ID,
  WIDGET_SNAPSHOT_STORAGE_KEY,
  buildWidgetDeepLink,
  buildWidgetSnapshot,
  getLocalDayKey,
  getWidgetSnapshotKey,
  serializeWidgetSnapshot,
} from './widget-snapshot-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const MINUTE = 60 * 1000;
// Local-time constructor keeps "today" stable whatever TZ the tests run in.
const NOW = new Date(2026, 10, 30, 9, 0, 0).getTime();
const at = (hour: number, minute = 0, dayOffset = 0) =>
  new Date(2026, 10, 30 + dayOffset, hour, minute, 0).toISOString();

function makeAlarm(overrides: Partial<Alarm> = {}): Alarm {
  return {
    id: 'alarm-1',
    hour: 7,
    minute: 0,
    label: 'Take morning meds',
    useCaseType: 'medication',
    completionMethod: 'confirm',
    expectedQrPayload: '',
    repeatSchedule: 'daily',
    timezone: 'UTC',
    scheduleRevision: 1,
    gracePeriodSeconds: 300,
    isActive: true,
    createdAt: at(6, 0, -7),
    scheduledFor: at(12),
    ...overrides,
  };
}

function makeStore(overrides: Partial<AlarmStore> = {}): AlarmStore {
  return {
    alarms: [],
    lifetimeAlarmCreations: 0,
    currentStreak: 0,
    longestStreak: 0,
    failureHistory: [],
    successHistory: [],
    checkpointPresets: [],
    gracePasses: 0,
    ...overrides,
  };
}

Deno.test('empty store produces the empty-state snapshot', () => {
  const snapshot = buildWidgetSnapshot(makeStore(), NOW);

  assertEquals(snapshot, {
    schemaVersion: 1,
    nextAlarmId: null,
    nextAlarmLabel: null,
    nextScheduledForISO: null,
    nextDeadlineISO: null,
    completionMethod: null,
    placeObject: null,
    currentStreak: 0,
    todayClearedCount: 0,
    todayTotalCount: 0,
    todayKey: '2026-11-30',
    updatedAtISO: new Date(NOW).toISOString(),
    laterCheckpoints: [],
    weekDays: [],
    weekKnownUntilISO: null,
  });
});

Deno.test('next checkpoint is the earliest active one whose window is still open', () => {
  const store = makeStore({
    currentStreak: 6,
    alarms: [
      makeAlarm({ id: 'later', label: 'Leave home', scheduledFor: at(18) }),
      makeAlarm({ id: 'paused', isActive: false, scheduledFor: at(9, 30) }),
      makeAlarm({ id: 'closed', scheduledFor: at(8, 50), gracePeriodSeconds: 120 }),
      makeAlarm({
        id: 'ringing',
        label: '  Gym check-in  ',
        completionMethod: 'scan',
        placeObject: ' Locker 12 ',
        scheduledFor: at(8, 58),
      }),
      makeAlarm({ id: 'unscheduled', scheduledFor: undefined }),
    ],
  });
  const snapshot = buildWidgetSnapshot(store, NOW);

  assertEquals(snapshot.nextAlarmId, 'ringing');
  assertEquals(snapshot.nextAlarmLabel, 'Gym check-in');
  assertEquals(snapshot.nextScheduledForISO, at(8, 58));
  assertEquals(snapshot.nextDeadlineISO, new Date(new Date(at(8, 58)).getTime() + 5 * MINUTE).toISOString());
  assertEquals(snapshot.completionMethod, 'scan');
  assertEquals(snapshot.placeObject, 'Locker 12');
  assertEquals(snapshot.currentStreak, 6);
  assertEquals(
    snapshot.laterCheckpoints.map((checkpoint) => checkpoint.id),
    ['later']
  );
});

Deno.test('later checkpoints are capped so the snapshot stays compact', () => {
  const alarms = Array.from({ length: 8 }, (_, index) =>
    makeAlarm({ id: `alarm-${index}`, scheduledFor: at(10 + index) })
  );
  const snapshot = buildWidgetSnapshot(makeStore({ alarms }), NOW);

  assertEquals(snapshot.nextAlarmId, 'alarm-0');
  assertEquals(snapshot.laterCheckpoints.length, MAX_WIDGET_LATER_CHECKPOINTS);
  assertEquals(snapshot.laterCheckpoints[0].id, 'alarm-1');
});

Deno.test('today counts clears, misses, and checkpoints still due today', () => {
  const store = makeStore({
    alarms: [
      makeAlarm({ id: 'due-today', scheduledFor: at(12) }),
      makeAlarm({ id: 'tomorrow', scheduledFor: at(7, 0, 1) }),
      makeAlarm({ id: 'paused', isActive: false, scheduledFor: at(15) }),
    ],
    successHistory: [
      { alarmId: 'a', label: 'A', scheduledFor: at(7), confirmedAt: at(7, 1), timeToScanSeconds: 60, gracePeriodSeconds: 300 },
      { alarmId: 'b', label: 'B', scheduledFor: at(8), confirmedAt: at(8, 2), timeToScanSeconds: 120, gracePeriodSeconds: 300 },
      { alarmId: 'c', label: 'C', scheduledFor: at(7, 0, -1), confirmedAt: at(7, 1, -1), timeToScanSeconds: 60, gracePeriodSeconds: 300 },
    ],
    failureHistory: [
      { alarmId: 'd', label: 'D', scheduledFor: at(6), failedAt: at(6, 5) },
      { alarmId: 'e', label: 'E', scheduledFor: at(6, 0, -2), failedAt: at(6, 5, -2) },
    ],
  });
  const snapshot = buildWidgetSnapshot(store, NOW);

  assertEquals(snapshot.todayClearedCount, 2);
  // 2 cleared + 1 missed + 1 still due today.
  assertEquals(snapshot.todayTotalCount, 4);
});

Deno.test('the week is sent as days, oldest first and without the empty ones', () => {
  const store = makeStore({
    successHistory: [
      { alarmId: 'a', label: 'A', scheduledFor: at(7), confirmedAt: at(7, 1), timeToScanSeconds: 60, gracePeriodSeconds: 300 },
      { alarmId: 'a', label: 'A', scheduledFor: at(7, 0, -3), confirmedAt: at(7, 1, -3), timeToScanSeconds: 60, gracePeriodSeconds: 300 },
      { alarmId: 'a', label: 'A', scheduledFor: at(7, 0, -7), confirmedAt: at(7, 1, -7), timeToScanSeconds: 60, gracePeriodSeconds: 300 },
    ],
    failureHistory: [{ alarmId: 'a', label: 'A', scheduledFor: at(7, 0, -1), failedAt: at(7, 5, -1) }],
  });

  assertEquals(buildWidgetSnapshot(store, NOW).weekDays, [
    { day: '2026-11-27', isKept: true },
    { day: '2026-11-29', isKept: false },
    { day: '2026-11-30', isKept: true },
  ]);
});

Deno.test('the week is known until the first open window closes, whichever checkpoint it belongs to', () => {
  const knownUntil = (alarms: Alarm[]) => buildWidgetSnapshot(makeStore({ alarms }), NOW).weekKnownUntilISO;

  assertEquals(
    knownUntil([
      makeAlarm({ id: 'long', scheduledFor: at(12), gracePeriodSeconds: 3600 }),
      makeAlarm({ id: 'short', scheduledFor: at(12, 10), gracePeriodSeconds: 300 }),
      makeAlarm({ id: 'paused', scheduledFor: at(10), isActive: false }),
      makeAlarm({ id: 'practice', scheduledFor: at(10), isPracticeRun: true }),
    ]),
    at(12, 15)
  );
  // Already closed, and the app has not settled it yet.
  assertEquals(knownUntil([makeAlarm({ scheduledFor: at(8) })]), at(8, 5));
  assertEquals(knownUntil([makeAlarm({ isActive: false })]), null);
});

Deno.test('serialization round-trips with a fixed key order', () => {
  const store = makeStore({
    currentStreak: 3,
    alarms: [makeAlarm({ placeObject: 'Bathroom cabinet' }), makeAlarm({ id: 'second', scheduledFor: at(20) })],
  });
  const snapshot = buildWidgetSnapshot(store, NOW);
  const json = serializeWidgetSnapshot(snapshot);

  assertEquals(JSON.parse(json), snapshot);
  assertEquals(Object.keys(JSON.parse(json)), [
    'schemaVersion',
    'nextAlarmId',
    'nextAlarmLabel',
    'nextScheduledForISO',
    'nextDeadlineISO',
    'completionMethod',
    'placeObject',
    'currentStreak',
    'todayClearedCount',
    'todayTotalCount',
    'todayKey',
    'updatedAtISO',
    'laterCheckpoints',
    'weekDays',
    'weekKnownUntilISO',
  ]);
  // Swift decodes optionals from explicit nulls, never from missing keys.
  assertEquals(JSON.parse(serializeWidgetSnapshot(buildWidgetSnapshot(makeStore(), NOW))).nextAlarmId, null);
});

Deno.test('snapshot key ignores the write time so unchanged stores skip a reload', () => {
  const store = makeStore({ alarms: [makeAlarm()] });
  const first = buildWidgetSnapshot(store, NOW);
  const second = buildWidgetSnapshot(store, NOW + MINUTE);

  assertEquals(getWidgetSnapshotKey(first), getWidgetSnapshotKey(second));

  const changed = buildWidgetSnapshot(makeStore({ alarms: [makeAlarm({ label: 'Renamed' })] }), NOW);
  if (getWidgetSnapshotKey(first) === getWidgetSnapshotKey(changed)) {
    throw new Error('Expected a label change to change the snapshot key');
  }
});

Deno.test('long labels are clamped and blank labels fall back', () => {
  const snapshot = buildWidgetSnapshot(
    makeStore({ alarms: [makeAlarm({ label: 'x'.repeat(200) }), makeAlarm({ id: 'blank', label: '   ', scheduledFor: at(13) })] }),
    NOW
  );

  assertEquals(snapshot.nextAlarmLabel?.length, 80);
  assertEquals(snapshot.laterCheckpoints[0].label, 'Checkpoint');
});

Deno.test('deep links open the checkpoint, or the app when none is set', () => {
  assertEquals(buildWidgetDeepLink('abc 123'), 'socialpressurealarm://checkpoint/abc%20123');
  assertEquals(buildWidgetDeepLink(null), 'socialpressurealarm://');
});

Deno.test('local day key is zero padded', () => {
  assertEquals(getLocalDayKey(new Date(2026, 0, 5, 23, 59).getTime()), '2026-01-05');
});

Deno.test('Swift widget decoder matches the snapshot keys and App Group', () => {
  const swift = Deno.readTextFileSync(
    new URL('../targets/checkpoint-live-activity/CheckpointWidgetSnapshot.swift', import.meta.url)
  );
  const structBody = (name: string) => {
    const match = swift.match(new RegExp(`struct ${name}: Codable[^{]*\\{([\\s\\S]*?)\\n\\}`));
    if (!match) {
      throw new Error(`Missing struct ${name} in CheckpointWidgetSnapshot.swift`);
    }
    return [...match[1].matchAll(/var (\w+):/g)].map((field) => field[1]);
  };
  const snapshot = buildWidgetSnapshot(
    makeStore({
      alarms: [makeAlarm(), makeAlarm({ id: 'b', scheduledFor: at(13) })],
      failureHistory: [{ alarmId: 'b', label: 'B', scheduledFor: at(6), failedAt: at(6, 5) }],
    }),
    NOW
  );

  assertEquals(structBody('WidgetSnapshot'), Object.keys(JSON.parse(serializeWidgetSnapshot(snapshot))));
  assertEquals(structBody('WidgetCheckpoint'), Object.keys(snapshot.laterCheckpoints[0]));
  assertEquals(structBody('WidgetDay'), Object.keys(snapshot.weekDays[0]));
  // A snapshot written before these existed must still open in a new widget.
  for (const field of ['weekDays: [WidgetDay]?', 'weekKnownUntilISO: String?']) {
    if (!swift.includes(`var ${field}`)) {
      throw new Error(`Expected an optional ${field} in CheckpointWidgetSnapshot.swift`);
    }
  }

  if (!swift.includes(`appGroupID = "${WIDGET_APP_GROUP_ID}"`)) {
    throw new Error('Swift appGroupID differs from WIDGET_APP_GROUP_ID');
  }
  if (!swift.includes(`snapshotKey = "${WIDGET_SNAPSHOT_STORAGE_KEY}"`)) {
    throw new Error('Swift snapshotKey differs from WIDGET_SNAPSHOT_STORAGE_KEY');
  }
});

Deno.test('app.json grants the App Group the widgets read from', () => {
  const appConfig = JSON.parse(Deno.readTextFileSync(new URL('../app.json', import.meta.url)));
  const groups = appConfig.expo.ios.entitlements?.['com.apple.security.application-groups'];

  assertEquals(groups, [WIDGET_APP_GROUP_ID]);
});
