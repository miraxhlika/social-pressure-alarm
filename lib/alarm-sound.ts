import {
  type AlarmSoundChoice,
  type SavedAlarmSound,
  cleanSoundName,
  readSavedAlarmSound,
  resolveAlarmSoundFile,
} from '@/lib/alarm-sound-plan';
import { CHECKPOINT_ALARM_SOUND } from '@/lib/attention-plan';
import {
  canChangeAlarmSound,
  discardSoundDraft,
  getAlarmSoundUri,
  pruneOwnSoundFiles,
  saveOwnSoundFile,
} from '@/lib/checkpoint-alarm';
import { isFeatureOn, loadFeatureSwitches } from '@/lib/feature-switches';
import { createTurnQueue } from '@/lib/local-changes-plan';
import {
  GUEST_STORAGE_SCOPE,
  getActiveStorageScope,
  readDeviceStorageValue,
  removeDeviceStorageValue,
  writeDeviceStorageValue,
} from '@/lib/storage';

/** The sound of every real alarm on this phone. It is never synced, and a sound of your own never leaves the phone. */
const ALARM_SOUND_STORAGE_KEY = 'social-pressure-alarm/alarm-sound';

/** One change at a time, so a file is never tidied away between saving it and choosing it. */
const runInTurn = createTurnQueue();

/** Whether to offer the choice. Ask only where real alarms exist. */
export function isAlarmSoundChoiceOn() {
  return canChangeAlarmSound() && isFeatureOn('alarm_sounds');
}

export async function readAlarmSound(): Promise<SavedAlarmSound> {
  const [scope, rawValue] = await Promise.all([
    getActiveStorageScope(),
    readDeviceStorageValue(ALARM_SOUND_STORAGE_KEY),
  ]);
  return readSavedAlarmSound(rawValue, scope, GUEST_STORAGE_SCOPE);
}

function canPlay(fileName: string) {
  return getAlarmSoundUri(fileName) !== null;
}

/** The file for the next alarm that is set. Whatever goes wrong, it is one that can be heard. */
export async function getAlarmSoundFile(): Promise<string> {
  try {
    await loadFeatureSwitches();
    return resolveAlarmSoundFile(await readAlarmSound(), isAlarmSoundChoiceOn(), canPlay);
  } catch {
    return CHECKPOINT_ALARM_SOUND;
  }
}

/** Saves the change, then gives it to the alarms that are already set. */
async function changeAlarmSound(change: (saved: SavedAlarmSound) => Promise<SavedAlarmSound> | SavedAlarmSound) {
  const next = await runInTurn(async () => {
    const changed = await change(await readAlarmSound());
    await writeDeviceStorageValue(ALARM_SOUND_STORAGE_KEY, JSON.stringify(changed));
    return changed;
  });
  void updateSetAlarms();
  return next;
}

async function updateSetAlarms() {
  try {
    const { hydrateAlarmRuntimeForCurrentUser } = await import('@/lib/alarms');
    await hydrateAlarmRuntimeForCurrentUser({ force: true });
  } catch {
    // Alarms keep the sound they have. The next load tries again.
  }
  // Now that no alarm needs the sound before this one.
  await tidyAlarmSounds();
}

export function chooseAlarmSound(choice: AlarmSoundChoice) {
  return changeAlarmSound((saved) => ({ ...saved, choice: choice === 'own' && !saved.own ? saved.choice : choice }));
}

/** Makes part of a recording or a file the alarm sound, in place of an earlier one. */
export function saveOwnSound(draft: { uri: string; startSeconds: number; name: string }) {
  return changeAlarmSound(async (saved) => {
    const { fileName, seconds } = await saveOwnSoundFile(draft.uri, draft.startSeconds);
    return { ...saved, choice: 'own', own: { fileName, name: cleanSoundName(draft.name), seconds } };
  });
}

export function renameOwnSound(name: string) {
  return runInTurn(async () => {
    const saved = await readAlarmSound();
    const renamed = { ...saved, own: saved.own && { ...saved.own, name: cleanSoundName(name) } };
    await writeDeviceStorageValue(ALARM_SOUND_STORAGE_KEY, JSON.stringify(renamed));
    return renamed;
  });
}

export function deleteOwnSound() {
  return changeAlarmSound((saved) => ({
    ...saved,
    choice: saved.choice === 'own' ? 'crisp-beacon' : saved.choice,
    own: null,
  }));
}

/** Back to Crisp Beacon, for signing out and for deleting data. Remove the alarms first: they still need the file. */
export async function forgetAlarmSound() {
  await runInTurn(() => removeDeviceStorageValue(ALARM_SOUND_STORAGE_KEY));
  await tidyAlarmSounds();
}

/** Removes sounds nobody uses, also those of someone who has signed out. */
export async function tidyAlarmSounds() {
  if (!canChangeAlarmSound()) {
    return;
  }

  await runInTurn(async () => {
    const saved = await readAlarmSound();
    const rawValue = await readDeviceStorageValue(ALARM_SOUND_STORAGE_KEY);
    const ownValue = JSON.stringify(saved);

    // Signing in or out changed whose it is. Said here, so a guest's sound doesn't outlive the account.
    if (rawValue !== null && rawValue !== ownValue) {
      await writeDeviceStorageValue(ALARM_SOUND_STORAGE_KEY, ownValue);
    }
    await pruneOwnSoundFiles(saved.own?.fileName ?? null);
  }).catch(() => null);
}

/** Never fails: iOS clears these folders by itself too. */
export async function discardDraft(uri: string) {
  await discardSoundDraft(uri).catch(() => null);
}
