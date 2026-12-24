/** The keys match the reason check on content_reports. */
export const REPORT_REASONS = [
  { key: 'harassment', label: 'Bullying or harassment' },
  { key: 'offensive', label: 'Offensive name or words' },
  { key: 'spam', label: 'Spam, or someone I don’t know' },
  { key: 'safety', label: 'Worried about someone’s safety' },
  { key: 'other', label: 'Something else' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['key'];

export const REPORT_DETAILS_MAX_LENGTH = 500;

/** Who runs the circle: you, the other person, or somebody else. Unknown until the circles have loaded. */
export type CircleRunner = 'me' | 'them' | 'other' | 'unknown';

export type PersonOutcome = 'blocked' | 'removed';

export type BlockedPerson = {
  id: string;
  displayName: string;
  handle: string;
  blockedAt: string;
  /** Circles you are both still in. */
  sharedCircleIds: string[];
};

export type BlockedPersonRow = {
  user_id: string;
  display_name: string;
  handle: string;
  blocked_at: string;
  shared_circle_ids: string[] | null;
};

export function getCircleRunner(
  circle: { myRole: 'owner' | 'member'; ownerId?: string } | null | undefined,
  personId: string
): CircleRunner {
  if (circle?.myRole === 'owner') {
    return 'me';
  }

  if (!circle?.ownerId) {
    return 'unknown';
  }

  return circle.ownerId === personId ? 'them' : 'other';
}

/** What blocking does to the circle you are looking at. */
export function getBlockCircleEffect(name: string, circleName: string, runner: CircleRunner) {
  switch (runner) {
    case 'me':
      return `${name} is removed from ${circleName}, and its invite code changes.`;
    case 'them':
      return `You leave ${circleName}, because ${name} runs it.`;
    case 'other':
      return `You both stay in ${circleName} with the others.`;
    default:
      return `If ${name} runs ${circleName}, you leave it. Otherwise you both stay.`;
  }
}

export function describePersonOutcome(name: string, outcome: PersonOutcome) {
  return outcome === 'blocked' ? `${name} is blocked` : `${name} was removed`;
}

export function mapBlockedPerson(row: BlockedPersonRow): BlockedPerson {
  return {
    id: row.user_id,
    displayName: row.display_name,
    handle: row.handle,
    blockedAt: row.blocked_at,
    sharedCircleIds: row.shared_circle_ids ?? [],
  };
}

/** Null when there is nothing to send. */
export function trimReportDetails(details: string) {
  return details.trim().slice(0, REPORT_DETAILS_MAX_LENGTH).trim() || null;
}

/**
 * The words of an error our own database functions raise, which are written for people. Supabase
 * errors are plain objects, and anything else in them is technical. Null for every other error.
 */
export function getServerMessage(error: unknown) {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === 'P0001' && typeof message === 'string' && message ? message : null;
}
