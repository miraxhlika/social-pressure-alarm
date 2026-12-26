#!/usr/bin/env node
/**
 * Synthesizes the bundled tones. Run with `node scripts/generate-sounds.js` after tweaking a voice.
 *
 * Reminder tones go to assets/sounds/: 16-bit PCM, mono, 44.1 kHz WAV, and under 8s so they never
 * feel like a siren. Crisp Beacon is also the standard alarm.
 *
 * Alarm tones go to modules/checkpoint-alarm/ios/sounds/, which only the iPhone app contains. They
 * use half that sample rate, last just under the 30s iOS allows, and join end to start without a
 * click or a gap.
 */
const fs = require('fs');
const path = require('path');

const SAMPLE_RATE = 44100;
const OUTPUT_DIR = path.join(__dirname, '..', 'assets', 'sounds');
const ALARM_OUTPUT_DIR = path.join(__dirname, '..', 'modules', 'checkpoint-alarm', 'ios', 'sounds');
const PEAK = 0.84; // about -1.5 dBFS, leaves headroom on phone speakers.

function createBuffer(seconds) {
  return new Float64Array(Math.ceil(seconds * SAMPLE_RATE));
}

/**
 * Adds one struck note with a set of partials. Each partial has its own
 * frequency ratio, gain, and decay time so higher partials fade first, which
 * is what makes mallets and bells sound warm instead of buzzy.
 */
function addStrike(buffer, { start, frequency, gain, partials, attack = 0.004, length }) {
  const startIndex = Math.floor(start * SAMPLE_RATE);
  const endIndex = Math.min(buffer.length, startIndex + Math.ceil(length * SAMPLE_RATE));

  for (let index = startIndex; index < endIndex; index += 1) {
    const t = (index - startIndex) / SAMPLE_RATE;
    const attackEnvelope = t < attack ? t / attack : 1;
    let sample = 0;

    for (const partial of partials) {
      const decay = Math.exp(-t / partial.decay);
      sample += Math.sin(2 * Math.PI * frequency * partial.ratio * t + (partial.phase ?? 0)) * partial.gain * decay;
    }

    buffer[index] += sample * gain * attackEnvelope;
  }
}

/** Adds a soft sustained tone with a raised-cosine swell and gentle tremolo. */
function addSwell(buffer, { start, frequency, gain, length, harmonics, tremoloRate = 0, tremoloDepth = 0 }) {
  const startIndex = Math.floor(start * SAMPLE_RATE);
  const total = Math.ceil(length * SAMPLE_RATE);
  const endIndex = Math.min(buffer.length, startIndex + total);

  for (let index = startIndex; index < endIndex; index += 1) {
    const t = (index - startIndex) / SAMPLE_RATE;
    const progress = (index - startIndex) / total;
    const envelope = Math.sin(Math.PI * progress) ** 2;
    const tremolo = 1 - tremoloDepth * (0.5 - 0.5 * Math.cos(2 * Math.PI * tremoloRate * t));
    let sample = 0;

    for (const harmonic of harmonics) {
      sample += Math.sin(2 * Math.PI * frequency * harmonic.ratio * t) * harmonic.gain;
    }

    buffer[index] += sample * gain * envelope * tremolo;
  }
}

/** One-pole low-pass to round off any remaining edge in the top end. */
function lowPass(buffer, cutoffHz) {
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const alpha = 1 / SAMPLE_RATE / (rc + 1 / SAMPLE_RATE);
  let previous = 0;

  for (let index = 0; index < buffer.length; index += 1) {
    previous += alpha * (buffer[index] - previous);
    buffer[index] = previous;
  }
}

/** Short feedback delay that reads as a small warm room. */
function addRoom(buffer, { delay = 0.083, feedback = 0.28, mix = 0.22 }) {
  const delaySamples = Math.floor(delay * SAMPLE_RATE);
  const wet = new Float64Array(buffer.length);

  for (let index = 0; index < buffer.length; index += 1) {
    const echoed = index >= delaySamples ? wet[index - delaySamples] : 0;
    wet[index] = buffer[index] + echoed * feedback;
  }

  for (let index = 0; index < buffer.length; index += 1) {
    // Dry signal plus only the echoed tail of the delay line.
    buffer[index] += (wet[index] - buffer[index]) * mix;
  }
}

function fadeEdges(buffer, fadeInSeconds = 0.002, fadeOutSeconds = 0.35) {
  const fadeIn = Math.floor(fadeInSeconds * SAMPLE_RATE);
  const fadeOut = Math.floor(fadeOutSeconds * SAMPLE_RATE);

  for (let index = 0; index < fadeIn; index += 1) {
    buffer[index] *= index / fadeIn;
  }

  for (let index = 0; index < fadeOut; index += 1) {
    buffer[buffer.length - 1 - index] *= index / fadeOut;
  }
}

function normalize(buffer) {
  let max = 0;
  for (const sample of buffer) {
    max = Math.max(max, Math.abs(sample));
  }

  const scale = max > 0 ? PEAK / max : 1;
  for (let index = 0; index < buffer.length; index += 1) {
    // Gentle tanh saturation keeps peaks round rather than clipped.
    buffer[index] = Math.tanh(buffer[index] * scale * 1.05) / Math.tanh(1.05);
  }
}

function writeWav(fileName, buffer, { directory = OUTPUT_DIR, sampleRate = SAMPLE_RATE } = {}) {
  const dataSize = buffer.length * 2;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  const data = Buffer.alloc(dataSize);
  for (let index = 0; index < buffer.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, buffer[index]));
    data.writeInt16LE(Math.round(clamped * 32767), index * 2);
  }

  fs.writeFileSync(path.join(directory, fileName), Buffer.concat([header, data]));
  console.log(`wrote ${fileName} (${(buffer.length / sampleRate).toFixed(2)}s)`);
}

// Wooden-bar partial series (marimba bars are tuned so the 4th and 10th
// partials sit near 4x and 10x, and both die away quickly).
const MARIMBA_PARTIALS = [
  { ratio: 1, gain: 1, decay: 0.55 },
  { ratio: 2, gain: 0.12, decay: 0.3 },
  { ratio: 3.93, gain: 0.22, decay: 0.12 },
  { ratio: 9.2, gain: 0.04, decay: 0.035 },
];

// Small bell: inharmonic partials with a long hum underneath.
const BELL_PARTIALS = [
  { ratio: 0.5, gain: 0.18, decay: 1.1 },
  { ratio: 1, gain: 1, decay: 0.7 },
  { ratio: 2, gain: 0.32, decay: 0.42 },
  { ratio: 2.76, gain: 0.18, decay: 0.24 },
  { ratio: 5.4, gain: 0.05, decay: 0.09 },
];

function terracottaChime() {
  const buffer = createBuffer(3.4);
  const notes = [
    { start: 0, frequency: 523.25 }, // C5
    { start: 0.17, frequency: 659.25 }, // E5
    { start: 0.34, frequency: 783.99 }, // G5
  ];

  for (const note of notes) {
    addStrike(buffer, { ...note, gain: 0.8, partials: MARIMBA_PARTIALS, length: 1.8 });
  }

  // Resolving chord, struck softly together, with a quiet bell on top.
  for (const frequency of [523.25, 659.25, 783.99]) {
    addStrike(buffer, { start: 0.78, frequency, gain: 0.5, partials: MARIMBA_PARTIALS, length: 2.4 });
  }
  addStrike(buffer, { start: 0.78, frequency: 1046.5, gain: 0.22, partials: BELL_PARTIALS, length: 2.6 });

  addRoom(buffer, { delay: 0.071, feedback: 0.3, mix: 0.2 });
  lowPass(buffer, 6500);
  fadeEdges(buffer, 0.002, 0.5);
  normalize(buffer);
  return buffer;
}

function sunrisePulse() {
  const buffer = createBuffer(5.2);
  const warmHarmonics = [
    { ratio: 1, gain: 1 },
    { ratio: 2, gain: 0.28 },
    { ratio: 3, gain: 0.08 },
  ];
  // A gentle climb through an Fmaj9 colour: F4 A4 C5 E5 G5 A5.
  const steps = [349.23, 440, 523.25, 659.25, 783.99, 880];

  steps.forEach((frequency, index) => {
    const start = index * 0.55;
    const gain = 0.32 + index * 0.1;
    addSwell(buffer, { start, frequency, gain, length: 0.9, harmonics: warmHarmonics });
    addStrike(buffer, {
      start,
      frequency,
      gain: gain * 0.35,
      partials: MARIMBA_PARTIALS,
      attack: 0.012,
      length: 1.2,
    });
  });

  // Low warm pad that brightens as the pulses rise.
  addSwell(buffer, {
    start: 0,
    frequency: 174.61,
    gain: 0.22,
    length: 5.1,
    harmonics: [
      { ratio: 1, gain: 1 },
      { ratio: 1.5, gain: 0.35 },
      { ratio: 2, gain: 0.25 },
    ],
    tremoloRate: 1.82,
    tremoloDepth: 0.35,
  });

  addRoom(buffer, { delay: 0.097, feedback: 0.34, mix: 0.25 });
  lowPass(buffer, 5200);
  fadeEdges(buffer, 0.01, 0.6);
  normalize(buffer);
  return buffer;
}

function crispBeacon() {
  const buffer = createBuffer(2.6);
  const crispBell = BELL_PARTIALS.map((partial) => ({ ...partial, decay: partial.decay * 0.6 }));
  const pairs = [0, 0.78, 1.56];

  pairs.forEach((pairStart, pairIndex) => {
    const gain = 0.75 + pairIndex * 0.1;
    addStrike(buffer, { start: pairStart, frequency: 987.77, gain, partials: crispBell, attack: 0.002, length: 0.9 }); // B5
    addStrike(buffer, {
      start: pairStart + 0.15,
      frequency: 1318.51, // E6
      gain,
      partials: crispBell,
      attack: 0.002,
      length: 1,
    });
  });

  addRoom(buffer, { delay: 0.053, feedback: 0.2, mix: 0.14 });
  lowPass(buffer, 8200);
  fadeEdges(buffer, 0.001, 0.4);
  normalize(buffer);
  return buffer;
}

/**
 * Renders a loop. What still sounds at the end is laid over the start, and the effects run through
 * the loop twice, so the last sample leads into the first as if it had never stopped.
 */
function renderLoop(seconds, addNotes, { room, cutoffHz }) {
  const length = Math.round(seconds * SAMPLE_RATE);
  const buffer = createBuffer(seconds + 4);
  addNotes(buffer);

  const twice = new Float64Array(length * 2);
  for (let index = 0; index < buffer.length; index += 1) {
    twice[index % length] += buffer[index];
  }
  twice.copyWithin(length, 0, length);

  addRoom(twice, room);
  lowPass(twice, cutoffHz);
  const loop = twice.slice(length);
  normalize(loop);
  // Nothing here reaches the top of the smaller range, so every second pair of samples is enough.
  return Float64Array.from({ length: length / 2 }, (_, index) => (loop[index * 2] + loop[index * 2 + 1]) / 2);
}

/** Marimba at a walking pace: steady and bright, with a phrase that keeps moving. */
function marimbaWalk() {
  const beat = 0.6;
  // Two bars each, in eighths. 0 is a rest.
  const [C5, D5, E5, G5, A5, C6] = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
  const phrases = [
    [C5, 0, G5, E5, C5, 0, G5, 0, A5, 0, G5, E5, D5, E5, G5, 0],
    [C5, 0, G5, E5, C5, 0, A5, G5, C6, 0, A5, G5, E5, D5, G5, 0],
    [E5, 0, A5, G5, E5, 0, C6, A5, G5, E5, G5, A5, C6, 0, G5, 0],
  ];
  const order = [0, 1, 0, 2, 1, 2];

  return renderLoop(
    order.length * 8 * beat,
    (buffer) => {
      order.forEach((phrase, part) => {
        phrases[phrase].forEach((frequency, step) => {
          if (!frequency) {
            return;
          }
          const start = (part * 16 + step) * (beat / 2);
          const gain = step % 4 === 0 ? 0.9 : 0.68;
          addStrike(buffer, { start, frequency, gain, partials: MARIMBA_PARTIALS, length: 2 });
          // An octave up, which small speakers carry best.
          addStrike(buffer, { start, frequency: frequency * 2, gain: gain * 0.4, partials: MARIMBA_PARTIALS, length: 1.2 });
        });
      });
    },
    { room: { delay: 0.071, feedback: 0.3, mix: 0.2 }, cutoffHz: 6500 }
  );
}

/** Warm swells that climb and never quite stop: the softest of the alarms. */
function sunriseSwell() {
  const step = 0.5;
  const harmonics = [
    { ratio: 1, gain: 1 },
    { ratio: 2, gain: 0.4 },
    { ratio: 3, gain: 0.16 },
    { ratio: 4, gain: 0.06 },
  ];
  // F and G colours take turns, so the climb goes somewhere.
  const climbs = [
    [440, 523.25, 659.25, 783.99, 880, 783.99, 659.25],
    [493.88, 587.33, 739.99, 880, 987.77, 880, 739.99],
  ];
  const parts = 8;

  return renderLoop(
    parts * 7 * step,
    (buffer) => {
      for (let part = 0; part < parts; part += 1) {
        const climb = climbs[part % climbs.length];
        climb.forEach((frequency, index) => {
          const start = (part * 7 + index) * step;
          const gain = 0.62 + 0.38 * Math.sin((Math.PI * (index + 0.5)) / climb.length);
          addSwell(buffer, { start, frequency, gain, length: 1.05, harmonics });
          addStrike(buffer, { start: start + 0.12, frequency, gain: gain * 0.35, partials: MARIMBA_PARTIALS, attack: 0.012, length: 1.4 });
        });
        addSwell(buffer, { start: part * 7 * step, frequency: climb[0] / 2, gain: 0.3, length: 7 * step + 1.4, harmonics });
      }
    },
    { room: { delay: 0.097, feedback: 0.34, mix: 0.25 }, cutoffHz: 5200 }
  );
}

/** Two bells answering each other across the water: slow, resonant and hard to sleep through. */
function harborBell() {
  const stroke = 0.8;
  const strokes = 36;
  const bell = BELL_PARTIALS.map((partial) => ({ ...partial, decay: partial.decay * 1.35 }));
  // The near bell, then the far one a fourth below. Every third bar both ring.
  const near = 880;
  const far = 659.25;

  return renderLoop(
    strokes * stroke,
    (buffer) => {
      for (let index = 0; index < strokes; index += 1) {
        const start = index * stroke;
        const isNear = index % 2 === 0;
        addStrike(buffer, { start, frequency: isNear ? near : far, gain: isNear ? 0.95 : 0.8, partials: bell, attack: 0.003, length: 3.6 });
        if (index % 6 === 4) {
          addStrike(buffer, { start: start + stroke / 2, frequency: near * 1.5, gain: 0.5, partials: bell, attack: 0.003, length: 2.6 });
        }
      }
    },
    { room: { delay: 0.113, feedback: 0.36, mix: 0.24 }, cutoffHz: 7000 }
  );
}

fs.mkdirSync(OUTPUT_DIR, { recursive: true });
writeWav('terracotta_chime.wav', terracottaChime());
writeWav('sunrise_pulse.wav', sunrisePulse());
writeWav('crisp_beacon.wav', crispBeacon());

const ALARM_FORMAT = { directory: ALARM_OUTPUT_DIR, sampleRate: SAMPLE_RATE / 2 };
fs.mkdirSync(ALARM_OUTPUT_DIR, { recursive: true });
writeWav('marimba_walk.wav', marimbaWalk(), ALARM_FORMAT);
writeWav('sunrise_swell.wav', sunriseSwell(), ALARM_FORMAT);
writeWav('harbor_bell.wav', harborBell(), ALARM_FORMAT);
