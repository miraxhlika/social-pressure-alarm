/*
 * Draws the spinner's comet. Run `npm run spinner:generate` after changing its shape.
 *
 * It is white on clear, and components/ui/spinner.tsx tints it. React Native can't sweep a gradient round
 * a ring, and drawing it once leaves a single picture to turn, which is as smooth as the screen allows.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT_DIR = path.join(__dirname, '..', 'assets', 'images');

/** Points across. The largest spinner in the app is 22, so it is only ever scaled down. */
const POINTS = 24;
const SAMPLES = 8;

// Lengths are fractions of the full width. The head sits at twelve and leads clockwise.
const HEAD_WIDTH = 0.14;
const TAIL_WIDTH = 0.055;
const TAIL_SWEEP = 318;
const RADIUS = 0.5 - HEAD_WIDTH / 2 - 0.01;

/** How solid the comet is at a point measured from the centre, from 0 to 1. */
function getAlpha(x, y) {
  if (Math.hypot(x, y + RADIUS) <= HEAD_WIDTH / 2) return 1;
  const behind = (360 - (Math.atan2(x, -y) * 180) / Math.PI) % 360;
  if (behind > TAIL_SWEEP) return 0;
  const left = 1 - behind / TAIL_SWEEP;
  const width = TAIL_WIDTH + (HEAD_WIDTH - TAIL_WIDTH) * left;
  if (Math.abs(Math.hypot(x, y) - RADIUS) > width / 2) return 0;
  // Level at both ends, so neither the head nor the last of the tail shows an edge.
  return left * left * (3 - 2 * left);
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([size, body, sum]);
}

function writeSpinner(scale) {
  const size = POINTS * scale;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      let total = 0;
      for (let sample = 0; sample < SAMPLES * SAMPLES; sample += 1) {
        const x = (column + ((sample % SAMPLES) + 0.5) / SAMPLES) / size - 0.5;
        const y = (row + (Math.floor(sample / SAMPLES) + 0.5) / SAMPLES) / size - 0.5;
        total += getAlpha(x, y);
      }
      raw.set([255, 255, 255, Math.round((total / (SAMPLES * SAMPLES)) * 255)], row * (size * 4 + 1) + 1 + column * 4);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const name = `spinner${scale === 1 ? '' : `@${scale}x`}.png`;
  fs.writeFileSync(
    path.join(OUT_DIR, name),
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
      chunk('IEND', Buffer.alloc(0)),
    ])
  );
  console.log(`wrote ${name}`);
}

[1, 2, 3, 4].forEach(writeSpinner);
