import {
  addStepReading,
  getCatchUpMs,
  getStepAnnouncement,
  getStepDelayMs,
  getStepsStart,
  getWalkFallbackNote,
  getWalkMode,
  hasWalkedEnough,
  shouldTapForSteps,
  startStepCount,
  STEP_ANSWER_WAIT_MS,
  STEPS_TO_WALK,
} from './checkpoint-steps-plan';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const RUN = '2026-12-28T07:00:00.000Z';
const at = (time: string) => new Date(`2026-12-28T${time}Z`).getTime();

Deno.test('steps count from the start of the run, not from before it', () => {
  assertEquals(getStepsStart(RUN, at('07:00:00')), at('07:00:00'));
  assertEquals(getStepsStart(RUN, at('07:09:00')), at('07:00:00'));
});

Deno.test('checking in early counts from when that became possible', () => {
  assertEquals(getStepsStart(RUN, at('06:50:00')), at('06:45:00'));
  // A clock that is off, or a run without a time, must not count steps from the past.
  assertEquals(getStepsStart(RUN, at('06:30:00')), at('06:30:00'));
  assertEquals(getStepsStart(undefined, at('06:30:00')), at('06:30:00'));
  assertEquals(getStepsStart('soon', at('06:30:00')), at('06:30:00'));
});

Deno.test('the count never goes down', () => {
  const since = at('07:00:00');
  const read = (count: number[], steps: number) =>
    [...count, addStepReading({ sinceMs: since, steps: count.at(-1) ?? 0 }, { sinceMs: since, steps }).steps];

  // 12 from the history, then the live count starts lower and passes it.
  assertEquals([12, 8, 11, 16.8, Number.NaN, -3, 31].reduce(read, [] as number[]), [12, 12, 12, 16, 16, 16, 31]);
});

Deno.test('a reading for another run is ignored', () => {
  const count = startStepCount(at('07:00:00'));
  assertEquals(addStepReading(count, { sinceMs: at('06:45:00'), steps: 40 }), count);
});

Deno.test('opening the screen again picks up the steps walked with the phone locked', () => {
  const reopened = startStepCount(getStepsStart(RUN, at('07:04:00')));
  const count = addStepReading(reopened, { sinceMs: at('07:00:00'), steps: 34 });
  assertEquals([reopened.steps, count.steps, hasWalkedEnough(count.steps)], [0, 34, true]);
  assertEquals([hasWalkedEnough(STEPS_TO_WALK - 1), hasWalkedEnough(STEPS_TO_WALK)], [false, true]);
});

Deno.test('nobody is stuck when steps can’t be counted', () => {
  const mode = (change: Partial<Parameters<typeof getWalkMode>[0]>) =>
    getWalkMode({ access: 'granted', hasAnswered: true, hasFailed: false, waitedMs: 0, ...change });

  assertEquals(mode({}), 'walk');
  assertEquals(mode({ access: 'undetermined' }), 'ask');
  assertEquals([mode({ access: 'denied' }), mode({ access: 'unavailable' })], ['button', 'button']);
  // Turned off in Settings in the middle of a run.
  assertEquals(mode({ access: 'denied', hasAnswered: true }), 'button');
  assertEquals(mode({ hasAnswered: false }), 'walk');
  assertEquals(mode({ hasAnswered: false, hasFailed: true }), 'button');
  assertEquals(mode({ hasAnswered: false, waitedMs: STEP_ANSWER_WAIT_MS }), 'button');
  // Standing still is not a broken counter, and neither is one hiccup after it has worked.
  assertEquals(mode({ waitedMs: STEP_ANSWER_WAIT_MS * 10 }), 'walk');
  assertEquals(mode({ hasFailed: true }), 'walk');
});

Deno.test('steps that arrive together are shown one by one, within a moment', () => {
  assertEquals(getStepDelayMs(4, 4), null);
  assertEquals(getStepDelayMs(30, 48), null);
  assertEquals(getStepDelayMs(4, 5), 90);

  assertEquals([getCatchUpMs(30, 48), getCatchUpMs(27, 30)], [0, 270]);
  const longest = getCatchUpMs(0, 52);
  if (longest > 1500) throw new Error(`Took ${longest} ms`);
});

Deno.test('a tap every 5 steps and a word every 10', () => {
  assertEquals([shouldTapForSteps(3, 4), shouldTapForSteps(4, 5), shouldTapForSteps(4, 11)], [false, true, true]);
  // Finishing has its own.
  assertEquals([shouldTapForSteps(28, 30), getStepAnnouncement(28, 30)], [false, null]);
  assertEquals([getStepAnnouncement(6, 9), getStepAnnouncement(6, 12)], [null, '12 steps. 18 to go.']);
});

Deno.test('the note about the button only shows when it is needed', () => {
  assertEquals([getWalkFallbackNote('granted'), getWalkFallbackNote('undetermined')], [null, null]);
  assertEquals([getWalkFallbackNote('denied'), getWalkFallbackNote('unavailable')].every(Boolean), true);
});
