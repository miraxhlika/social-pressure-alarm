import type { AudioPlayer, AudioSource } from 'expo-audio';

import { CustomNotificationSoundId, NotificationSoundId } from '@/lib/notification-sounds';

/**
 * In-app preview for the bundled notification tones and for alarm sounds. One sound plays at a time.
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
let activePlayer: AudioPlayer | null = null;
/** Goes up with each start and stop, so one that was still loading doesn't play after it. */
let turn = 0;

export function loadAudioModule() {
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
  turn += 1;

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

/** Resolves to `false` when audio is unavailable or something else was played or stopped meanwhile. */
async function play(source: AudioSource, { startSeconds = 0, endSeconds, onEnd, onProgress }: PlayOptions = {}) {
  stopNotificationSoundPreview();
  const ownTurn = turn;
  const audio = loadAudioModule();

  if (!audio) {
    return false;
  }

  try {
    // The user tapped preview on purpose, so play through the silent switch
    // but lower other audio rather than stopping it. Recording changes the mode, so set it each time.
    await audio.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, interruptionMode: 'duckOthers' });

    if (turn !== ownTurn) {
      return false;
    }

    const player = audio.createAudioPlayer(source, { updateInterval: 100 });
    activePlayer = player;

    player.addListener('playbackStatusUpdate', (status) => {
      if (turn !== ownTurn) {
        return;
      }
      if (status.didJustFinish || (endSeconds !== undefined && status.currentTime >= endSeconds)) {
        stopNotificationSoundPreview();
        onEnd?.();
      } else if (status.playing) {
        onProgress?.(status.currentTime);
      }
    });

    if (startSeconds > 0) {
      await player.seekTo(startSeconds);
      if (turn !== ownTurn) {
        return false;
      }
    }

    player.play();
    return true;
  } catch (error) {
    if (__DEV__) {
      console.warn('[sound-preview] Preview playback failed', error);
    }
    if (turn === ownTurn) {
      stopNotificationSoundPreview();
    }
    return false;
  }
}

type PlayOptions = {
  startSeconds?: number;
  endSeconds?: number;
  /** Not called when something else stops it. */
  onEnd?: () => void;
  onProgress?: (seconds: number) => void;
};

/**
 * Plays one tone once. Resolves to `false` when there is nothing to play
 * (the system default) or audio is unavailable, so callers can skip the
 * playing indicator.
 */
export async function playNotificationSoundPreview(soundId: NotificationSoundId) {
  if (soundId === 'default') {
    stopNotificationSoundPreview();
    return false;
  }

  return play(PREVIEW_SOURCES[soundId]);
}

/** Plays a file on this phone once, or a part of it. */
export function playSoundFile(uri: string, options?: PlayOptions) {
  return play({ uri }, options);
}
