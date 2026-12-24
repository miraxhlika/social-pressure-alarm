import type { GracePassEvent } from '@/lib/grace-pass-sync';
import { getSocialSessionForSync, getSupabaseClient } from '@/lib/social/client';

type GracePassEventRow = {
  kind: 'earned' | 'used';
  occurred_at: string;
  alarm_id: string | null;
  missed_at: string | null;
};

/** More than saved history can hold, so every miss it still shows can be matched. */
const MAX_GRACE_PASS_EVENTS = 500;
const MISSING_TABLE_CODES = ['PGRST205', '42P01'];

async function getGracePassContext() {
  const client = getSupabaseClient();
  const session = await getSocialSessionForSync();
  return client && session?.user ? { client, userId: session.user.id } : null;
}

export async function listMyGracePassEvents(): Promise<GracePassEvent[]> {
  const context = await getGracePassContext();

  if (!context) {
    return [];
  }

  const { data, error } = await context.client
    .from('grace_pass_events')
    .select('kind, occurred_at, alarm_id, missed_at')
    .eq('user_id', context.userId)
    .order('occurred_at', { ascending: false })
    .limit(MAX_GRACE_PASS_EVENTS)
    .retry(false);

  if (error) {
    throw error;
  }

  return ((data ?? []) as GracePassEventRow[]).flatMap((row): GracePassEvent[] => {
    if (row.kind === 'earned') {
      return [{ kind: 'earned', occurredAt: row.occurred_at }];
    }

    return row.alarm_id && row.missed_at
      ? [{ kind: 'used', occurredAt: row.occurred_at, alarmId: row.alarm_id, missedAt: row.missed_at }]
      : [];
  });
}

export async function uploadGracePassEvents(events: GracePassEvent[]) {
  const context = await getGracePassContext();

  if (!context || events.length === 0) {
    return;
  }

  const { error } = await context.client.from('grace_pass_events').upsert(
    events.map((event) => ({
      user_id: context.userId,
      kind: event.kind,
      occurred_at: event.occurredAt,
      alarm_id: event.kind === 'used' ? event.alarmId : null,
      missed_at: event.kind === 'used' ? event.missedAt : null,
    })),
    { ignoreDuplicates: true, onConflict: 'user_id,kind,occurred_at' }
  );

  if (error) {
    throw error;
  }
}

export async function clearMyGracePassEvents() {
  const context = await getGracePassContext();

  if (!context) {
    return;
  }

  const { error } = await context.client.from('grace_pass_events').delete().eq('user_id', context.userId);

  // A backend without the table yet has nothing to delete.
  if (error && !MISSING_TABLE_CODES.includes(error.code)) {
    throw error;
  }
}
