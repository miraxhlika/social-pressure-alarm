import {
  ANDROID_CUSTOM_SOUND_CHANNELS,
  DEFAULT_ALARM_CHANNEL_ID,
  NOTIFICATION_SOUND_IDS,
  NOTIFICATION_SOUND_OPTIONS,
  getAndroidChannelIdForSound,
  getNotificationSoundFileName,
  normalizeNotificationSoundId,
  resolveNotificationSoundId,
} from './notification-sounds.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('sound ids map to bundled filenames that are valid Android raw resources', () => {
  assertEquals(getNotificationSoundFileName('default'), 'default');
  assertEquals(getNotificationSoundFileName('terracotta-chime'), 'terracotta_chime.wav');
  assertEquals(getNotificationSoundFileName('sunrise-pulse'), 'sunrise_pulse.wav');
  assertEquals(getNotificationSoundFileName('crisp-beacon'), 'crisp_beacon.wav');

  for (const soundId of NOTIFICATION_SOUND_IDS) {
    const fileName = getNotificationSoundFileName(soundId);
    if (soundId !== 'default' && !/^[a-z0-9_]+\.wav$/.test(fileName)) {
      throw new Error(`${fileName} is not a valid Android raw resource name`);
    }
  }
});

Deno.test('default sound keeps the original channel, custom sounds get their own', () => {
  assertEquals(getAndroidChannelIdForSound('default'), DEFAULT_ALARM_CHANNEL_ID);
  assertEquals(DEFAULT_ALARM_CHANNEL_ID, 'social-pressure-alarm');
  assertEquals(getAndroidChannelIdForSound('terracotta-chime'), 'checkpoint-sound-terracotta-chime-v1');
  assertEquals(getAndroidChannelIdForSound('sunrise-pulse'), 'checkpoint-sound-sunrise-pulse-v1');
  assertEquals(getAndroidChannelIdForSound('crisp-beacon'), 'checkpoint-sound-crisp-beacon-v1');

  const channelIds = NOTIFICATION_SOUND_IDS.map(getAndroidChannelIdForSound);
  assertEquals(new Set(channelIds).size, channelIds.length);
});

Deno.test('every custom sound has exactly one Android channel with its file', () => {
  assertEquals(
    ANDROID_CUSTOM_SOUND_CHANNELS.map((channel) => [channel.id, channel.sound]),
    [
      ['checkpoint-sound-terracotta-chime-v1', 'terracotta_chime.wav'],
      ['checkpoint-sound-sunrise-pulse-v1', 'sunrise_pulse.wav'],
      ['checkpoint-sound-crisp-beacon-v1', 'crisp_beacon.wav'],
    ]
  );
});

Deno.test('per-checkpoint override wins over the global preference', () => {
  assertEquals(resolveNotificationSoundId({ kind: 'primary' }), 'default');
  assertEquals(resolveNotificationSoundId({ preferenceSoundId: 'sunrise-pulse', kind: 'primary' }), 'sunrise-pulse');
  assertEquals(
    resolveNotificationSoundId({ alarmSoundId: 'terracotta-chime', preferenceSoundId: 'sunrise-pulse', kind: 'primary' }),
    'terracotta-chime'
  );
  assertEquals(
    resolveNotificationSoundId({ alarmSoundId: 'default', preferenceSoundId: 'sunrise-pulse', kind: 'readiness' }),
    'default'
  );
});

Deno.test('urgency reminders switch to Crisp Beacon only when a custom tone is active', () => {
  assertEquals(resolveNotificationSoundId({ preferenceSoundId: 'terracotta-chime', kind: 'urgency' }), 'crisp-beacon');
  assertEquals(resolveNotificationSoundId({ alarmSoundId: 'sunrise-pulse', kind: 'urgency' }), 'crisp-beacon');
  assertEquals(resolveNotificationSoundId({ preferenceSoundId: 'default', kind: 'urgency' }), 'default');
  assertEquals(
    resolveNotificationSoundId({ alarmSoundId: 'default', preferenceSoundId: 'terracotta-chime', kind: 'urgency' }),
    'default'
  );
  assertEquals(resolveNotificationSoundId({ preferenceSoundId: 'sunrise-pulse', kind: 'snooze' }), 'sunrise-pulse');
});

Deno.test('unknown stored values normalize away so legacy alarms keep working', () => {
  assertEquals(normalizeNotificationSoundId(undefined), undefined);
  assertEquals(normalizeNotificationSoundId(null), undefined);
  assertEquals(normalizeNotificationSoundId('air-horn'), undefined);
  assertEquals(normalizeNotificationSoundId(3), undefined);
  assertEquals(normalizeNotificationSoundId('crisp-beacon'), 'crisp-beacon');
});

Deno.test('picker options cover every sound id once', () => {
  assertEquals(
    [...NOTIFICATION_SOUND_OPTIONS.map((option) => option.id)].sort(),
    [...NOTIFICATION_SOUND_IDS].sort()
  );
});
