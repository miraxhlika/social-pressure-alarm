import type { Alarm, RepeatWeekday } from '../types/alarm.ts';
import {
  chooseRepeats,
  findOpenedRing,
  getNextRingAt,
  getNextRingMoment,
  getRegisteredRings,
  getRingSlot,
  getRingToGiveUp,
  getRingsInProgress,
  getStartedRuns,
  isOutdated,
  isRingOfRun,
  matchRings,
  parseRingSlot,
  planRings,
  planSpacedRings,
  type HeldRing,
  type PlannedRing,
} from './alarm-engine-plan.ts';
import { createNextOccurrenceDate, getRepeatRule } from './alarm-schedule.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function createAlarm(overrides: Partial<Alarm> = {}): Alarm {
  return {
    id: 'wake',
    hour: 7,
    minute: 0,
    label: 'Wake up',
    useCaseType: 'wake_up',
    completionMethod: 'confirm',
    expectedQrPayload: '',
    attention: 'alarm',
    repeatSchedule: 'daily',
    timezone: 'UTC',
    scheduleRevision: 1,
    gracePeriodSeconds: 2100,
    isActive: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function plan(now: string, scheduledFor: string, overrides: Partial<Alarm> = {}) {
  return planRings(createAlarm(overrides), new Date(scheduledFor), new Date(now));
}

const getSlots = (rings: readonly PlannedRing[]) => rings.map((ring) => ring.slot);

/** As if iOS held these rings. */
function hold(ownerId: string, rings: readonly PlannedRing[]): HeldRing[] {
  return rings.map((ring) => ({
    id: `${ownerId}/${ring.slot}`,
    ownerId,
    slot: ring.slot,
    signature: ring.signature,
    isRinging: false,
    ...ring.time,
  }));
}

// 15 Dec 2026 is a Tuesday.
Deno.test('a daily alarm has one weekly ring for every day, so it never runs out', () => {
  const { firstRings, weekly, datedMs } = plan('2026-12-15T06:00:00Z', '2026-12-15T07:00:00Z');

  assertEquals(getSlots(firstRings), ['weekly']);
  assertEquals(firstRings[0].time, { weekly: { hour: 7, minute: 0, days: [0, 1, 2, 3, 4, 5, 6] } });
  assertEquals(firstRings[0].dueAtMs, Date.parse('2026-12-15T07:00:00Z'));
  assertEquals(weekly, { hour: 7, minute: 0, days: [0, 1, 2, 3, 4, 5, 6] });
  assertEquals(datedMs, []);
});

Deno.test('the next three runs each have one backup, with no chain behind an untouched alert', () => {
  const { repeats } = plan('2026-12-15T06:00:00Z', '2026-12-15T07:00:00Z');

  assertEquals(getSlots(repeats), [
    '2026-12-15T07:00:00.000Z+960',
    '2026-12-16T07:00:00.000Z+960',
    '2026-12-17T07:00:00.000Z+960',
  ]);
  assertEquals(repeats[0].time, { firesAtMs: Date.parse('2026-12-15T07:16:00Z') });
});

Deno.test('repeats follow the chosen days', () => {
  const { repeats } = plan('2026-12-15T06:00:00Z', '2026-12-16T07:00:00Z', {
    repeatSchedule: 'custom',
    repeatDays: [1, 3],
  });

  assertEquals(
    [...new Set(repeats.map((ring) => ring.slot.slice(0, 10)))],
    ['2026-12-16', '2026-12-21', '2026-12-23']
  );
});

Deno.test('a run checked in early or skipped does not ring', () => {
  const { firstRings, repeats, datedMs } = plan('2026-12-15T06:50:00Z', '2026-12-16T07:00:00Z');

  assertEquals(firstRings[0].time, { weekly: { hour: 7, minute: 0, days: [0, 1, 3, 4, 5, 6] } });
  // Tuesdays carry on from next week with dates.
  assertEquals(datedMs.length, 7);
  assertEquals(new Date(datedMs[0]).toISOString(), '2026-12-22T07:00:00.000Z');
  assertEquals([...firstRings, ...repeats].some((ring) => ring.slot.startsWith('2026-12-15')), false);
});

Deno.test('a paused alarm has no weekly ring, and the run it resumes on matters most', () => {
  const { firstRings, repeats, weekly } = plan('2026-12-15T12:00:00Z', '2027-01-04T07:00:00Z');

  assertEquals(weekly, undefined);
  assertEquals(firstRings.length, 7);
  assertEquals(firstRings[0].slot, '2027-01-04T07:00:00.000Z+0');
  assertEquals(firstRings.map((ring) => ring.isEssential), [true, false, false, false, false, false, false]);
  assertEquals(
    [...firstRings, ...repeats].some((ring) => ring.dueAtMs < Date.parse('2027-01-04T07:00:00Z')),
    false
  );
});

Deno.test('a one-time alarm rings on its date and again within its window', () => {
  const { firstRings, repeats, weekly, datedMs } = plan('2026-12-15T12:00:00Z', '2026-12-20T07:00:00Z', {
    repeatSchedule: 'once',
    gracePeriodSeconds: 3 * 60 * 60,
  });

  assertEquals(weekly, undefined);
  assertEquals(datedMs, [Date.parse('2026-12-20T07:00:00Z')]);
  assertEquals(getSlots(firstRings), ['2026-12-20T07:00:00.000Z+0']);
  assertEquals(firstRings[0].isEssential, true);
  assertEquals(repeats.map((ring) => ring.dueAtMs - Date.parse('2026-12-20T07:00:00Z')), [
    960_000,
  ]);
});

Deno.test('a next run on a day the alarm does not repeat gets its own ring', () => {
  const { firstRings } = plan('2026-12-14T08:00:00Z', '2026-12-15T07:00:00Z', {
    repeatSchedule: 'custom',
    repeatDays: [1, 4],
  });

  assertEquals(getSlots(firstRings), ['weekly', '2026-12-15T07:00:00.000Z+0']);
  assertEquals(firstRings.every((ring) => ring.isEssential), true);
});

Deno.test('trying again now rings in two minutes, then as far apart as any other rings', () => {
  const now = '2026-12-15T08:10:00Z';
  const { firstRings, repeats } = plan(now, now);

  assertEquals(getSlots(firstRings), ['weekly']);
  assertEquals(getSlots(repeats).slice(0, 4), [
    '2026-12-15T08:10:00.000Z+120',
    '2026-12-15T08:10:00.000Z+1080',
    '2026-12-16T07:00:00.000Z+960',
    '2026-12-17T07:00:00.000Z+960',
  ]);

  const once = plan(now, now, { repeatSchedule: 'once', gracePeriodSeconds: 300 });
  assertEquals([getSlots(once.firstRings), getSlots(once.repeats)], [[], ['2026-12-15T08:10:00.000Z+120']]);
  // A window that short still leaves a minute after its ring.
  assertEquals(
    getSlots(plan(now, now, { repeatSchedule: 'once', gracePeriodSeconds: 150 }).repeats),
    ['2026-12-15T08:10:00.000Z+90']
  );
});

Deno.test('dated rings keep the wall clock across a clock change', () => {
  // New York moves its clocks forward on 14 Mar 2027.
  const { repeats } = plan('2027-03-13T11:00:00Z', '2027-03-13T12:00:00Z', { timezone: 'America/New_York' });

  assertEquals(getSlots(repeats)[1], '2027-03-14T11:00:00.000Z+960');
});

Deno.test('a ring is replaced when its name, time, window or revision changes, and otherwise stays', () => {
  const now = '2026-12-15T06:00:00Z';
  const run = '2026-12-15T07:00:00Z';
  const getSignatures = (overrides: Partial<Alarm> = {}) => {
    const { firstRings, repeats } = plan(now, run, overrides);
    return [firstRings[0].signature, repeats[0].signature];
  };
  const [weekly, repeat] = getSignatures();

  assertEquals(getSignatures({ notes: 'Other notes' }), [weekly, repeat]);
  for (const change of [{ label: 'Up' }, { scheduleRevision: 2 }, { gracePeriodSeconds: 2160 }]) {
    const [nextWeekly, nextRepeat] = getSignatures(change);
    assertEquals([nextWeekly === weekly, nextRepeat === repeat], [false, false]);
  }
  assertEquals(getSignatures({ minute: 5 })[0] === weekly, false);
  assertEquals(getSignatures({ repeatSchedule: 'weekdays' })[0] === weekly, false);
});

Deno.test('slots say which run a ring belongs to', () => {
  const runMs = Date.parse('2026-12-15T07:00:00Z');

  assertEquals(parseRingSlot(getRingSlot(runMs, 120)), { runMs, offsetSeconds: 120 });
  for (const slot of [undefined, 'weekly', '', '+120', 'soon+120', '2026-12-15T07:00:00.000Z+']) {
    assertEquals(parseRingSlot(slot), null);
  }
  assertEquals(isRingOfRun({ slot: getRingSlot(runMs, 0) }, runMs), true);
  assertEquals(isRingOfRun({ slot: getRingSlot(runMs + 1000, 0) }, runMs), false);
  assertEquals(isRingOfRun({ slot: 'weekly' }, runMs), false);
});

Deno.test('matching keeps equal rings and leaves changed, old and double ones over', () => {
  const { firstRings, repeats } = plan('2026-12-15T06:00:00Z', '2026-12-15T07:00:00Z');
  const desired = [...firstRings, ...repeats];
  const held = hold('wake', desired);
  const changed = { ...held[1], signature: 'old' };
  const double = { ...held[0], id: 'double' };
  const other = { ...held[0], id: 'other', ownerId: 'gym' };
  const test = { id: 'test', isRinging: false };
  const { kept, obsolete } = matchRings('wake', desired, [held[0], double, changed, other, test]);

  assertEquals([...kept.values()].map((ring) => ring.id), [held[0].id]);
  assertEquals(obsolete.map((ring) => ring.id), ['double', changed.id]);
});

Deno.test('with room for all, nothing is dropped', () => {
  const now = Date.parse('2026-12-15T06:00:00Z');
  const mine = plan('2026-12-15T06:00:00Z', '2026-12-15T07:00:00Z');
  const choice = chooseRepeats({ ownerId: 'wake', plan: mine, held: [], limit: 48, now });

  assertEquals(choice.repeats, mine.repeats);
  assertEquals(choice.evicted, []);
});

Deno.test('the nearest run of each checkpoint comes before a later run of any', () => {
  const now = Date.parse('2026-12-15T06:00:00Z');
  const wake = plan('2026-12-15T06:00:00Z', '2026-12-15T07:00:00Z');
  const gym = plan('2026-12-15T06:00:00Z', '2026-12-20T09:00:00Z', {
    id: 'gym',
    hour: 9,
    repeatSchedule: 'custom',
    repeatDays: [0],
  });
  const held = hold('wake', [...wake.firstRings, ...wake.repeats]);
  // Two first rings leave room for four backups.
  const choice = chooseRepeats({ ownerId: 'gym', plan: gym, held, limit: 6, now });

  assertEquals(choice.repeats.length, 2);
  assertEquals(choice.repeats.map((ring) => ring.slot.slice(0, 10)), ['2026-12-20', '2026-12-27']);
  assertEquals(choice.evicted.map((ring) => ring.slot), [
    '2026-12-17T07:00:00.000Z+960',
  ]);

  // Doing the same again for either one changes nothing.
  const evictedIds = choice.evicted.map((ring) => ring.id);
  const settled = [
    ...held.filter((ring) => !evictedIds.includes(ring.id)),
    ...hold('gym', [...gym.firstRings, ...choice.repeats]),
  ];
  const wakeAgain = chooseRepeats({ ownerId: 'wake', plan: wake, held: settled, limit: 6, now });
  assertEquals(getSlots(wakeAgain.repeats), getSlots(wake.repeats).slice(0, 2));
  assertEquals(wakeAgain.evicted, []);
  assertEquals(chooseRepeats({ ownerId: 'gym', plan: gym, held: settled, limit: 6, now }).evicted, []);
});

Deno.test('first rings, ring tests and a run that is open are never dropped for repeats', () => {
  const now = Date.parse('2026-12-15T07:01:00Z');
  const open = hold('open', [
    ...plan('2026-12-15T06:00:00Z', '2026-12-15T07:00:00Z', { id: 'open', repeatSchedule: 'once' }).repeats,
  ]);
  const held: HeldRing[] = [...open, { id: 'test', isRinging: false, firesAtMs: now + 60_000 }];
  const mine = plan('2026-12-15T07:01:00Z', '2026-12-16T07:00:00Z');
  const choice = chooseRepeats({ ownerId: 'wake', plan: mine, held, limit: 3, now });

  assertEquals(choice, { repeats: [], evicted: [] });
});

Deno.test('when iOS is full, a first ring takes the place of the least important repeat', () => {
  const now = Date.parse('2026-12-15T06:00:00Z');
  const wake = plan('2026-12-15T06:00:00Z', '2026-12-15T07:00:00Z');
  const gym = plan('2026-12-15T06:00:00Z', '2026-12-15T09:00:00Z', { id: 'gym', hour: 9 });
  const held = hold('wake', [...wake.firstRings, ...wake.repeats]);
  const giveUp = (wanted: PlannedRing, heldNow: HeldRing[]) =>
    getRingToGiveUp({ ownerId: 'gym', desired: [...gym.firstRings, ...gym.repeats], wanted, held: heldNow, now })?.slot;

  assertEquals(giveUp(gym.firstRings[0], held), '2026-12-17T07:00:00.000Z+960');
  // A repeat only takes the place of a less important one.
  assertEquals(giveUp(gym.repeats[0], held), '2026-12-17T07:00:00.000Z+960');
  assertEquals(giveUp(gym.repeats[2], held), undefined);
  // First rings of others are never given up.
  assertEquals(giveUp(gym.firstRings[0], hold('wake', wake.firstRings)), undefined);
});

Deno.test('rings about to be replaced go before anything else, and an old first ring only for a first ring', () => {
  const now = Date.parse('2026-12-15T06:00:00Z');
  const before = plan('2026-12-15T06:00:00Z', '2026-12-15T07:00:00Z');
  const after = plan('2026-12-15T06:00:00Z', '2026-12-15T07:00:00Z', { scheduleRevision: 2 });
  const desired = [...after.firstRings, ...after.repeats];
  const giveUp = (wanted: PlannedRing, held: HeldRing[]) =>
    getRingToGiveUp({ ownerId: 'wake', desired, wanted, held, now })?.slot;

  assertEquals(
    parseRingSlot(giveUp(after.firstRings[0], hold('wake', [...before.firstRings, ...before.repeats])))?.offsetSeconds !== 0,
    true
  );
  assertEquals(giveUp(after.firstRings[0], hold('wake', before.firstRings)), 'weekly');
  assertEquals(giveUp(after.repeats[0], hold('wake', before.firstRings)), undefined);
});

Deno.test('the next ring in a run is the first one still to come', () => {
  const run = Date.parse('2026-12-15T07:00:00Z');
  const { firstRings, repeats } = plan('2026-12-15T06:00:00Z', '2026-12-15T07:00:00Z');
  const alarm = { id: 'wake', scheduledFor: '2026-12-15T07:00:00.000Z', gracePeriodSeconds: 2100 };
  const held = [...hold('wake', [...firstRings, ...repeats]), ...hold('gym', repeats)];

  assertEquals(getNextRingAt(alarm, held, run - 60_000), run);
  assertEquals(getNextRingAt(alarm, held, run + 1_000), run + 960_000);
  assertEquals(getNextRingAt(alarm, held, run + 960_000), null);
  // Tomorrow's rings are not part of this run.
  assertEquals(getNextRingAt(alarm, held, run + 1_920_000), null);
  // One set after a Stop counts like any other.
  const followUp = { id: 'follow-up', ownerId: 'wake', slot: getRingSlot(run, 137), isRinging: false, firesAtMs: run + 137_000 };
  assertEquals(getNextRingAt(alarm, [...held, followUp], run + 1_000), run + 137_000);
  assertEquals(getNextRingAt(alarm, [], run - 60_000), null);
  assertEquals(getNextRingAt({ ...alarm, scheduledFor: undefined }, held, run), null);
});

Deno.test('the open app follows the start of a run and whatever iOS holds after it', () => {
  const run = Date.parse('2026-12-15T07:00:00Z');
  const wake = createAlarm({ scheduledFor: '2026-12-15T07:00:00.000Z' });
  const off = createAlarm({ id: 'off', isActive: false, scheduledFor: '2026-12-15T06:30:00.000Z' });
  const followUp = (isRinging: boolean, ownerId = 'wake'): HeldRing => ({
    id: ownerId,
    ownerId,
    slot: getRingSlot(run, 137),
    firesAtMs: run + 137_000,
    isRinging,
  });

  assertEquals(getNextRingMoment([wake, off], [], run - 5_000), run);
  assertEquals(getNextRingMoment([wake], [], run), null);
  assertEquals(getNextRingMoment([wake], [followUp(false)], run), run + 137_000);
  assertEquals(getNextRingMoment([wake, off], [followUp(false, 'off'), followUp(false, 'gone')], run), null);

  assertEquals(findOpenedRing([wake, off], [], run - 1_000, run)?.id, 'wake');
  assertEquals(findOpenedRing([wake], [followUp(false)], run, run + 60_000), null);
  assertEquals(findOpenedRing([wake], [followUp(true)], run + 60_000, run + 137_300)?.id, 'wake');
  assertEquals(findOpenedRing([wake], [followUp(true, 'gone')], run + 60_000, run + 137_300), null);
  // The time of a ring that has made way for another one means nothing.
  assertEquals(findOpenedRing([wake], [], run + 950_000, run + 961_000), null);
  // The window has closed.
  assertEquals(findOpenedRing([wake], [followUp(true)], run - 1_000, run + 2_101_000), null);
});

type SpacedOptions = { now?: string; timezone?: string; isOutdated?: (ring: HeldRing) => boolean };

function space(overrides: Partial<Alarm>, held: readonly HeldRing[], options: SpacedOptions = {}) {
  const alarm = createAlarm(overrides);
  return planSpacedRings({
    alarm,
    scheduledFor: new Date(alarm.scheduledFor!),
    now: new Date(options.now ?? '2026-12-15T06:00:00Z'),
    held,
    timezone: options.timezone ?? 'UTC',
    isOutdated: options.isOutdated,
  });
}

/** The rings of a checkpoint that had the phone to itself. */
function holdAll(overrides: Partial<Alarm>, options?: SpacedOptions) {
  const { plan: spaced } = space(overrides, [], options);
  return hold(overrides.id!, [...spaced.firstRings, ...spaced.repeats]);
}

const RUN = '2026-12-15T07:00:00.000Z';

Deno.test('registrations keep the opening ring first even if iOS lists a repeat first', () => {
  const [weekly] = holdAll({ id: 'wake', scheduledFor: RUN });
  const repeat = { id: 'repeat', isRinging: false, ownerId: 'wake', slot: getRingSlot(Date.parse(RUN), 960) };
  const followUp = { ...repeat, id: 'after-stop' };
  const ordered = getRegisteredRings(
    [repeat, followUp, weekly],
    [weekly.id, 'no-longer-held', repeat.id],
    [followUp, repeat]
  );
  assertEquals(ordered, [weekly, repeat, followUp]);
});

Deno.test('when a run opens during scheduling, its weekly Stop and dated follow-up belong to the live run', () => {
  const run = Date.parse(RUN);
  const [weekly] = holdAll({ id: 'wake', scheduledFor: RUN });
  const ringing = { ...weekly, isRinging: true };
  const followUp = {
    id: 'after-stop',
    ownerId: weekly.ownerId,
    signature: weekly.signature,
    slot: getRingSlot(run, 137),
    firesAtMs: run + 137_000,
    isRinging: false,
  };
  const held = [ringing, followUp, { ...followUp, slot: getRingSlot(run - 86_400_000, 137) }];
  assertEquals(getRingsInProgress(held, run, run - 1), []);
  assertEquals(getRingsInProgress(held, run, run + 17_000), [ringing, followUp]);
});

Deno.test('alone, a checkpoint keeps all its rings', () => {
  const { plan: spaced, crowdedRuns, inTheWay, isNextRunCrowded } = space({ scheduledFor: RUN }, []);
  assertEquals(spaced, plan('2026-12-15T06:00:00Z', RUN));
  assertEquals([crowdedRuns, inTheWay, isNextRunCrowded], [[], [], false]);
});

Deno.test('a first ring under 16 minutes from one that is set makes way, at 16 it stays', () => {
  const wake = holdAll({ id: 'wake', scheduledFor: RUN });

  for (const [minute, isCrowded] of [[0, true], [15, true], [16, false]] as const) {
    const scheduledFor = new Date(Date.parse(RUN) + minute * 60_000).toISOString();
    assertEquals(space({ id: 'gym', minute, scheduledFor }, wake).isNextRunCrowded, isCrowded);
    assertEquals(space({ id: 'gym', minute, scheduledFor, repeatSchedule: 'once' }, wake).isNextRunCrowded, isCrowded);
  }

  assertEquals(space({ id: 'gym', hour: 6, minute: 45, scheduledFor: '2026-12-15T06:45:00.000Z' }, wake).isNextRunCrowded, true);
  // As soon as the other is gone, it is an alarm again.
  assertEquals(space({ id: 'gym', scheduledFor: RUN }, []).isNextRunCrowded, false);
  // The one that is set doesn't notice the one that made way.
  assertEquals(space({ id: 'wake', scheduledFor: RUN }, wake).crowdedRuns, []);
});

Deno.test('only the days that are too close are left to a reminder', () => {
  const saturday = holdAll({ id: 'gym', minute: 10, repeatSchedule: 'custom', repeatDays: [6], scheduledFor: '2026-12-19T07:10:00.000Z' });
  const { plan: spaced, crowdedRuns, isNextRunCrowded } = space({ scheduledFor: RUN }, saturday);

  assertEquals(isNextRunCrowded, false);
  assertEquals(spaced.weekly?.days, [0, 1, 2, 3, 4, 5]);
  assertEquals(getSlots(spaced.firstRings), ['weekly']);
  assertEquals(crowdedRuns.length, 7);
  assertEquals(crowdedRuns[0].toISOString(), '2026-12-19T07:00:00.000Z');
  assertEquals(spaced.datedMs, []);
});

Deno.test('one date far ahead takes only that date from a daily alarm', () => {
  const once = holdAll({ id: 'gym', minute: 5, repeatSchedule: 'once', scheduledFor: '2027-01-12T07:05:00.000Z' });
  const { plan: spaced, crowdedRuns } = space({ scheduledFor: RUN }, once);

  assertEquals(crowdedRuns.map((run) => run.toISOString()), ['2027-01-12T07:00:00.000Z']);
  assertEquals(spaced.weekly?.days, [0, 1, 3, 4, 5, 6]);
  assertEquals(spaced.datedMs.length, 6);
  assertEquals(spaced.firstRings.some((ring) => ring.slot.startsWith('2027-01-12')), false);
});

Deno.test('no repeat is left in a run that has no first ring', () => {
  const wednesday = holdAll({ id: 'gym', minute: 10, repeatSchedule: 'custom', repeatDays: [3], scheduledFor: '2026-12-16T07:10:00.000Z' });
  const { plan: spaced } = space({ scheduledFor: RUN }, wednesday);
  assertEquals([...new Set(spaced.repeats.map((ring) => ring.slot.slice(0, 10)))], ['2026-12-15', '2026-12-17']);
});

Deno.test('when both are set, the ids decide, so only one makes way', () => {
  const rings = [...holdAll({ id: 'a', scheduledFor: RUN }), ...holdAll({ id: 'b', scheduledFor: RUN })];
  assertEquals(space({ id: 'a', scheduledFor: RUN }, rings).isNextRunCrowded, false);
  assertEquals(space({ id: 'b', scheduledFor: RUN }, rings).isNextRunCrowded, true);
});

Deno.test('a repeat is left out near a first ring or a repeat of another checkpoint', () => {
  const at = (minute: number) => new Date(Date.parse(RUN) + minute * 60_000).toISOString();
  const today = (rings: readonly PlannedRing[]) => getSlots(rings).filter((slot) => slot.startsWith('2026-12-15'));

  // Its first ring is 4 minutes after +16.
  const gym = holdAll({ id: 'gym', minute: 20, scheduledFor: at(20) });
  assertEquals(today(space({ scheduledFor: RUN }, gym).plan.repeats), []);
  // Far enough from +16.
  const late = holdAll({ id: 'gym', minute: 40, repeatSchedule: 'once', scheduledFor: at(40) });
  assertEquals(today(space({ scheduledFor: RUN }, late).plan.repeats), [`${RUN}+960`]);
});

Deno.test('a new first ring takes the place of repeats, also in an open run', () => {
  const wake = holdAll({ id: 'wake', scheduledFor: RUN });
  // Also clear a legacy second backup left by an older build.
  wake.push({ id: 'old', ownerId: 'wake', slot: getRingSlot(Date.parse(RUN), 1920), firesAtMs: Date.parse(RUN) + 1_920_000, isRinging: false });
  const gym = { id: 'gym', minute: 20, repeatSchedule: 'once', scheduledFor: '2026-12-15T07:20:00.000Z' } as const;
  assertEquals(space(gym, wake).inTheWay.map((ring) => ring.slot), [`${RUN}+960`, `${RUN}+1920`]);

  const now = '2026-12-15T07:03:00Z';
  assertEquals(space(gym, wake, { now }).inTheWay.map((ring) => ring.slot), [`${RUN}+960`, `${RUN}+1920`]);
});

Deno.test('a follow-up may ring 5 minutes before another alarm, and 16 after it', () => {
  const now = '2026-12-15T07:12:00Z';
  const gym = { id: 'gym', minute: 30, scheduledFor: '2026-12-15T07:30:00.000Z' } as const;
  const followUp = (offset: number): HeldRing => ({
    id: 'follow-up',
    ownerId: 'wake',
    slot: getRingSlot(Date.parse(RUN), offset),
    firesAtMs: Date.parse(RUN) + offset * 1000,
    isRinging: false,
  });
  const inTheWay = (offset: number) => space(gym, [followUp(offset)], { now }).inTheWay.length;

  // The other alarm is due at +1800.
  assertEquals([inTheWay(1500), inTheWay(1501), inTheWay(2759), inTheWay(2760)], [0, 1, 1, 0]);
  // A backup set in advance still keeps the whole distance.
  assertEquals(inTheWay(960), 1);
});

Deno.test('a retry waits for the rings of others instead of being left out', () => {
  const now = '2026-12-15T08:10:00.500Z';
  const retry = { scheduledFor: now, gracePeriodSeconds: 3600 } as const;
  const gym = holdAll({ id: 'gym', hour: 8, minute: 20, gracePeriodSeconds: 300, scheduledFor: '2026-12-15T08:20:00.000Z' });
  const { plan: spaced, isNextRunCrowded } = space(retry, gym, { now });
  const dues = spaced.repeats.filter((ring) => ring.slot.startsWith('2026-12-15')).map((ring) => ring.dueAtMs);

  assertEquals(isNextRunCrowded, false);
  assertEquals(dues[0] >= Date.parse('2026-12-15T08:36:00Z') && dues[0] < Date.parse('2026-12-15T08:36:01Z'), true);
  assertEquals(dues.slice(1).every((due, index) => due - dues[index] >= 16 * 60_000), true);
  // Its own next run counts as well.
  const early = '2026-12-15T06:55:00.000Z';
  const own = space({ ...retry, scheduledFor: early }, [], { now: early }).plan.repeats[0];
  assertEquals(own.slot, `${early}+1260`);
});

Deno.test('rings that are about to be replaced are not in the way', () => {
  const alarm = createAlarm({ id: 'gym', hour: 9, scheduledFor: '2026-12-15T09:00:00.000Z' });
  const before = holdAll({ id: 'gym', scheduledFor: RUN });
  const isRingOutdated = (ring: HeldRing) => isOutdated(ring, alarm);

  assertEquals(space({ scheduledFor: RUN }, before).isNextRunCrowded, true);
  assertEquals(space({ scheduledFor: RUN }, before, { isOutdated: isRingOutdated }).isNextRunCrowded, false);

  const after = holdAll({ id: 'gym', hour: 9, scheduledFor: '2026-12-15T09:00:00.000Z' });
  assertEquals(before.every(isRingOutdated), true);
  assertEquals(after.some(isRingOutdated), false);
});

Deno.test('a clock change is not mistaken for distance', () => {
  // New York skips from 2:00 to 3:00 on 14 Mar 2027: 1:55 and 3:05 are 10 minutes apart.
  const timezone = 'America/New_York';
  const now = '2027-03-13T12:00:00Z';
  const early = holdAll({ id: 'early', hour: 1, minute: 55, timezone, scheduledFor: '2027-03-14T06:55:00.000Z' }, { now, timezone });
  const late = { id: 'late', hour: 3, minute: 5, timezone, scheduledFor: '2027-03-14T07:05:00.000Z' };
  const { crowdedRuns, isNextRunCrowded } = space(late, early, { now, timezone });

  assertEquals(isNextRunCrowded, true);
  // The other days have an hour between them.
  assertEquals(crowdedRuns.map((run) => run.toISOString()), ['2027-03-14T07:05:00.000Z']);
});

Deno.test('the runs of a ring that have started are known from its slot or its days', () => {
  const now = Date.parse('2026-12-15T07:05:00Z');
  const held = holdAll({ id: 'wake', scheduledFor: RUN });
  assertEquals(getStartedRuns(held, now, 'UTC').map((run) => new Date(run).toISOString()), [RUN]);
  assertEquals(getStartedRuns(held, now - 10 * 60_000, 'UTC'), []);
});

/** Every moment a held ring comes due in the next days, in order. */
function getDueMoments(held: readonly HeldRing[], now: number, days: number, timezone: string) {
  const end = now + days * 24 * 60 * 60_000;
  return held
    .flatMap(({ firesAtMs, weekly }) => {
      if (firesAtMs !== undefined) {
        return [firesAtMs];
      }

      const moments: number[] = [];
      let next = now;
      while (weekly && next < end) {
        next = createNextOccurrenceDate(
          weekly.hour,
          weekly.minute,
          { days: weekly.days as RepeatWeekday[] },
          new Date(next),
          timezone
        ).getTime();
        moments.push(next);
      }
      return moments;
    })
    .filter((moment) => moment > now && moment <= end)
    .sort((left, right) => left - right);
}

Deno.test('however checkpoints are combined, no two rings come within 16 minutes, and setting them again changes nothing', () => {
  // Each starts shortly before a clock change or none, and the second zone is where the phone is after a flight.
  const situations = [
    ['2026-12-14T10:00:00Z', 'Europe/Berlin', 'Asia/Kolkata'],
    ['2027-03-12T15:00:00Z', 'America/New_York', 'America/Los_Angeles'],
    ['2027-11-05T15:00:00Z', 'America/New_York', 'Europe/Berlin'],
  ] as const;

  for (let round = 0; round < 60; round += 1) {
    const [start, home, away] = situations[round % situations.length];
    const now = new Date(start);
    let held: HeldRing[] = [];

    /** What the engine does for one checkpoint. */
    const set = (alarm: Alarm, timezone: string) => {
      const { plan: spaced, inTheWay, isNextRunCrowded } = planSpacedRings({
        alarm,
        scheduledFor: new Date(alarm.scheduledFor!),
        now,
        held,
        timezone,
      });
      const rings = isNextRunCrowded ? [] : [...spaced.firstRings, ...spaced.repeats];
      held = [
        ...held.filter((ring) => ring.ownerId !== alarm.id && !(rings.length > 0 && inTheWay.includes(ring))),
        ...hold(alarm.id, rings),
      ];
    };

    const create = (timezone: string) =>
      Array.from({ length: 5 }, (_, index) => {
        const pick = (salt: number, count: number) => (round * 7 + index * 13 + salt * (round + index * 5)) % count;
        const schedule = {
          hour: 1 + pick(1, 3),
          minute: pick(2, 12) * 5,
          repeatSchedule: (['daily', 'weekdays', 'custom', 'once'] as const)[pick(3, 4)],
          repeatDays: [0, 2, 6] as RepeatWeekday[],
          timezone,
        };
        let next = createNextOccurrenceDate(schedule.hour, schedule.minute, getRepeatRule(schedule), now, timezone);
        // Every third one has its next run dealt with already.
        if (index % 3 === 2 && schedule.repeatSchedule !== 'once') {
          next = createNextOccurrenceDate(schedule.hour, schedule.minute, getRepeatRule(schedule), next, timezone);
        }
        return createAlarm({
          ...schedule,
          id: `checkpoint-${index}`,
          gracePeriodSeconds: [300, 1080, 2100, 3600][pick(4, 4)],
          scheduledFor: next.toISOString(),
        });
      });

    // The first zone's rings are still held when the ones for the second are set.
    for (const timezone of [home, away]) {
      const alarms = create(timezone);
      for (let load = 0; load < 2; load += 1) {
        alarms.forEach((alarm) => set(alarm, timezone));
      }

      const settled = held.map((ring) => ring.id).sort();
      alarms.forEach((alarm) => set(alarm, timezone));
      assertEquals(held.map((ring) => ring.id).sort(), settled);

      const moments = getDueMoments(held, now.getTime(), 7, timezone);
      const gaps = moments.slice(1).map((moment, index) => (moment - moments[index]) / 60_000);
      assertEquals([round, timezone, moments.length > 0, gaps.filter((gap) => gap < 16)], [round, timezone, true, []]);
    }
  }
});

Deno.test('a checkpoint replaces old default-tone rings with the bundled alarm sound', () => {
  const { firstRings, repeats } = plan('2026-12-15T06:00Z', '2026-12-15T07:00Z');
  assertEquals([...firstRings, ...repeats].every((ring) => ring.signature.includes('|crisp_beacon.wav|')), true);
});
