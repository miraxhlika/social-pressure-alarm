import { CHECKPOINT_ALARM_SOUND } from './attention-plan';

/**
 * Which sound the alarms on this phone play. A choice that can't be played becomes Crisp Beacon,
 * because an alarm must never be silent. No React Native imports so Deno can test it.
 */

/**
 * iOS plays an alarm sound at one volume and offers no way to raise it. A rise can only be part of
 * the file, which has to stay under 30 seconds and repeats, so the alarm would fall quiet again and
 * again. That is why there is no gentle start here.
 */
export const LONGEST_SOUND_SECONDS = 29;

export const ALARM_TONES = [
  { id: 'crisp-beacon', fileName: CHECKPOINT_ALARM_SOUND, label: 'Crisp Beacon', description: 'A clear double chime, again and again.' },
  { id: 'marimba-walk', fileName: 'marimba_walk.wav', label: 'Marimba Walk', description: 'Wooden notes at a steady pace.' },
  { id: 'harbor-bell', fileName: 'harbor_bell.wav', label: 'Harbor Bell', description: 'Two slow bells answering each other.' },
  { id: 'sunrise-swell', fileName: 'sunrise_swell.wav', label: 'Sunrise Swell', description: 'Warm swells. The softest of the four.' },
] as const;

export type AlarmToneId = (typeof ALARM_TONES)[number]['id'];
export type AlarmSoundChoice = AlarmToneId | 'own';

export type OwnSound = {
  /** New for each recording or file, so alarms that hold the last one are replaced. */
  fileName: string;
  name: string;
  /** Before short ones are repeated. */
  seconds: number;
};

export type SavedAlarmSound = {
  /** Whose it is. A sound from before signing in moves to the account. */
  scope: string;
  choice: AlarmSoundChoice;
  own: OwnSound | null;
};

const DEFAULT_CHOICE: AlarmSoundChoice = 'crisp-beacon';
export const LONGEST_NAME = 40;
export const DEFAULT_OWN_NAME = 'My sound';

export function createAlarmSound(scope: string): SavedAlarmSound {
  return { scope, choice: DEFAULT_CHOICE, own: null };
}

function normalizeOwnSound(value: unknown): OwnSound | null {
  const own = (typeof value === 'object' && value !== null ? value : {}) as Partial<OwnSound>;
  return typeof own.fileName === 'string' && /^own-sound-[0-9a-f-]+\.wav$/.test(own.fileName)
    ? {
        fileName: own.fileName,
        name: cleanSoundName(typeof own.name === 'string' ? own.name : ''),
        seconds: typeof own.seconds === 'number' && Number.isFinite(own.seconds) ? Math.max(0, own.seconds) : 0,
      }
    : null;
}

/** What is saved, for the person using the app now. Someone else's sound is not theirs to hear. */
export function readSavedAlarmSound(rawValue: string | null, scope: string, guestScope: string): SavedAlarmSound {
  try {
    const value = JSON.parse(rawValue ?? 'null') as Partial<SavedAlarmSound> | null;

    if (!value || (value.scope !== scope && value.scope !== guestScope)) {
      return createAlarmSound(scope);
    }

    const own = normalizeOwnSound(value.own);
    const isKnown = value.choice === 'own' ? own !== null : ALARM_TONES.some((tone) => tone.id === value.choice);
    return { scope, choice: isKnown ? (value.choice as AlarmSoundChoice) : DEFAULT_CHOICE, own };
  } catch {
    return createAlarmSound(scope);
  }
}

export function getSoundFileName({ choice, own }: Pick<SavedAlarmSound, 'choice' | 'own'>) {
  return choice === 'own'
    ? (own?.fileName ?? CHECKPOINT_ALARM_SOUND)
    : (ALARM_TONES.find((tone) => tone.id === choice)?.fileName ?? CHECKPOINT_ALARM_SOUND);
}

/** The file alarms get. `canPlay` asks the phone, which opens the file. */
export function resolveAlarmSoundFile(
  saved: Pick<SavedAlarmSound, 'choice' | 'own'>,
  isSwitchedOn: boolean,
  canPlay: (fileName: string) => boolean
): string {
  const fileName = isSwitchedOn ? getSoundFileName(saved) : CHECKPOINT_ALARM_SOUND;
  return fileName === CHECKPOINT_ALARM_SOUND || canPlay(fileName) ? fileName : CHECKPOINT_ALARM_SOUND;
}

export function getSoundLabel({ choice, own }: Pick<SavedAlarmSound, 'choice' | 'own'>) {
  return choice === 'own' && own ? own.name : (ALARM_TONES.find((tone) => tone.id === choice) ?? ALARM_TONES[0]).label;
}

/** One line, not empty, and short enough for a row. */
export function cleanSoundName(name: string) {
  return [...name.replace(/\s+/g, ' ').trim()].slice(0, LONGEST_NAME).join('').trim() || DEFAULT_OWN_NAME;
}

/** `Morning_song.mp3` becomes `Morning song`. */
export function getNameFromFile(fileName: string | undefined) {
  return cleanSoundName((fileName ?? '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_+/g, ' '));
}

export function getLatestStart(seconds: number) {
  return Math.max(0, seconds - LONGEST_SOUND_SECONDS);
}

export function clampStart(startSeconds: number, seconds: number) {
  return Math.min(Math.max(0, startSeconds), getLatestStart(seconds));
}

/** `0:07`, `1:02:05`. */
export function formatSoundTime(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  const rest = `${whole % 60}`.padStart(2, '0');
  const minutes = Math.floor(whole / 60);
  return minutes < 60
    ? `${minutes}:${rest}`
    : `${Math.floor(minutes / 60)}:${`${minutes % 60}`.padStart(2, '0')}:${rest}`;
}

/** For screen readers. */
export function describeSoundTime(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(whole / 60);
  const parts = [
    minutes > 0 ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}` : null,
    whole % 60 > 0 || minutes === 0 ? `${whole % 60} ${whole % 60 === 1 ? 'second' : 'seconds'}` : null,
  ];
  return parts.filter(Boolean).join(' ');
}

/** What went wrong with a file or a recording, and what to do about it. */
export function describeSoundProblem(code: unknown, source: 'file' | 'recording') {
  switch (code) {
    case 'ERR_SOUND_TOO_QUIET':
      return source === 'file'
        ? 'This part is too quiet to wake anyone. Choose another part or another file.'
        : 'That was too quiet to wake anyone. Record again, closer to the phone.';
    case 'ERR_SOUND_TOO_SHORT':
      return source === 'file'
        ? 'This is too short for an alarm. Choose a longer part.'
        : 'That was too short. Record for at least a second.';
    default:
      return source === 'file'
        ? 'This file can’t be played as an alarm. Songs from Apple Music are protected. Try an MP3, M4A or WAV file.'
        : 'The recording couldn’t be saved. Try again.';
  }
}
