#!/usr/bin/env node
/**
 * Synthesizes the bundled Checkpoint notification tones into assets/sounds/.
 *
 * Output: 16-bit PCM, mono, 44.1 kHz WAV. Every tone stays well under the
 * 30s iOS UNNotificationSound limit (and under 8s so it never feels like a
 * siren). Run with `node scripts/generate-sounds.js` after tweaking a voice.
 */
const fs = require('fs');
const path = require('path');

const SAMPLE_RATE = 44100;
const OUTPUT_DIR = path.join(__dirname, '..', 'assets', 'sounds');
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

function writeWav(fileName, buffer) {
  const dataSize = buffer.length * 2;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  const data = Buffer.alloc(dataSize);
  for (let index = 0; index < buffer.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, buffer[index]));
    data.writeInt16LE(Math.round(clamped * 32767), index * 2);
  }

  fs.writeFileSync(path.join(OUTPUT_DIR, fileName), Buffer.concat([header, data]));
  console.log(`wrote ${fileName} (${(buffer.length / SAMPLE_RATE).toFixed(2)}s)`);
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

fs.mkdirSync(OUTPUT_DIR, { recursive: true });
writeWav('terracotta_chime.wav', terracottaChime());
writeWav('sunrise_pulse.wav', sunrisePulse());
writeWav('crisp_beacon.wav', crispBeacon());
