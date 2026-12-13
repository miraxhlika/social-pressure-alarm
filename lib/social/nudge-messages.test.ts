import {
  NUDGE_MESSAGES as SERVER_MESSAGES,
  NUDGE_REPLIES as SERVER_REPLIES,
  resolveNudgeMessage,
  resolveNudgeReply,
} from '../../supabase/functions/send-circle-alert/nudge-messages.ts';
import { NUDGE_MESSAGES, NUDGE_REPLY, summarizeEventNudges } from './nudge-messages.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('the app and the push function agree on every preset', () => {
  assertEquals(Object.fromEntries(NUDGE_MESSAGES.map(({ key, text }) => [key, text])), SERVER_MESSAGES);
  assertEquals({ [NUDGE_REPLY.key]: NUDGE_REPLY.text } as Record<string, string>, SERVER_REPLIES);
});

Deno.test('only presets can be sent', () => {
  assertEquals(resolveNudgeMessage('next_one')?.key, 'next_one');
  assertEquals(resolveNudgeMessage(null)?.key, 'check_in');
  assertEquals(resolveNudgeMessage('you are useless'), null);
  assertEquals(resolveNudgeMessage('toString'), null);
  assertEquals(resolveNudgeReply('on_it')?.key, 'on_it');
  assertEquals(resolveNudgeReply(null), null);
});

Deno.test('each side of a nudge sees its own state', () => {
  const states = summarizeEventNudges([
    { alarm_event_id: 'mine', message_key: 'next_one', reply_key: null, is_sender: false, sender_name: 'Maya' },
    { alarm_event_id: 'mine', message_key: 'check_in', reply_key: 'on_it', is_sender: false, sender_name: 'Sam' },
    { alarm_event_id: 'theirs', message_key: 'next_one', reply_key: 'on_it', is_sender: true, sender_name: 'Me' },
  ]);

  assertEquals(states.get('mine'), {
    viewerHasNudged: false,
    hasReply: false,
    receivedNudges: [
      { senderName: 'Maya', text: 'No worries. You’ve got the next one.' },
      { senderName: 'Sam', text: 'Checking in on you.' },
    ],
    canReply: true,
  });
  assertEquals(states.get('theirs')?.hasReply, true);
});
