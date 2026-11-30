import type { AudioPlayer } from 'expo-audio';

import { CustomNotificationSoundId, NotificationSoundId } from '@/lib/notification-sounds';

/**
 * In-app preview for the bundled notification tones.
 *
 * `expo-audio` is loaded lazily so a dev client built before it was added
 * simply skips the preview instead of crashing on a missing native module.
 */
const PREVIEW_SOURCES: Record<CustomNotificationSoundId, number> = {
  'terracotta-chime': require('@/assets/sounds/terracotta_chime.wav'),
  'sunrise-pulse': require('@/assets/sounds/sunrise_pulse.wav'),
  'crisp-beacon': require('@/assets/sounds/crisp_beacon.wav'),
};

type ExpoAudioModule = typeof import('expo-audio');

let audioModule: ExpoAudioModule | null | undefined;
let audioModeReady = false;
let activePlayer: AudioPlayer | null = null;

function loadAudioModule() {
  if (audioModule !== undefined) {
    return audioModule;
  }

  try {
    audioModule = require('expo-audio') as ExpoAudioModule;
  } catch {
    audioModule = null;
  }

  return audioModule;
}

export function stopNotificationSoundPreview() {
  if (!activePlayer) {
    return;
  }

  try {
    activePlayer.pause();
    activePlayer.remove();
  } catch {
    // Already released.
  }

  activePlayer = null;
}

/**
 * Plays one tone once. Resolves to `false` when there is nothing to play
 * (the system default) or audio is unavailable, so callers can skip the
 * playing indicator.
 */
export async function playNotificationSoundPreview(soundId: NotificationSoundId) {
  stopNotificationSoundPreview();

  if (soundId === 'default') {
    return false;
  }

  const audio = loadAudioModule();

  if (!audio) {
    return false;
  }

  try {
    if (!audioModeReady) {
      // The user tapped preview on purpose, so play through the silent switch
      // but lower other audio rather than stopping it.
      await audio.setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers' });
      audioModeReady = true;
    }

    const player = audio.createAudioPlayer(PREVIEW_SOURCES[soundId]);
    activePlayer = player;
    player.play();
    return true;
  } catch (error) {
    if (__DEV__) {
      console.warn('[sound-preview] Preview playback failed', error);
    }
    stopNotificationSoundPreview();
    return false;
  }
}
