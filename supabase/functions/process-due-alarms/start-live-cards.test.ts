import type { ApnsAnswer } from './apns.ts';
import { startLiveCards, type LiveCardStart, type LiveCardSteps } from './start-live-cards.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const FIRES_AT = Date.UTC(2026, 11, 28, 6, 0, 0);

function makeStart(tokenId: string): LiveCardStart {
  return {
    token_id: tokenId,
    start_token: `token-${tokenId}`,
    environment: 'production',
    token_updated_at: '2026-12-27T06:00:00+00:00',
    alarm: { id: 'wake', label: 'Wake up', scheduled_for: '2026-12-28T06:00:00+00:00', grace_period_seconds: 600 },
  };
}

async function run(answers: Record<string, ApnsAnswer>, options: { now?: number; steps?: Partial<LiveCardSteps> } = {}) {
  const log: string[] = [];
  const result = await startLiveCards(
    {
      isSwitchedOn: () => Promise.resolve(true),
      claimStarts: () => Promise.resolve(Object.keys(answers).map(makeStart)),
      send: (start, _payload, expiresAtMs) => {
        log.push(`send ${start.token_id} until ${expiresAtMs - FIRES_AT}`);
        const answer = answers[start.token_id];
        return Promise.resolve(answer === 'accepted' ? { answer } : { answer, reason: 'Reason' });
      },
      release: (start) => Promise.resolve(void log.push(`release ${start.token_id}`)),
      forgetToken: (start) => Promise.resolve(void log.push(`forget ${start.token_id}`)),
      ...options.steps,
    },
    () => options.now ?? FIRES_AT - 60_000
  );
  return { ...result, log };
}

Deno.test('every phone gets the card, good until the window closes', async () => {
  assertEquals(await run({ a: 'accepted', b: 'accepted' }), {
    started: 2,
    problems: [],
    log: ['send a until 600000', 'send b until 600000'],
  });
});

Deno.test('one phone’s trouble doesn’t touch another’s card', async () => {
  const { log, problems, started } = await run({ a: 'token-gone', b: 'refused', c: 'unknown', d: 'accepted' });
  assertEquals(started, 1);
  assertEquals(problems, ['Reason']);
  // `c` may have arrived, so it is neither sent again nor forgotten.
  assertEquals(log.filter((line) => !line.startsWith('send')).sort(), ['forget a', 'release b']);
});

Deno.test('a refused card isn’t tried again and again once the run is under way', async () => {
  assertEquals((await run({ a: 'refused' }, { now: FIRES_AT + 60_000 })).log.length, 1);
});

Deno.test('nothing is claimed when switched off, and a database without the tables is fine', async () => {
  let claims = 0;
  const claimStarts = () => {
    claims += 1;
    return Promise.resolve(null);
  };
  const nothing = { started: 0, problems: [], log: [] };
  assertEquals(await run({}, { steps: { claimStarts, isSwitchedOn: () => Promise.resolve(false) } }), nothing);
  assertEquals(claims, 0);
  assertEquals(await run({}, { steps: { claimStarts } }), nothing);
  assertEquals(claims, 1);
});
