import { getSocialSession, getSupabaseClient } from '@/lib/social/client';
import {
  CircleReactionRow,
  CircleReactionType,
  createEmptyReactionSummary,
  summarizeEventReactions,
} from '@/lib/social/circle-engagement';
import { parseFeedSharePayload } from '@/lib/social/feed-payload';
import { CircleNudgeRow, createEmptyNudgeState, summarizeEventNudges } from '@/lib/social/nudge-messages';
import { sendCircleCheerAlert } from '@/lib/social/push';
import { SocialFeedItem } from '@/lib/social/types';

type VisibleAlarmEventRow = {
  event_id: string;
  alarm_id: string;
  alarm_label: string;
  outcome: 'confirmed' | 'missed';
  resolved_at: string;
  scheduled_for?: string | null;
  circle_id: string;
  circle_name: string;
  actor_id: string;
  actor_display_name: string;
  actor_handle: string;
  is_own_event: boolean;
  metadata: unknown;
};

function getTrimmedString(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function getOptionalIsoString(value: unknown) {
  if (typeof value !== 'string') {
    return undefined;
  }

  return Number.isNaN(new Date(value).getTime()) ? undefined : value;
}

function mapVisibleAlarmEventRow(row: VisibleAlarmEventRow): SocialFeedItem {
  return {
    id: row.event_id,
    alarmId: row.alarm_id,
    alarmLabel: row.alarm_label,
    outcome: row.outcome,
    resolvedAt: row.resolved_at,
    scheduledFor: row.scheduled_for ?? undefined,
    circleId: row.circle_id,
    circleName: row.circle_name,
    actorId: row.actor_id,
    actorDisplayName: row.actor_display_name,
    actorHandle: row.actor_handle,
    isOwnEvent: row.is_own_event,
    reactions: createEmptyReactionSummary(),
    viewerHasCheered: false,
    nudges: createEmptyNudgeState(),
    sharePayload: parseFeedSharePayload(row.metadata),
  };
}

type ListVisibleSocialFeedOptions = {
  limitCount?: number;
  offsetCount?: number;
};

async function listVisibleAlarmEventRows(limitCount: number, offsetCount: number) {
  const client = getSupabaseClient();
  const session = await getSocialSession().catch(() => null);
  const boundedLimit = Math.max(1, Math.min(50, Math.trunc(limitCount)));
  const boundedOffset = Math.max(0, Math.trunc(offsetCount));

  if (!client || !session?.user) {
    return [] as VisibleAlarmEventRow[];
  }

  const { data, error } = await client.rpc('list_visible_alarm_events', {
    limit_count: boundedLimit,
    offset_count: boundedOffset,
  });

  if (!error) {
    return (data ?? []) as VisibleAlarmEventRow[];
  }

  // Support older backends that only accept a limit by over-fetching and slicing locally.
  const fallbackLimit = Math.min(250, boundedLimit + boundedOffset);
  const { data: fallbackData, error: fallbackError } = await client.rpc('list_visible_alarm_events', {
    limit_count: fallbackLimit,
  });

  if (fallbackError) {
    throw fallbackError;
  }

  return ((fallbackData ?? []) as VisibleAlarmEventRow[]).slice(boundedOffset, boundedOffset + boundedLimit);
}

async function listReactionRowsForEvents(eventIds: string[]) {
  const client = getSupabaseClient();

  if (!client || eventIds.length === 0) {
    return [] as CircleReactionRow[];
  }

  const { data, error } = await client
    .from('alarm_event_reactions')
    .select('event_id, actor_id, reaction_type')
    .in('event_id', eventIds);

  if (error) {
    throw error;
  }

  return (data ?? []) as CircleReactionRow[];
}

async function listNudgeRowsForEvents(eventIds: string[]) {
  const client = getSupabaseClient();

  if (!client || eventIds.length === 0) {
    return [] as CircleNudgeRow[];
  }

  const { data, error } = await client.rpc('list_my_circle_nudges', { alarm_event_ids_input: eventIds });

  if (error) {
    throw error;
  }

  return (data ?? []) as CircleNudgeRow[];
}

export async function listVisibleSocialFeed({ limitCount = 8, offsetCount = 0 }: ListVisibleSocialFeedOptions = {}) {
  const rows = await listVisibleAlarmEventRows(limitCount, offsetCount);
  const items = rows.map(mapVisibleAlarmEventRow);
  const session = await getSocialSession().catch(() => null);
  // Reactions and nudges are additive: a backend without them still returns the feed.
  const [reactionRows, nudgeRows] = await Promise.all([
    listReactionRowsForEvents(
      items.filter((item) => item.outcome === 'confirmed').map((item) => item.id)
    ).catch(() => [] as CircleReactionRow[]),
    listNudgeRowsForEvents(
      items.filter((item) => item.outcome === 'missed').map((item) => item.id)
    ).catch(() => [] as CircleNudgeRow[]),
  ]);
  const reactionStateByEventId = summarizeEventReactions(reactionRows, session?.user?.id);
  const nudgeStateByEventId = summarizeEventNudges(nudgeRows);

  return items.map((item) => ({
    ...item,
    ...reactionStateByEventId.get(item.id),
    nudges: nudgeStateByEventId.get(item.id) ?? item.nudges,
    alarmLabel: getTrimmedString(item.alarmLabel) || 'Checkpoint',
    circleName: getTrimmedString(item.circleName) || 'Accountability circle',
    actorDisplayName: getTrimmedString(item.actorDisplayName) || 'Circle member',
    actorHandle: getTrimmedString(item.actorHandle) || 'member',
    resolvedAt: getOptionalIsoString(item.resolvedAt) ?? new Date().toISOString(),
    scheduledFor: getOptionalIsoString(item.scheduledFor),
  }));
}

const cheerAlertedEventIds = new Set<string>();

/**
 * Toggle the viewer's reaction on a shared clear. Same type removes it, another type swaps it.
 * Pair with `applyCheerToggle` for the optimistic UI; the resolved value is the server truth.
 */
export async function toggleEventCheer(
  eventId: string,
  circleId: string,
  reactionType: CircleReactionType = 'cheer'
) {
  const client = getSupabaseClient();
  const session = await getSocialSession().catch(() => null);

  if (!client || !session?.user) {
    throw new Error('Sign in to cheer your circle.');
  }

  const actorId = session.user.id;
  const { data: removedRows, error: deleteError } = await client
    .from('alarm_event_reactions')
    .delete()
    .eq('event_id', eventId)
    .eq('actor_id', actorId)
    .select('reaction_type');

  if (deleteError) {
    throw deleteError;
  }

  const removedType = (removedRows as { reaction_type: string }[] | null)?.[0]?.reaction_type;

  if (removedType === reactionType) {
    return { cheered: false as const, reactionType: undefined };
  }

  const { error: insertError } = await client.from('alarm_event_reactions').insert({
    actor_id: actorId,
    circle_id: circleId,
    event_id: eventId,
    reaction_type: reactionType,
  });

  if (insertError) {
    throw insertError;
  }

  // One push per event per app session, so toggling can't spam the owner.
  if (!cheerAlertedEventIds.has(eventId)) {
    cheerAlertedEventIds.add(eventId);
    void sendCircleCheerAlert(eventId).catch(() => null);
  }

  return { cheered: true as const, reactionType };
}
