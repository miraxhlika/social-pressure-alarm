import { formatDays, getWeekOfRuns } from '../week-marks';

export const CIRCLE_REACTION_TYPES = ['cheer', 'fire', 'proud'] as const;
export type CircleReactionType = (typeof CIRCLE_REACTION_TYPES)[number];

export type SocialFeedReactionSummary = {
  total: number;
  byType: Record<CircleReactionType, number>;
};

export type CircleReactionRow = {
  event_id: string;
  actor_id: string;
  reaction_type: string;
};

export function isCircleReactionType(value: unknown): value is CircleReactionType {
  return typeof value === 'string' && (CIRCLE_REACTION_TYPES as readonly string[]).includes(value);
}

export function createEmptyReactionSummary(): SocialFeedReactionSummary {
  return { total: 0, byType: { cheer: 0, fire: 0, proud: 0 } };
}

export type EventReactionState = {
  reactions: SocialFeedReactionSummary;
  viewerHasCheered: boolean;
  viewerReactionType?: CircleReactionType;
};

/** Group raw reaction rows by event, flagging the viewer's own reaction. */
export function summarizeEventReactions(rows: CircleReactionRow[], viewerId: string | null | undefined) {
  const stateByEventId = new Map<string, EventReactionState>();

  for (const row of rows) {
    if (!isCircleReactionType(row.reaction_type)) {
      continue;
    }

    const state = stateByEventId.get(row.event_id) ?? {
      reactions: createEmptyReactionSummary(),
      viewerHasCheered: false,
    };

    state.reactions.total += 1;
    state.reactions.byType[row.reaction_type] += 1;

    if (viewerId && row.actor_id === viewerId) {
      state.viewerHasCheered = true;
      state.viewerReactionType = row.reaction_type;
    }

    stateByEventId.set(row.event_id, state);
  }

  return stateByEventId;
}

/**
 * Optimistic toggle: same type removes the viewer's reaction, a different type swaps it,
 * no reaction adds one.
 */
export function applyCheerToggle<T extends EventReactionState>(item: T, reactionType: CircleReactionType): T {
  const byType = { ...item.reactions.byType };
  let total = item.reactions.total;

  if (item.viewerHasCheered && item.viewerReactionType) {
    byType[item.viewerReactionType] = Math.max(0, byType[item.viewerReactionType] - 1);
    total = Math.max(0, total - 1);

    if (item.viewerReactionType === reactionType) {
      return {
        ...item,
        reactions: { total, byType },
        viewerHasCheered: false,
        viewerReactionType: undefined,
      };
    }
  }

  byType[reactionType] += 1;

  return {
    ...item,
    reactions: { total: total + 1, byType },
    viewerHasCheered: true,
    viewerReactionType: reactionType,
  };
}

type CircleRun = {
  outcome: 'confirmed' | 'missed';
  scheduledFor?: string;
  resolvedAt: string;
};

/** With fewer kept days the line would only point at whoever missed. */
const MIN_CIRCLE_DAYS = 2;

/**
 * The days on which nobody in the circle missed anything, such as "5 of 7 days", from what the circle
 * can see. Counted by the same rule as a person's own days. Null when there is nothing kind to say, or
 * when `loadedBackTo`, the oldest check-in loaded while there are older ones, leaves part of the week out.
 */
export function formatCircleDays(items: readonly CircleRun[], now = new Date(), loadedBackTo?: string) {
  const { marks, ...days } = getWeekOfRuns(
    items.map((item) => ({ at: item.scheduledFor ?? item.resolvedAt, isMissed: item.outcome === 'missed' })),
    now
  );
  const isWeekLoaded = loadedBackTo === undefined || new Date(loadedBackTo) < marks[0].date;

  return isWeekLoaded && days.keptDays >= MIN_CIRCLE_DAYS ? formatDays(days) : null;
}
