import type { ErrorEvent } from '@sentry/react-native';

/**
 * What a crash report may contain. No React Native imports so Deno can test it.
 *
 * `cleanCrashReport` only sees JavaScript errors. iOS sends native crashes by
 * itself, so `CRASH_REPORT_OPTIONS` has to keep those clean from the start.
 */

export const CRASH_REPORT_OPTIONS = {
  sendDefaultPii: false,
  // The trail of taps, screens and web addresses before a crash. Native crashes would carry it unfiltered.
  maxBreadcrumbs: 0,
  // Reads text from the phone's memory into the report.
  enableMemoryIntrospection: false,
  attachScreenshot: false,
  attachViewHierarchy: false,
  enableCaptureFailedRequests: false,
  // Usage is counted in our own Supabase, not here.
  enableAutoSessionTracking: false,
} as const;

/** Phone model, iOS version and app version, but nothing about the person. */
const KEPT_CONTEXTS = ['app', 'device', 'os', 'react_native_context'];

/** Removes the parts of an error message that could repeat what someone typed. */
export function redactMessage(message: string) {
  return message
    .replace(/"[^"]*"|“[^”]*”/g, '"…"')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '…')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#]+)[?#]\S*/gi, '$1');
}

export function cleanCrashReport(event: ErrorEvent): ErrorEvent {
  const { breadcrumbs, extra, logentry, request, server_name, user, ...kept } = event;
  const contexts = Object.fromEntries(
    Object.entries(event.contexts ?? {}).filter(([name]) => KEPT_CONTEXTS.includes(name))
  );

  if (contexts.device) {
    // Often "Ana's iPhone".
    const { name, ...device } = contexts.device;
    contexts.device = device;
  }

  if (contexts.app) {
    // The same on every report from one phone.
    const { device_app_hash, ...app } = contexts.app;
    contexts.app = app;
  }

  return {
    ...kept,
    contexts,
    message: event.message === undefined ? undefined : redactMessage(event.message),
    exception: event.exception && {
      ...event.exception,
      values: event.exception.values?.map((exception) => ({
        ...exception,
        value: exception.value === undefined ? undefined : redactMessage(exception.value),
      })),
    },
  };
}
