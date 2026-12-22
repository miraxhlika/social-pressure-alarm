import * as Sentry from '@sentry/react-native';

import { readUsageSharingPreference, sendsUsage } from '@/lib/analytics';
import { CRASH_REPORT_OPTIONS, cleanCrashReport } from '@/lib/crash-report-plan';

/** Not a secret: it only allows sending reports. Without it nothing is reported. */
const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim();

let isRunning = false;
let lastSync: Promise<void> = Promise.resolve();

async function syncOnce() {
  const shouldRun = await readUsageSharingPreference();

  if (shouldRun === isRunning) {
    return;
  }

  if (shouldRun) {
    Sentry.init({ ...CRASH_REPORT_OPTIONS, beforeSend: cleanCrashReport, dsn });
  } else {
    // Also stops the native crash handler.
    await Sentry.close();
  }

  isRunning = shouldRun;
}

/** Starts or stops crash reports to match Share usage in Settings. Call it at launch and after a change. */
export function syncCrashReports(): Promise<void> {
  if (!dsn || !sendsUsage) {
    return Promise.resolve();
  }

  // One at a time, so quick taps on the switch end in the right state.
  lastSync = lastSync.then(syncOnce).catch(() => undefined);
  return lastSync;
}
