import { getSocialSession, getSupabaseClient } from '@/lib/social/client';
import type { FailureHistoryEntry } from '@/types/alarm';

/** Adds late times to the misses the account already has. The server keeps the newest change. */
export async function uploadLateLogs(entries: FailureHistoryEntry[]) {
  const client = getSupabaseClient();
  const session = await getSocialSession();

  if (!client || !session?.user) {
    return;
  }

  for (const entry of entries) {
    // The server finds a miss by its scheduled time.
    if (!entry.scheduledFor || !entry.lateLoggedAt) {
      continue;
    }

    const { error } = await client.rpc('log_checkpoint_late', {
      alarm_id_input: entry.alarmId,
      scheduled_for_input: entry.scheduledFor,
      done_late_at_input: entry.doneLateAt ?? null,
      logged_at_input: entry.lateLoggedAt,
    });

    if (error) {
      throw error;
    }
  }
}
