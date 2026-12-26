import { Camera } from 'expo-camera';

import { getAttentionOnThisPhone } from '@/lib/alarm-engine';
import { readLocalAlarmStore, waitForAlarmHydration } from '@/lib/alarms';
import { findBedtimeProblems, getBedtimeProblemKey, planBedtimeNotice } from '@/lib/bedtime-check-plan';
import { getSystemAlarmAccess } from '@/lib/checkpoint-alarm';
import { loadFeatureSwitches } from '@/lib/feature-switches';
import { createTurnQueue } from '@/lib/local-changes-plan';
import {
  getNotificationPermissionState,
  isNotificationPermissionEnabled,
  readNotificationPreferences,
  setBedtimeNoticeAsync,
} from '@/lib/notifications';

/** Keeps the evening notice in step with what is saved. The rules are in `lib/bedtime-check-plan.ts`. */

const runInTurn = createTurnQueue();
let waitingCheck: Promise<void> | null = null;

async function isCameraRefused() {
  const permission = await Camera.getCameraPermissionsAsync().catch(() => null);
  return permission !== null && !permission.granted && !permission.canAskAgain;
}

async function checkBedtime() {
  const [{ alarms }, preferences, permission, isCameraOff] = await Promise.all([
    readLocalAlarmStore(),
    readNotificationPreferences(),
    getNotificationPermissionState(),
    isCameraRefused(),
    loadFeatureSwitches(),
  ]);

  // With notifications off nothing can be said in the evening. Today and the checkpoint say it instead.
  if (!preferences.bedtimeCheckEnabled || !isNotificationPermissionEnabled(permission)) {
    await setBedtimeNoticeAsync(null, []);
    return;
  }

  const now = Date.now();
  const problems = findBedtimeProblems({
    alarms,
    access: getSystemAlarmAccess(),
    getAttention: getAttentionOnThisPhone,
    isCameraOff,
    now,
  });
  await setBedtimeNoticeAsync(planBedtimeNotice(problems, now), problems.map(getBedtimeProblemKey));
}

/**
 * Looks again, once for any number of changes. It waits for a load that is still setting alarms,
 * because until then they can look as if they were missing.
 */
export function requestBedtimeCheck() {
  waitingCheck ??= waitForAlarmHydration()
    .then(() => {
      // A change from here on needs another look.
      waitingCheck = null;
      return runInTurn(checkBedtime);
    })
    .catch(() => undefined);
}
