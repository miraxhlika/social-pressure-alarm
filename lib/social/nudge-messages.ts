/**
 * Preset nudges and the one-tap reply. Presets only, so a nudge can't be used to send someone
 * abuse. Keep the keys and wording the same as supabase/functions/send-circle-alert.
 */

export const NUDGE_MESSAGES = [
  { key: 'thinking_of_you', text: 'Thinking of you. Everything okay?' },
  { key: 'next_one', text: 'No worries. You’ve got the next one.' },
  { key: 'need_a_hand', text: 'Want a hand getting going?' },
] as const;

export type NudgeMessageKey = (typeof NUDGE_MESSAGES)[number]['key'];

export const NUDGE_REPLY = { key: 'on_it', text: 'Thanks, I’m on it.' } as const;

export type CircleNudgeRow = {
  alarm_event_id: string;
  message_key: string;
  reply_key: string | null;
  is_sender: boolean;
  sender_name: string;
};

export type EventNudgeState = {
  /** The viewer already nudged about this miss. */
  viewerHasNudged: boolean;
  /** The person nudged answered the viewer. */
  hasReply: boolean;
  /** Nudges the viewer received about their own miss. */
  receivedNudges: { senderName: string; text: string }[];
  /** At least one received nudge has no answer yet. */
  canReply: boolean;
};

export function createEmptyNudgeState(): EventNudgeState {
  return { viewerHasNudged: false, hasReply: false, receivedNudges: [], canReply: false };
}

export function getNudgeText(messageKey: string) {
  return NUDGE_MESSAGES.find((message) => message.key === messageKey)?.text ?? 'Checking in on you.';
}

/** Group nudge rows by event, from the viewer's side. */
export function summarizeEventNudges(rows: CircleNudgeRow[]) {
  const stateByEventId = new Map<string, EventNudgeState>();

  for (const row of rows) {
    const state = stateByEventId.get(row.alarm_event_id) ?? createEmptyNudgeState();

    if (row.is_sender) {
      state.viewerHasNudged = true;
      state.hasReply = row.reply_key !== null;
    } else {
      state.receivedNudges.push({ senderName: row.sender_name, text: getNudgeText(row.message_key) });
      state.canReply = state.canReply || row.reply_key === null;
    }

    stateByEventId.set(row.alarm_event_id, state);
  }

  return stateByEventId;
}
