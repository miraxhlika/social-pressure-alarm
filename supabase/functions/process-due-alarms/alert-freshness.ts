/** An alert older than this would ask friends to act on something long over. */
export const ALERT_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * The outbox keeps everything queued while the minute job is not running, so the
 * next run would otherwise send all the old misses at once. A miss is as old as
 * the run itself; a correction is as old as the moment it was made.
 */
export function isAlertStillUseful(
  item: { kind: 'missed_checkpoint' | 'outcome_correction'; created_at: string },
  eventResolvedAt: string,
  now = Date.now()
) {
  const happenedAt = new Date(item.kind === 'outcome_correction' ? item.created_at : eventResolvedAt).getTime();

  return Number.isFinite(happenedAt) && now - happenedAt <= ALERT_MAX_AGE_MS;
}
