import type { ApnsAnswer, ApnsEnvironment } from './apns.ts';
import { LIVE_CARD_LEAD_SECONDS, buildLiveCardStart, getLiveCardWindow, type LiveCardAlarm } from './live-card.ts';

/** A phone and the run to show on it. The database has already written it down as sent. */
export type LiveCardStart = {
  token_id: string;
  start_token: string;
  environment: ApnsEnvironment;
  token_updated_at: string;
  alarm: LiveCardAlarm;
};

/** What starting cards needs from the database and from Apple, so Deno can test it without either. */
export type LiveCardSteps = {
  isSwitchedOn: () => Promise<boolean>;
  /** Null while the database doesn't have the tables yet. */
  claimStarts: (leadSeconds: number) => Promise<LiveCardStart[] | null>;
  send: (
    start: LiveCardStart,
    payload: unknown,
    expiresAtMs: number
  ) => Promise<{ answer: ApnsAnswer; reason?: string }>;
  /** Lets the next run of the job try again. */
  release: (start: LiveCardStart) => Promise<void>;
  /** Only if the phone hasn't registered it again since. */
  forgetToken: (start: LiveCardStart) => Promise<void>;
};

/** Later than this into a run, a card that Apple keeps refusing isn't worth more tries. */
const RETRY_UNTIL_MS = 60 * 1000;

export type LiveCardResult = {
  started: number;
  /** Apple's words for what went wrong, without anything about a person. */
  problems: string[];
};

export async function startLiveCards(steps: LiveCardSteps, now = Date.now): Promise<LiveCardResult> {
  const starts = (await steps.isSwitchedOn()) ? await steps.claimStarts(LIVE_CARD_LEAD_SECONDS) : null;
  const problems = new Set<string>();
  let started = 0;

  await Promise.all(
    (starts ?? []).map(async (start) => {
      const { deadlineMs, firesAtMs } = getLiveCardWindow(start.alarm);
      const { answer, reason } = await steps.send(start, buildLiveCardStart(start.alarm, now()), deadlineMs);

      if (answer === 'accepted') {
        started += 1;
        return;
      }

      problems.add(reason ?? answer);

      if (answer === 'token-gone') {
        await steps.forgetToken(start).catch(() => null);
      } else if (answer === 'refused' && now() < firesAtMs + RETRY_UNTIL_MS) {
        await steps.release(start).catch(() => null);
      }
    })
  );

  return { started, problems: [...problems].sort() };
}
