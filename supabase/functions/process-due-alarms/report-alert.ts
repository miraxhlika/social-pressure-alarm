/** What the alert needs from the database and from Expo, so Deno can test it without either. */
export type ReportAlertSteps = {
  /** Open reports the owner hasn't been told about. */
  getWaitingReportIds: () => Promise<string[]>;
  getOwnerTokens: () => Promise<string[]>;
  /** Returns how many phones Expo accepted the alert for. */
  send: (tokens: string[], message: ReportAlertMessage) => Promise<number>;
  markAlerted: (reportIds: string[]) => Promise<void>;
};

export type ReportAlertMessage = { title: string; body: string };

/** Shows on a lock screen, so it says nothing about who was reported or why. */
export function getReportAlertMessage(count: number): ReportAlertMessage {
  return {
    title: count === 1 ? 'New report' : `${count} new reports`,
    body: `Open open_reports in Supabase to read ${count === 1 ? 'it' : 'them'}.`,
  };
}

/**
 * One alert for everything waiting. Reports are only marked once a phone was reached, so
 * a failed send, or an owner who is signed out, is tried again on the next run.
 */
export async function alertOwnerAboutReports(steps: ReportAlertSteps): Promise<number> {
  const reportIds = await steps.getWaitingReportIds();
  if (reportIds.length === 0) return 0;

  const tokens = await steps.getOwnerTokens();
  if (tokens.length === 0) throw new Error('The owner has no phone to alert.');

  const reached = await steps.send(tokens, getReportAlertMessage(reportIds.length));
  if (reached === 0) throw new Error('No phone accepted the report alert.');

  await steps.markAlerted(reportIds);
  return reportIds.length;
}

/** Expo answers 200 even when it refuses every message, and says so per message. */
export function countAcceptedTickets(answer: unknown): number {
  const tickets = (answer as { data?: unknown } | null)?.data;
  return Array.isArray(tickets) ? tickets.filter((ticket) => ticket?.status === 'ok').length : 0;
}
