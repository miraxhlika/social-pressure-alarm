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

type StreakActivity = {
  outcome: 'confirmed' | 'missed';
  resolvedAt: string;
};

function getLocalDayKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/**
 * Consecutive local days where the circle cleared at least once and missed nothing.
 * Today still counts as "in progress": no activity yet today doesn't break the run,
 * but a miss today does.
 */
export function computeCircleStreak(items: StreakActivity[], now = new Date()) {
  const dayTotals = new Map<string, { cleared: number; missed: number }>();

  for (const item of items) {
    const date = new Date(item.resolvedAt);

    if (Number.isNaN(date.getTime()) || date.getTime() > now.getTime()) {
      continue;
    }

    const key = getLocalDayKey(date);
    const totals = dayTotals.get(key) ?? { cleared: 0, missed: 0 };

    if (item.outcome === 'confirmed') {
      totals.cleared += 1;
    } else {
      totals.missed += 1;
    }

    dayTotals.set(key, totals);
  }

  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const today = dayTotals.get(getLocalDayKey(cursor));

  if (today?.missed) {
    return 0;
  }

  let streak = 0;

  if (today?.cleared) {
    streak += 1;
  }

  // Walk back from yesterday. setDate handles month/DST boundaries in local time.
  for (;;) {
    cursor.setDate(cursor.getDate() - 1);
    const totals = dayTotals.get(getLocalDayKey(cursor));

    if (!totals || totals.missed > 0 || totals.cleared === 0) {
      break;
    }

    streak += 1;
  }

  return streak;
}
