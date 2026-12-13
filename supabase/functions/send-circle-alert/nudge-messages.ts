// Keep the keys and wording the same as lib/social/nudge-messages.ts.
// lib/social/nudge-messages.test.ts fails if the two drift.

/** Sent by app versions from before there was a choice. */
export const LEGACY_NUDGE_KEY = 'check_in';

export const NUDGE_MESSAGES: Record<string, string> = {
  thinking_of_you: 'Thinking of you. Everything okay?',
  next_one: 'No worries. You’ve got the next one.',
  need_a_hand: 'Want a hand getting going?',
};

export const NUDGE_REPLIES: Record<string, string> = {
  on_it: 'Thanks, I’m on it.',
};

const LEGACY_NUDGE_COPY = 'Check back in and reset the next one.';

/** Null for anything that isn't a preset, so nobody can send their own text. */
export function resolveNudgeMessage(messageKey: string | null) {
  if (messageKey === null || messageKey === LEGACY_NUDGE_KEY) {
    return { key: LEGACY_NUDGE_KEY, text: LEGACY_NUDGE_COPY };
  }

  return Object.hasOwn(NUDGE_MESSAGES, messageKey)
    ? { key: messageKey, text: NUDGE_MESSAGES[messageKey] }
    : null;
}

export function resolveNudgeReply(replyKey: string | null) {
  return replyKey !== null && Object.hasOwn(NUDGE_REPLIES, replyKey)
    ? { key: replyKey, text: NUDGE_REPLIES[replyKey] }
    : null;
}
