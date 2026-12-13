/**
 * What to do with a queued event the server did not accept:
 * - `retry`: something went wrong on the way; send it again and report the error.
 * - `wait`: its checkpoint has not been uploaded yet; send it again, nothing is wrong.
 * - `drop`: the answer will never change, so retrying would only keep the sync issue on screen.
 */
export type SyncFailureAction = 'retry' | 'wait' | 'drop';

/** `isCheckpointOnPhone` is whether this phone still has the checkpoint the event belongs to. */
export function getRejectedEventAction(reason: unknown, isCheckpointOnPhone: boolean): SyncFailureAction {
  // The one rejection that can resolve itself, as long as the checkpoint is still around to upload.
  if (reason === 'alarm_not_found' && isCheckpointOnPhone) {
    return 'wait';
  }

  return 'drop';
}

/** Postgres classes 22 (bad data) and 23 (broken constraint) describe the event itself, not the connection. */
export function getFailedEventAction(error: unknown): SyncFailureAction {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : null;

  // 23505 is another request saving the same event first; the next attempt is answered as a duplicate.
  if (typeof code !== 'string' || code === '23505') {
    return 'retry';
  }

  return /^2[23][0-9A-Z]{3}$/.test(code) ? 'drop' : 'retry';
}
