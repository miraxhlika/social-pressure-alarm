import {
  EMERGENCY_STOP_MS,
  EmergencyStopEvent,
  EmergencyStopState,
  getStopAnnouncement,
  getStopHaptic,
  getStopSecondsLeft,
  pickRingsToStop,
  stepEmergencyStop,
} from './emergency-stop-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const START = 1_000_000;
const CLOSED: EmergencyStopState = { phase: 'closed' };
const play = (...events: EmergencyStopEvent[]) => events.reduce(stepEmergencyStop, CLOSED);
const holding = [
  { type: 'open', way: 'hold' },
  { type: 'start', atMs: START },
] as const;
const counting = [
  { type: 'open', way: 'countdown' },
  { type: 'start', atMs: START },
] as const;

Deno.test('opening only shows what it does', () => {
  assertEquals(play({ type: 'open', way: 'hold' }), { phase: 'ready', way: 'hold' });
  assertEquals(play({ type: 'open', way: 'hold' }, { type: 'close' }), CLOSED);
});

Deno.test('nothing starts or stops while it is closed', () => {
  assertEquals(play({ type: 'start', atMs: START }, { type: 'hold-done' }, { type: 'rings-ended' }), CLOSED);
});

Deno.test('a full hold stops the alarm, and the finger lifting after it changes nothing', () => {
  assertEquals(play(...holding, { type: 'hold-done' }, { type: 'end' }), { phase: 'stopping', way: 'hold' });
});

Deno.test('letting go early goes back to the start', () => {
  const state = play(...holding, { type: 'end' });
  assertEquals(state, { phase: 'ready', way: 'hold', note: 'let-go' });
  assertEquals(getStopSecondsLeft(state, START + 9_000), 10);
  // The gesture can still report the end of a press that was already let go.
  assertEquals(stepEmergencyStop(state, { type: 'hold-done' }), state);
});

Deno.test('a hold is never ended by the clock alone', () => {
  assertEquals(play(...holding, { type: 'tick', atMs: START + 60_000 }).phase, 'running');
});

Deno.test('the countdown stops the alarm after the same time as a hold', () => {
  const tick = (ms: number) => play(...counting, { type: 'tick', atMs: START + ms }).phase;
  assertEquals(tick(EMERGENCY_STOP_MS - 1), 'running');
  assertEquals(tick(EMERGENCY_STOP_MS), 'stopping');
});

Deno.test('the countdown can be cancelled, and choosing it does not start it', () => {
  assertEquals(play(...counting, { type: 'end' }), { phase: 'ready', way: 'countdown', note: 'cancelled' });
  assertEquals(play(...counting, { type: 'close' }), CLOSED);
  assertEquals(play({ type: 'open', way: 'hold' }, { type: 'choose-countdown' }), { phase: 'ready', way: 'countdown' });
});

Deno.test('leaving the app cancels both', () => {
  assertEquals(play(...holding, { type: 'leave-app' }), { phase: 'ready', way: 'hold', note: 'left-app' });
  const left = play(...counting, { type: 'leave-app' });
  assertEquals(stepEmergencyStop(left, { type: 'tick', atMs: START + 60_000 }), left);
});

Deno.test('leaving the app does not interrupt a stop that has begun', () => {
  assertEquals(play(...holding, { type: 'hold-done' }, { type: 'leave-app' }).phase, 'stopping');
  assertEquals(play(...holding, { type: 'hold-done' }, { type: 'close' }).phase, 'stopping');
});

Deno.test('the alarm is off before anything is saved, and stays off when saving fails', () => {
  const off = play(...holding, { type: 'hold-done' }, { type: 'rings-ended' });
  assertEquals(off, { phase: 'saving' });
  assertEquals(stepEmergencyStop(off, { type: 'not-saved', reason: 'not-saved' }), {
    phase: 'unsaved',
    reason: 'not-saved',
  });
  assertEquals(stepEmergencyStop(off, { type: 'already-saving' }), CLOSED);
});

Deno.test('an alarm that could not be turned off is not called off', () => {
  const state = play(...holding, { type: 'hold-done' }, { type: 'rings-still-on' });
  assertEquals(state, { phase: 'ready', way: 'hold', note: 'still-on' });
  assertEquals(stepEmergencyStop(state, { type: 'start', atMs: START }).phase, 'running');
});

Deno.test('seconds left count down from 10 and never show 0 before it is over', () => {
  const state = play(...holding);
  const left = (ms: number) => getStopSecondsLeft(state, START + ms);
  assertEquals([left(0), left(1), left(1_000), left(9_001), left(12_000)], [10, 10, 9, 1, 1]);
  // The phone's clock was set back during the hold.
  assertEquals(left(-5_000), 10);
});

Deno.test('ticks get firmer and never softer', () => {
  const strength = { selection: 0, tap: 1, medium: 2 };
  const ticks = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((seconds) => strength[getStopHaptic(seconds)]);
  assertEquals(ticks, [...ticks].sort());
  assertEquals([ticks[0], ticks[9]], [0, 2]);
});

Deno.test('only a few seconds are spoken', () => {
  assertEquals(
    [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(getStopAnnouncement),
    [null, null, null, null, null, '5 seconds left', null, '3', '2', '1']
  );
});

const MINUTE = 60_000;
const rings = [
  { id: 'weekly', ownerId: 'wake', isRinging: true },
  { id: 'second', ownerId: 'wake', isRinging: false, firesAtMs: START + 2 * MINUTE },
  { id: 'fourth', ownerId: 'wake', isRinging: false, firesAtMs: START + 4 * MINUTE },
  { id: 'tomorrow', ownerId: 'wake', isRinging: false, firesAtMs: START + 24 * 60 * MINUTE },
  { id: 'other', ownerId: 'gym', isRinging: true, firesAtMs: START },
  { id: 'test', isRinging: true, firesAtMs: START },
];

Deno.test('stopping by hand ends this run and leaves later runs and other alarms alone', () => {
  const run = { scheduledFor: new Date(START).toISOString(), gracePeriodSeconds: 300 };
  assertEquals(pickRingsToStop(rings, 'wake', run, START), { cancelIds: ['second', 'fourth'], silenceIds: ['weekly'] });
});

Deno.test('a retry that overlaps the next run leaves that run its rings', () => {
  const run = { scheduledFor: new Date(START).toISOString(), gracePeriodSeconds: 600 };
  const slot = (runMs: number, offset: number) => `${new Date(runMs).toISOString()}+${offset}`;
  const held = [
    { id: 'this', ownerId: 'wake', slot: slot(START, 120), isRinging: false, firesAtMs: START + 2 * MINUTE },
    { id: 'next', ownerId: 'wake', slot: slot(START + 3 * MINUTE, 120), isRinging: false, firesAtMs: START + 5 * MINUTE },
  ];
  assertEquals(pickRingsToStop(held, 'wake', run, START), { cancelIds: ['this'], silenceIds: [] });
});

Deno.test('it works without knowing the run', () => {
  assertEquals(pickRingsToStop(rings, 'wake', null, START), { cancelIds: ['second', 'fourth'], silenceIds: ['weekly'] });
  assertEquals(pickRingsToStop(rings, 'gone', null, START), { cancelIds: [], silenceIds: [] });
});

Deno.test('a weekly alarm that is not ringing is left alone', () => {
  assertEquals(pickRingsToStop([{ ...rings[0], isRinging: false }], 'wake', null, START), {
    cancelIds: [],
    silenceIds: [],
  });
});
