import {
  ALARM_TONES,
  LONGEST_SOUND_SECONDS,
  type SavedAlarmSound,
  clampStart,
  cleanSoundName,
  createAlarmSound,
  describeSoundTime,
  formatSoundTime,
  getNameFromFile,
  getSoundLabel,
  readSavedAlarmSound,
  resolveAlarmSoundFile,
} from './alarm-sound-plan.ts';
import { matchRings, planRings, type HeldRing } from './alarm-engine-plan.ts';
import { CHECKPOINT_ALARM_SOUND } from './attention-plan.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const OWN = { fileName: 'own-sound-1a2b3c4d-0000-4000-8000-000000000001.wav', name: 'Dog', seconds: 4 };
const saved = (value: Partial<SavedAlarmSound> = {}): SavedAlarmSound => ({ scope: 'guest', choice: 'own', own: OWN, ...value });
const read = (value: unknown, scope = 'guest') => readSavedAlarmSound(JSON.stringify(value), scope, 'guest');
const yes = () => true;
const no = () => false;

Deno.test('alarms play what was chosen', () => {
  assertEquals(resolveAlarmSoundFile(saved(), true, yes), OWN.fileName);
  assertEquals(resolveAlarmSoundFile(saved({ choice: 'harbor-bell' }), true, yes), 'harbor_bell.wav');
  assertEquals(resolveAlarmSoundFile(createAlarmSound('guest'), true, yes), CHECKPOINT_ALARM_SOUND);
});

Deno.test('a sound that can’t be played, or a switch that is off, means Crisp Beacon and never silence', () => {
  assertEquals(resolveAlarmSoundFile(saved(), true, no), CHECKPOINT_ALARM_SOUND);
  assertEquals(resolveAlarmSoundFile(saved({ choice: 'sunrise-swell' }), true, no), CHECKPOINT_ALARM_SOUND);
  assertEquals(resolveAlarmSoundFile(saved(), false, yes), CHECKPOINT_ALARM_SOUND);
  assertEquals(resolveAlarmSoundFile(saved({ own: null }), true, yes), CHECKPOINT_ALARM_SOUND);
  // Crisp Beacon itself is never in question, also when the phone can't answer.
  assertEquals(resolveAlarmSoundFile(createAlarmSound('guest'), true, no), CHECKPOINT_ALARM_SOUND);
});

Deno.test('damaged or unknown settings count as Crisp Beacon', () => {
  for (const value of [null, '', 'not json', '[]', '{}', '7']) {
    assertEquals(readSavedAlarmSound(value, 'guest', 'guest'), createAlarmSound('guest'));
  }
  assertEquals(read(saved({ choice: 'foghorn' as never })).choice, 'crisp-beacon');
  assertEquals(read(saved({ own: { ...OWN, fileName: '../../secret.wav' } })), createAlarmSound('guest'));
  assertEquals(read(saved({ own: null })), createAlarmSound('guest'));
  // The own sound is kept while another one is chosen.
  assertEquals(read(saved({ choice: 'marimba-walk' })), saved({ choice: 'marimba-walk' }));
});

Deno.test('a sound follows its owner into the account, and nobody else hears it', () => {
  assertEquals(read(saved(), 'ana'), saved({ scope: 'ana' }));
  assertEquals(read(saved({ scope: 'ana' }), 'ana'), saved({ scope: 'ana' }));
  assertEquals(read(saved({ scope: 'ana' }), 'ben'), createAlarmSound('ben'));
  // After signing out.
  assertEquals(read(saved({ scope: 'ana' }), 'guest'), createAlarmSound('guest'));
});

const alarm = {
  hour: 7,
  minute: 0,
  label: 'Wake up',
  repeatSchedule: 'daily' as const,
  timezone: 'UTC',
  scheduleRevision: 3,
  gracePeriodSeconds: 1800,
};
const now = new Date('2026-12-26T12:00:00Z');
const plan = (soundFileName?: string) => {
  const { firstRings, repeats } = planRings(alarm, new Date('2026-12-27T07:00:00Z'), now, [], soundFileName);
  return [...firstRings, ...repeats];
};
const hold = (soundFileName?: string): HeldRing[] =>
  plan(soundFileName).map((ring, index) => ({
    id: `${index}`,
    isRinging: false,
    ownerId: 'wake',
    slot: ring.slot,
    signature: ring.signature,
  }));

Deno.test('changing the sound replaces every alarm that is set, also for a new sound of your own', () => {
  const before = 'own-sound-0a.wav';
  const after = 'own-sound-0b.wav';

  for (const [held, wanted] of [[undefined, before], [before, after], [after, undefined]] as const) {
    const { kept, obsolete } = matchRings('wake', plan(wanted), hold(held));
    assertEquals([kept.size, obsolete.length], [0, plan().length]);
  }
  assertEquals(matchRings('wake', plan(after), hold(after)).obsolete, []);
});

Deno.test('alarms set by the version before this one stay as they are', () => {
  assertEquals(plan()[0].signature, 'v2|crisp_beacon.wav|r3|1800|Wake up|7:0|0,1,2,3,4,5,6');
  assertEquals(matchRings('wake', plan(CHECKPOINT_ALARM_SOUND), hold()).obsolete, []);
});

Deno.test('names fit one row and are never empty', () => {
  assertEquals(cleanSoundName('  My \n dog  '), 'My dog');
  assertEquals(cleanSoundName('   '), 'My sound');
  assertEquals([...cleanSoundName('é'.repeat(90))].length, 40);
  assertEquals(getNameFromFile('Morning_song.v2.mp3'), 'Morning song.v2');
  assertEquals(getNameFromFile('.mp3'), 'My sound');
  assertEquals(getNameFromFile(undefined), 'My sound');
  assertEquals(getSoundLabel(saved()), 'Dog');
  assertEquals(getSoundLabel(createAlarmSound('guest')), 'Crisp Beacon');
});

Deno.test('the chosen part always fits in the file', () => {
  assertEquals(clampStart(200, 90), 90 - LONGEST_SOUND_SECONDS);
  assertEquals(clampStart(-3, 90), 0);
  assertEquals(clampStart(5, 12), 0);
});

Deno.test('times read well, on screen and aloud', () => {
  assertEquals([7, 62, 3725, 59.6].map(formatSoundTime), ['0:07', '1:02', '1:02:05', '1:00']);
  assertEquals([0, 1, 60, 62].map(describeSoundTime), ['0 seconds', '1 second', '1 minute', '1 minute 2 seconds']);
});

/** Samples from -1 to 1 of a 16-bit mono file made by scripts/generate-sounds.js. */
async function readTone(fileName: string) {
  const folder = fileName === CHECKPOINT_ALARM_SOUND ? 'assets/sounds' : 'modules/checkpoint-alarm/ios/sounds';
  const bytes = await Deno.readFile(`${folder}/${fileName}`);
  const view = new DataView(bytes.buffer);
  const samples = Array.from({ length: (bytes.length - 44) / 2 }, (_, index) => view.getInt16(44 + index * 2, true) / 32768);
  return { samples, sampleRate: view.getUint32(24, true), format: [20, 22, 34].map((offset) => view.getUint16(offset, true)) };
}

const getLoudness = (samples: readonly number[]) =>
  Math.sqrt(samples.reduce((total, sample) => total + sample ** 2, 0) / samples.length);

Deno.test('every tone is in the app, in the format iOS plays, and under 30 seconds', async () => {
  for (const { fileName } of ALARM_TONES) {
    const { samples, sampleRate, format } = await readTone(fileName);
    assertEquals(format, [1, 1, 16]);
    assertEquals(samples.length / sampleRate <= LONGEST_SOUND_SECONDS, true);
    assertEquals(Math.max(...samples.slice(0, sampleRate / 2).map(Math.abs)) > 0.1, true);
  }
});

Deno.test('the long tones start over without a click or a gap, and are as loud as Crisp Beacon', async () => {
  const crispBeacon = getLoudness((await readTone(CHECKPOINT_ALARM_SOUND)).samples);

  for (const { fileName } of ALARM_TONES.slice(1)) {
    const { samples, sampleRate } = await readTone(fileName);
    const steps = samples.slice(1).map((sample, index) => Math.abs(sample - samples[index]));
    const loudness = getLoudness(samples);
    const part = sampleRate / 5;
    const quietest = Math.min(
      ...Array.from({ length: Math.floor(samples.length / part) }, (_, index) =>
        getLoudness(samples.slice(index * part, (index + 1) * part))
      )
    );

    assertEquals(Math.abs(samples[0] - samples[samples.length - 1]) <= steps.reduce((most, step) => Math.max(most, step), 0), true);
    assertEquals(quietest > loudness / 4, true);
    assertEquals(loudness >= crispBeacon, true);
  }
});
