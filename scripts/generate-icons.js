/*
 * Draws the app icon, Android layers, favicon and splash mark. Run `npm run icons:generate` after
 * changing a shape or a theme color.
 *
 * The mark is the app's dial: noon at the top, one hand, and the hand resting on a checkpoint that has
 * just been cleared. Light and dark use the same two dials as constants/theme.ts.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT_DIR = path.join(__dirname, '..', 'assets', 'images');

const SILVER = { face: '#E8E8E4', tick: '#241914', hand: '#2A3F9D', lume: '#D9E3A0', edge: '#241914' };
const TROPICAL = { face: '#1D130E', tick: '#F0E7DA', hand: '#D6DF98', lume: '#D6DF98', edge: '#D6DF98' };
const ONE_COLOR = { tick: '#FFFFFF', hand: '#FFFFFF', lume: '#FFFFFF', edge: '#FFFFFF' };

// 08:00 on a 24-hour dial with noon at the top.
const HAND_ANGLE = ((8 * 60 - 720) / 1440) * Math.PI * 2;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Signed distance to a rounded box centred at distance `at` from the middle, turned to `angle`. */
function radialBox(x, y, angle, at, width, length, corner) {
  const dirX = Math.sin(angle);
  const dirY = -Math.cos(angle);
  const along = Math.abs(x * dirX + y * dirY - at) - length / 2 + corner;
  const across = Math.abs(-x * dirY + y * dirX) - width / 2 + corner;
  return Math.hypot(Math.max(along, 0), Math.max(across, 0)) + Math.min(Math.max(along, across), 0) - corner;
}

/** Shapes in paint order. Units are fractions of the mark's radius. */
function getShapes(colors) {
  const shapes = [];
  for (let hour = 0; hour < 24; hour += 2) {
    const angle = ((hour * 60 - 720) / 1440) * Math.PI * 2;
    if (Math.abs(angle - HAND_ANGLE) < 0.01) continue;
    const isCardinal = hour % 6 === 0;
    const length = isCardinal ? 0.25 : 0.17;
    shapes.push([colors.tick, (x, y) => radialBox(x, y, angle, 0.93 - length / 2, 0.058, length, 0.012)]);
  }
  shapes.push([colors.hand, (x, y) => radialBox(x, y, HAND_ANGLE, 0.36, 0.066, 0.46, 0.02)]);
  shapes.push([colors.hand, (x, y) => Math.abs(Math.hypot(x, y) - 0.12) - 0.036]);
  shapes.push([colors.edge, (x, y) => radialBox(x, y, HAND_ANGLE, 0.82, 0.23, 0.36, 0.055)]);
  shapes.push([colors.lume, (x, y) => radialBox(x, y, HAND_ANGLE, 0.82, 0.23 - 0.088, 0.36 - 0.088, 0.02)]);
  return shapes;
}

function draw({ size, colors, radius, face }) {
  const pixels = Buffer.alloc(size * size * 4);
  const shapes = getShapes(colors).map(([hex, distance]) => [rgb(hex), distance]);
  const scale = size * radius;
  const base = face ? [...rgb(face), 1] : [0, 0, 0, 0];

  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const x = (column + 0.5 - size / 2) / scale;
      const y = (row + 0.5 - size / 2) / scale;
      let [r, g, b, a] = base;
      for (const [color, distance] of shapes) {
        const cover = Math.min(1, Math.max(0, 0.5 - distance(x, y) * scale));
        if (cover === 0) continue;
        const nextA = cover + a * (1 - cover);
        [r, g, b] = [r, g, b].map((c, i) => (color[i] * cover + c * a * (1 - cover)) / nextA);
        a = nextA;
      }
      pixels.set([r, g, b, a * 255].map(Math.round), (row * size + column) * 4);
    }
  }
  return pixels;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of body) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
  return out;
}

function writePng(name, options) {
  const { size, face } = options;
  const pixels = draw(options);
  // The App Store rejects an icon with an alpha channel, so a filled image is written without one.
  const channels = face ? 3 : 4;
  const raw = Buffer.alloc(size * (size * channels + 1));
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      pixels.copy(raw, row * (size * channels + 1) + 1 + column * channels, (row * size + column) * 4, (row * size + column) * 4 + channels);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, channels === 3 ? 2 : 6, 0, 0, 0], 8);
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

writePng('icon.png', { size: 1024, colors: SILVER, face: SILVER.face, radius: 0.4 });
writePng('icon-dark.png', { size: 1024, colors: TROPICAL, face: TROPICAL.face, radius: 0.4 });
writePng('icon-tinted.png', { size: 1024, colors: ONE_COLOR, face: '#000000', radius: 0.4 });
// Android crops the layers to as little as the middle two thirds.
writePng('android-icon-foreground.png', { size: 1024, colors: TROPICAL, radius: 0.29 });
writePng('android-icon-monochrome.png', { size: 1024, colors: ONE_COLOR, radius: 0.29 });
writePng('favicon.png', { size: 96, colors: SILVER, face: SILVER.face, radius: 0.44 });
writePng('splash-icon.png', { size: 1024, colors: SILVER, radius: 0.46 });
writePng('splash-icon-dark.png', { size: 1024, colors: TROPICAL, radius: 0.46 });
