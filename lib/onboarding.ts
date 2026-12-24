import type { Href, ImperativeRouter } from 'expo-router';

import { trackAnalyticsEvent } from '@/lib/analytics';
import { readOnboardingStep, type OnboardingStatus, type OnboardingStep } from '@/lib/first-setup-plan';
import { getNotificationPermissionState } from '@/lib/notifications';
import {
  readDeviceStorageValue,
  readScopedStorageValue,
  writeDeviceStorageValue,
} from '@/lib/storage';

const ONBOARDING_STORAGE_KEY = 'social-pressure-alarm/onboarding';

export type OnboardingState = {
  status: OnboardingStatus;
  currentStep: OnboardingStep;
  updatedAt: string | null;
};

function createDefaultOnboardingState(): OnboardingState {
  return {
    status: 'pending',
    currentStep: 'welcome',
    updatedAt: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeOnboardingStatus(value: unknown): OnboardingStatus {
  return value === 'active' || value === 'completed' || value === 'skipped' ? value : 'pending';
}

function normalizeOptionalIsoString(value: unknown) {
  if (typeof value !== 'string') {
    return null;
  }

  return Number.isNaN(new Date(value).getTime()) ? null : value;
}

export async function readOnboardingState() {
  const deviceValue = await readDeviceStorageValue(ONBOARDING_STORAGE_KEY);
  const scopedValue = deviceValue === null ? await readScopedStorageValue(ONBOARDING_STORAGE_KEY) : null;
  const storedValue = deviceValue ?? scopedValue?.value ?? null;

  if (!storedValue) {
    return createDefaultOnboardingState();
  }

  try {
    const parsed = JSON.parse(storedValue);

    if (!isRecord(parsed)) {
      return createDefaultOnboardingState();
    }

    const status = normalizeOnboardingStatus(parsed.status);

    const normalizedState = {
      status,
      currentStep: readOnboardingStep(parsed.currentStep),
      updatedAt: normalizeOptionalIsoString(parsed.updatedAt),
    };

    if (deviceValue === null && scopedValue?.value) {
      await writeDeviceStorageValue(ONBOARDING_STORAGE_KEY, JSON.stringify(normalizedState));
    }

    return normalizedState;
  } catch {
    return createDefaultOnboardingState();
  }
}

export async function writeOnboardingState(
  status: OnboardingStatus,
  currentStep: OnboardingStep = 'welcome'
) {
  const nextState: OnboardingState = {
    status,
    currentStep,
    updatedAt: new Date().toISOString(),
  };

  await writeDeviceStorageValue(ONBOARDING_STORAGE_KEY, JSON.stringify(nextState));

  return nextState;
}

export async function markOnboardingActive(currentStep: OnboardingStep = 'welcome') {
  return writeOnboardingState('active', currentStep);
}

export async function markOnboardingCompleted() {
  return writeOnboardingState('completed');
}

export async function markOnboardingSkipped() {
  return writeOnboardingState('skipped');
}

/** Every way of finishing setup ends here, so it is counted once. Skipping it is not finishing. */
export async function finishOnboarding({ isSignedIn }: { isSignedIn: boolean }) {
  await markOnboardingCompleted();
  await trackAnalyticsEvent('onboarding_completed', {
    mode: isSignedIn ? 'optional_sign_in' : 'local',
    notificationPermission: await getNotificationPermissionState().catch(() => 'undetermined' as const),
  });
}

/** Sign-in and the full form open on top of setup. This takes it away too, so nobody can swipe back to it. */
export function leaveSetup(router: ImperativeRouter, href: Href) {
  if (router.canDismiss()) {
    router.dismissAll();
  }

  router.replace(href);
}
