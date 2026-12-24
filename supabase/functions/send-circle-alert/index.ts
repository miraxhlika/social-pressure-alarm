import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

import { getBlockedIds } from '../_shared/blocks.ts';
import { resolveNudgeMessage, resolveNudgeReply } from './nudge-messages.ts';

type AlertAction = 'missed_checkpoint' | 'nudge' | 'nudge_reply' | 'cheer';

type AlarmEventRow = {
  id: string;
  user_id: string;
  alarm_label: string;
  outcome: 'confirmed' | 'missed';
  circle_id: string | null;
  share_misses: boolean;
  share_successes?: boolean;
};

type ProfileRow = {
  id: string;
  display_name: string | null;
  handle: string | null;
  allow_circle_notifications: boolean;
  allow_missed_alarm_alerts: boolean;
};

type DevicePushTokenRow = {
  user_id: string;
  expo_push_token: string;
};

type ExpoPushMessage = {
  to: string;
  sound: 'default';
  title: string;
  body: string;
  channelId: string;
  /** Adds the app's buttons for this kind of alert. */
  categoryId?: string;
  data: Record<string, string>;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const SOCIAL_PUSH_CHANNEL_ID = 'social-pressure-social-alerts';
/** Matches NOTIFICATION_CATEGORY_IDS.CIRCLE_NUDGE in the app. */
const NUDGE_CATEGORY_ID = 'circle-nudge';
/** Only fan out for a cheer that was just created, so stale toggles never re-notify. */
const CHEER_ALERT_FRESHNESS_MS = 2 * 60 * 1000;
const CHEER_TITLE_BY_TYPE: Record<string, string> = {
  cheer: 'cheered your clear 👏',
  fire: 'is fired up about your clear 🔥',
  proud: 'is proud of your clear ✨',
};

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Origin': '*',
};

let adminClient: SupabaseClient | null = null;

function getAdminClient() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return null;
  }

  adminClient ??= createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
    },
  });

  return adminClient;
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
    status,
  });
}

function getTrimmedString(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function getDisplayName(profile: ProfileRow | null | undefined) {
  const handle = getTrimmedString(profile?.handle);

  return getTrimmedString(profile?.display_name) ?? (handle ? `@${handle}` : null) ?? 'Circle member';
}

async function getCaller(req: Request) {
  const authorization = req.headers.get('Authorization') ?? '';
  const token = authorization.replace(/^Bearer\s+/i, '').trim();

  if (!token) {
    return null;
  }

  const admin = getAdminClient();

  if (!admin) {
    return null;
  }

  const { data, error } = await admin.auth.getUser(token);

  if (error || !data.user) {
    return null;
  }

  return data.user;
}

async function getSharedMissedEvent(alarmEventId: string) {
  const admin = getAdminClient();

  if (!admin) {
    throw new Error('Function is missing Supabase environment configuration.');
  }

  const { data, error } = await admin
    .from('alarm_events')
    .select('id, user_id, alarm_label, outcome, circle_id, share_misses')
    .eq('id', alarmEventId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  const event = data as AlarmEventRow | null;

  if (!event || event.outcome !== 'missed' || !event.share_misses || !event.circle_id) {
    return null;
  }

  return event;
}

async function getProfilesById(userIds: string[]) {
  if (userIds.length === 0) {
    return new Map<string, ProfileRow>();
  }

  const admin = getAdminClient();

  if (!admin) {
    throw new Error('Function is missing Supabase environment configuration.');
  }

  const { data, error } = await admin
    .from('profiles')
    .select('id, display_name, handle, allow_circle_notifications, allow_missed_alarm_alerts')
    .in('id', userIds);

  if (error) {
    throw error;
  }

  return new Map(((data ?? []) as ProfileRow[]).map((profile) => [profile.id, profile]));
}

async function getEligibleMissedAlertRecipientIds(event: AlarmEventRow) {
  const admin = getAdminClient();

  if (!admin) {
    throw new Error('Function is missing Supabase environment configuration.');
  }

  const { data: memberships, error } = await admin
    .from('circle_memberships')
    .select('user_id')
    .eq('circle_id', event.circle_id)
    .eq('notifications_enabled', true)
    .neq('user_id', event.user_id);

  if (error) {
    throw error;
  }

  const blockedIds = await getBlockedIds(admin, event.user_id);
  const memberIds = ((memberships ?? []) as { user_id: string }[])
    .map((membership) => membership.user_id)
    .filter((userId) => !blockedIds.has(userId));
  const profileById = await getProfilesById(memberIds);

  return memberIds.filter((userId) => {
    const profile = profileById.get(userId);
    return profile?.allow_circle_notifications === true && profile.allow_missed_alarm_alerts === true;
  });
}

async function getPushTokensForUsers(userIds: string[]) {
  if (userIds.length === 0) {
    return [] as DevicePushTokenRow[];
  }

  const admin = getAdminClient();

  if (!admin) {
    throw new Error('Function is missing Supabase environment configuration.');
  }

  const { data, error } = await admin
    .from('device_push_tokens')
    .select('user_id, expo_push_token')
    .in('user_id', userIds);

  if (error) {
    throw error;
  }

  return (data ?? []) as DevicePushTokenRow[];
}

async function sendExpoPushes(messages: ExpoPushMessage[]) {
  if (messages.length === 0) {
    return {
      sent: 0,
    };
  }

  const response = await fetch(EXPO_PUSH_URL, {
    body: JSON.stringify(messages),
    headers: {
      Accept: 'application/json',
      'Accept-Encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    },
    method: 'POST',
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Expo push request failed: ${response.status} ${detail}`);
  }

  return {
    sent: messages.length,
  };
}

async function handleMissedCheckpointAlert(alarmEventId: string, callerId: string) {
  const event = await getSharedMissedEvent(alarmEventId);

  if (!event) {
    return jsonResponse({ delivered: 0, reason: 'not_shared_miss' });
  }

  if (event.user_id !== callerId) {
    return jsonResponse({ error: 'Only the checkpoint owner can fan out this miss alert.' }, 403);
  }

  const profileById = await getProfilesById([event.user_id]);
  const actorName = getDisplayName(profileById.get(event.user_id));
  const recipientIds = await getEligibleMissedAlertRecipientIds(event);
  const pushTokens = await getPushTokensForUsers(recipientIds);
  const messages = pushTokens.map<ExpoPushMessage>((token) => ({
    to: token.expo_push_token,
    sound: 'default',
    title: `${actorName} hasn't checked in`,
    body: `No check-in received for ${event.alarm_label || 'a checkpoint'}. Check in on them?`,
    channelId: SOCIAL_PUSH_CHANNEL_ID,
    data: {
      alarmEventId: event.id,
      circleId: event.circle_id ?? '',
      kind: 'circle-missed-checkpoint',
    },
  }));
  const result = await sendExpoPushes(messages);

  return jsonResponse({
    delivered: result.sent,
    recipients: recipientIds.length,
  });
}

async function handleNudge(alarmEventId: string, callerId: string, messageKey: string | null) {
  const message = resolveNudgeMessage(messageKey);

  if (!message) {
    return jsonResponse({ error: 'Choose one of the nudge messages.' }, 400);
  }

  const event = await getSharedMissedEvent(alarmEventId);

  if (!event) {
    return jsonResponse({ error: 'That shared miss is no longer available.' }, 404);
  }

  if (event.user_id === callerId) {
    return jsonResponse({ error: 'You cannot nudge yourself.' }, 400);
  }

  const admin = getAdminClient();

  if (!admin) {
    throw new Error('Function is missing Supabase environment configuration.');
  }

  // The same answer as for a miss that is gone, so it doesn't reveal a block.
  if ((await getBlockedIds(admin, callerId)).has(event.user_id)) {
    return jsonResponse({ error: 'That shared miss is no longer available.' }, 404);
  }

  const { data: memberships, error: membershipError } = await admin
    .from('circle_memberships')
    .select('user_id, notifications_enabled')
    .eq('circle_id', event.circle_id)
    .in('user_id', [callerId, event.user_id]);

  if (membershipError) {
    throw membershipError;
  }

  const typedMemberships = (memberships ?? []) as { user_id: string; notifications_enabled: boolean }[];
  const senderMembership = typedMemberships.find((membership) => membership.user_id === callerId);
  const recipientMembership = typedMemberships.find((membership) => membership.user_id === event.user_id);

  if (!senderMembership) {
    return jsonResponse({ error: 'Only circle members can send a nudge.' }, 403);
  }

  const { data: nudge, error: nudgeError } = await admin
    .from('circle_nudges')
    .insert({
      alarm_event_id: event.id,
      circle_id: event.circle_id,
      message_key: message.key,
      recipient_user_id: event.user_id,
      sender_user_id: callerId,
    })
    .select('id')
    .maybeSingle();

  if (nudgeError) {
    if (nudgeError.code === '23505') {
      return jsonResponse({ delivered: 0, duplicate: true });
    }

    throw nudgeError;
  }

  const profileById = await getProfilesById([callerId, event.user_id]);
  const recipientProfile = profileById.get(event.user_id);

  if (recipientProfile?.allow_circle_notifications !== true || recipientMembership?.notifications_enabled !== true) {
    return jsonResponse({ delivered: 0, nudgeId: nudge?.id ?? null, reason: 'recipient_opted_out' });
  }

  const senderName = getDisplayName(profileById.get(callerId));
  const pushTokens = await getPushTokensForUsers([event.user_id]);
  const messages = pushTokens.map<ExpoPushMessage>((token) => ({
    to: token.expo_push_token,
    sound: 'default',
    title: `${senderName} sent you a nudge`,
    body: message.text,
    channelId: SOCIAL_PUSH_CHANNEL_ID,
    categoryId: NUDGE_CATEGORY_ID,
    data: {
      alarmEventId: event.id,
      circleId: event.circle_id ?? '',
      kind: 'circle-nudge',
      nudgeId: String(nudge?.id ?? ''),
    },
  }));
  const result = await sendExpoPushes(messages);

  return jsonResponse({
    delivered: result.sent,
    nudgeId: nudge?.id ?? null,
  });
}

/** One tap answers everyone who nudged about this miss and hasn't had a reply. */
async function handleNudgeReply(alarmEventId: string, callerId: string, replyKey: string | null) {
  const reply = resolveNudgeReply(replyKey);

  if (!reply) {
    return jsonResponse({ error: 'That reply is not available.' }, 400);
  }

  const admin = getAdminClient();

  if (!admin) {
    throw new Error('Function is missing Supabase environment configuration.');
  }

  const blockedIds = await getBlockedIds(admin, callerId);
  let unanswered = admin
    .from('circle_nudges')
    .update({ replied_at: new Date().toISOString(), reply_key: reply.key })
    .eq('alarm_event_id', alarmEventId)
    .eq('recipient_user_id', callerId)
    .is('reply_key', null);

  if (blockedIds.size > 0) {
    unanswered = unanswered.not('sender_user_id', 'in', `(${[...blockedIds].join(',')})`);
  }

  const { data, error } = await unanswered.select('circle_id, sender_user_id');

  if (error) {
    throw error;
  }

  const answered = (data ?? []) as { circle_id: string; sender_user_id: string }[];

  if (answered.length === 0) {
    return jsonResponse({ delivered: 0, duplicate: true });
  }

  const circleId = answered[0].circle_id;
  const senderIds = answered.map((nudge) => nudge.sender_user_id);
  const { data: memberships, error: membershipError } = await admin
    .from('circle_memberships')
    .select('user_id, notifications_enabled')
    .eq('circle_id', circleId)
    .in('user_id', [callerId, ...senderIds]);

  if (membershipError) {
    throw membershipError;
  }

  const typedMemberships = (memberships ?? []) as { user_id: string; notifications_enabled: boolean }[];

  if (!typedMemberships.some((membership) => membership.user_id === callerId)) {
    return jsonResponse({ delivered: 0, reason: 'not_a_member' });
  }

  const profileById = await getProfilesById([callerId, ...senderIds]);
  const recipientIds = typedMemberships
    .filter(
      (membership) =>
        membership.user_id !== callerId &&
        membership.notifications_enabled &&
        profileById.get(membership.user_id)?.allow_circle_notifications === true
    )
    .map((membership) => membership.user_id);
  const replierName = getDisplayName(profileById.get(callerId));
  const pushTokens = await getPushTokensForUsers(recipientIds);
  const result = await sendExpoPushes(
    pushTokens.map<ExpoPushMessage>((token) => ({
      to: token.expo_push_token,
      sound: 'default',
      title: `${replierName} replied to your nudge`,
      body: reply.text,
      channelId: SOCIAL_PUSH_CHANNEL_ID,
      data: {
        alarmEventId,
        circleId,
        kind: 'circle-nudge-reply',
      },
    }))
  );

  return jsonResponse({ delivered: result.sent });
}

async function handleCheer(alarmEventId: string, callerId: string) {
  const admin = getAdminClient();

  if (!admin) {
    throw new Error('Function is missing Supabase environment configuration.');
  }

  const { data: eventData, error: eventError } = await admin
    .from('alarm_events')
    .select('id, user_id, alarm_label, outcome, circle_id, share_misses, share_successes')
    .eq('id', alarmEventId)
    .maybeSingle();

  if (eventError) {
    throw eventError;
  }

  const event = eventData as AlarmEventRow | null;

  if (!event || event.outcome !== 'confirmed' || !event.share_successes || !event.circle_id) {
    return jsonResponse({ delivered: 0, reason: 'not_shared_clear' });
  }

  if (event.user_id === callerId) {
    return jsonResponse({ delivered: 0, reason: 'own_event' });
  }

  if ((await getBlockedIds(admin, callerId)).has(event.user_id)) {
    return jsonResponse({ delivered: 0, reason: 'not_shared_clear' });
  }

  // The caller's reaction row is the authorization: RLS only lets circle members insert it.
  const { data: reaction, error: reactionError } = await admin
    .from('alarm_event_reactions')
    .select('reaction_type, created_at')
    .eq('event_id', event.id)
    .eq('actor_id', callerId)
    .maybeSingle();

  if (reactionError) {
    throw reactionError;
  }

  const typedReaction = reaction as { reaction_type: string; created_at: string } | null;

  if (!typedReaction) {
    return jsonResponse({ error: 'Cheer first, then notify.' }, 403);
  }

  if (Date.now() - new Date(typedReaction.created_at).getTime() > CHEER_ALERT_FRESHNESS_MS) {
    return jsonResponse({ delivered: 0, reason: 'stale_cheer' });
  }

  const { data: recipientMembership, error: membershipError } = await admin
    .from('circle_memberships')
    .select('notifications_enabled')
    .eq('circle_id', event.circle_id)
    .eq('user_id', event.user_id)
    .maybeSingle();

  if (membershipError) {
    throw membershipError;
  }

  const profileById = await getProfilesById([callerId, event.user_id]);
  const recipientProfile = profileById.get(event.user_id);

  if (
    recipientProfile?.allow_circle_notifications !== true ||
    (recipientMembership as { notifications_enabled: boolean } | null)?.notifications_enabled !== true
  ) {
    return jsonResponse({ delivered: 0, reason: 'recipient_opted_out' });
  }

  const senderName = getDisplayName(profileById.get(callerId));
  const pushTokens = await getPushTokensForUsers([event.user_id]);
  const messages = pushTokens.map<ExpoPushMessage>((token) => ({
    to: token.expo_push_token,
    sound: 'default',
    title: `${senderName} ${CHEER_TITLE_BY_TYPE[typedReaction.reaction_type] ?? CHEER_TITLE_BY_TYPE.cheer}`,
    body: `${event.alarm_label || 'Your checkpoint'} — your circle noticed.`,
    channelId: SOCIAL_PUSH_CHANNEL_ID,
    data: {
      alarmEventId: event.id,
      circleId: event.circle_id ?? '',
      kind: 'circle-cheer',
    },
  }));
  const result = await sendExpoPushes(messages);

  return jsonResponse({ delivered: result.sent });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: corsHeaders,
    });
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse({ error: 'Function is missing Supabase environment configuration.' }, 500);
  }

  try {
    const caller = await getCaller(req);

    if (!caller) {
      return jsonResponse({ error: 'Authentication required.' }, 401);
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = getTrimmedString(body.action) as AlertAction | null;
    const alarmEventId = getTrimmedString(body.alarmEventId);

    if (!alarmEventId) {
      return jsonResponse({ error: 'alarmEventId is required.' }, 400);
    }

    if (action === 'missed_checkpoint') {
      return await handleMissedCheckpointAlert(alarmEventId, caller.id);
    }

    if (action === 'nudge') {
      return await handleNudge(alarmEventId, caller.id, getTrimmedString(body.messageKey));
    }

    if (action === 'nudge_reply') {
      return await handleNudgeReply(alarmEventId, caller.id, getTrimmedString(body.replyKey));
    }

    if (action === 'cheer') {
      return await handleCheer(alarmEventId, caller.id);
    }

    return jsonResponse({ error: 'Unsupported alert action.' }, 400);
  } catch (error) {
    return jsonResponse(
      {
        error: error instanceof Error ? error.message : 'Circle alert could not be sent.',
      },
      500
    );
  }
});
