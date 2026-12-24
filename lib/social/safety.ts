import { hydrateAlarmRuntimeForCurrentUser } from '@/lib/alarms';
import { clearMySocialCirclesCache } from '@/lib/social/circles';
import { getSupabaseClient } from '@/lib/social/client';
import { BlockedPersonRow, ReportReason, mapBlockedPerson, trimReportDetails } from '@/lib/social/safety-plan';

async function callServer(name: string, params?: Record<string, unknown>) {
  const client = getSupabaseClient();

  if (!client) {
    throw new Error('Supabase is not configured for this app.');
  }

  const { data, error } = await client.rpc(name, params);

  if (error) {
    throw error;
  }

  return data as unknown;
}

/** Hides you and this person from each other everywhere. Resolves only once the server has done it. */
export async function blockPerson(personId: string) {
  await callServer('block_user', { user_id_input: personId });
  clearMySocialCirclesCache();
  // Blocking the owner leaves the circle, so this picks up the checkpoints the server made private.
  void hydrateAlarmRuntimeForCurrentUser({ force: true }).catch(() => null);
}

export async function unblockPerson(personId: string) {
  await callServer('unblock_user', { user_id_input: personId });
  clearMySocialCirclesCache();
}

export async function listBlockedPeople() {
  return ((await callServer('list_blocked_people')) as BlockedPersonRow[] | null ?? []).map(mapBlockedPerson);
}

/** Sending the same `reportId` again counts as one report, so trying again after a lost answer is safe. */
export async function reportPerson(report: {
  reportId: string;
  personId: string;
  reason: ReportReason;
  details: string;
  circleId: string;
  alarmEventId?: string;
}) {
  await callServer('report_user', {
    report_id_input: report.reportId,
    reported_user_id_input: report.personId,
    reason_input: report.reason,
    details_input: trimReportDetails(report.details),
    circle_id_input: report.circleId,
    alarm_event_id_input: report.alarmEventId ?? null,
  });
}
