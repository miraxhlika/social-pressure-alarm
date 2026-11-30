/**
 * Pure mapping between Checkpoint soundscape ids, the bundled notification
 * files, and Android notification channels. Kept free of React Native imports
 * so the mapping can be unit tested with Deno.
 */

import { NOTIFICATION_SOUND_IDS, NotificationSoundId } from '../types/alarm';

export { NOTIFICATION_SOUND_IDS };
export type { NotificationSoundId };
export type CustomNotificationSoundId = Exclude<NotificationSoundId, 'default'>;

/** The original channel: system default sound. Existing installs keep it. */
export const DEFAULT_ALARM_CHANNEL_ID = 'social-pressure-alarm';

/**
 * Android locks a channel's sound when the channel is first created, so every
 * custom tone gets its own channel. Bump the version suffix if a tone file is
 * ever replaced, otherwise devices keep playing the old sound.
 */
const SOUND_CHANNEL_VERSION = 'v1';

export type NotificationSoundOption = {
  id: NotificationSoundId;
  label: string;
  description: string;
  /** Length of the bundled file, used to time the in-app preview indicator. */
  previewDurationMs: number;
};

/**
 * Bundled filenames. Android raw resources only allow [a-z0-9_], so the
 * files use underscores even though the ids use hyphens.
 */
const CUSTOM_SOUND_FILE_NAMES: Record<CustomNotificationSoundId, string> = {
  'terracotta-chime': 'terracotta_chime.wav',
  'sunrise-pulse': 'sunrise_pulse.wav',
  'crisp-beacon': 'crisp_beacon.wav',
};

const CUSTOM_SOUND_CHANNEL_NAMES: Record<CustomNotificationSoundId, string> = {
  'terracotta-chime': 'Checkpoint reminders · Terracotta Chime',
  'sunrise-pulse': 'Checkpoint reminders · Sunrise Pulse',
  'crisp-beacon': 'Checkpoint reminders · Crisp Beacon',
};

export const NOTIFICATION_SOUND_OPTIONS: readonly NotificationSoundOption[] = [
  {
    id: 'terracotta-chime',
    label: 'Terracotta Chime',
    description: 'Warm marimba triad. The Checkpoint signature.',
    previewDurationMs: 3400,
  },
  {
    id: 'sunrise-pulse',
    label: 'Sunrise Pulse',
    description: 'A gentle rising glow for mornings.',
    previewDurationMs: 5200,
  },
  {
    id: 'crisp-beacon',
    label: 'Crisp Beacon',
    description: 'Clear double chime that is hard to miss.',
    previewDurationMs: 2600,
  },
  {
    id: 'default',
    label: 'System default',
    description: 'Your device notification sound.',
    previewDurationMs: 0,
  },
];

/** The sound used when urgency reminders fire with any custom tone active. */
export const URGENCY_NOTIFICATION_SOUND_ID: CustomNotificationSoundId = 'crisp-beacon';

export function isNotificationSoundId(value: unknown): value is NotificationSoundId {
  return typeof value === 'string' && (NOTIFICATION_SOUND_IDS as readonly string[]).includes(value);
}

/** Returns a valid id or `undefined`, so stored/remote junk never breaks scheduling. */
export function normalizeNotificationSoundId(value: unknown): NotificationSoundId | undefined {
  return isNotificationSoundId(value) ? value : undefined;
}

export function getNotificationSoundOption(soundId: NotificationSoundId) {
  return NOTIFICATION_SOUND_OPTIONS.find((option) => option.id === soundId) ?? NOTIFICATION_SOUND_OPTIONS[0];
}

/**
 * Picks the tone for one notification. A per-checkpoint override wins over
 * the global preference. Urgency follow-ups switch to Crisp Beacon whenever a
 * custom tone is active, so the second nudge sounds different from the first.
 */
export function resolveNotificationSoundId({
  alarmSoundId,
  kind,
  preferenceSoundId,
}: {
  alarmSoundId?: NotificationSoundId;
  kind?: string;
  preferenceSoundId?: NotificationSoundId;
}): NotificationSoundId {
  const baseSoundId = alarmSoundId ?? preferenceSoundId ?? 'default';

  if (kind === 'urgency' && baseSoundId !== 'default') {
    return URGENCY_NOTIFICATION_SOUND_ID;
  }

  return baseSoundId;
}

/** Value for `NotificationContentInput.sound` (iOS reads the bundled filename). */
export function getNotificationSoundFileName(soundId: NotificationSoundId) {
  return soundId === 'default' ? 'default' : CUSTOM_SOUND_FILE_NAMES[soundId];
}

export function getAndroidChannelIdForSound(soundId: NotificationSoundId) {
  return soundId === 'default' ? DEFAULT_ALARM_CHANNEL_ID : `checkpoint-sound-${soundId}-${SOUND_CHANNEL_VERSION}`;
}

export type AndroidSoundChannelDefinition = {
  id: string;
  name: string;
  sound: string;
};

export const ANDROID_CUSTOM_SOUND_CHANNELS: readonly AndroidSoundChannelDefinition[] = (
  Object.keys(CUSTOM_SOUND_FILE_NAMES) as CustomNotificationSoundId[]
).map((soundId) => ({
  id: getAndroidChannelIdForSound(soundId),
  name: CUSTOM_SOUND_CHANNEL_NAMES[soundId],
  sound: CUSTOM_SOUND_FILE_NAMES[soundId],
}));
