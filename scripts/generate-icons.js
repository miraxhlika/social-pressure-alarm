/*
 * Draws the app icon, Android layers, favicon and splash screen. Run `npm run icons:generate` after
 * changing a shape or a theme color.
 *
 * The mark is the app's dial: noon at the top, one hand, and the hand resting on a checkpoint that has
 * just been cleared. Light and dark use the same two dials as constants/theme.ts.
 *
 * The icon has to read at a few millimetres, so it is cut heavy. The splash screen has room, so it is
 * the dial itself, printed to the measurements in components/ui/day-dial.tsx.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const { CHARS, FIGURE_HEIGHT, UNITS_PER_EM, WEIGHTS, drawGlyphs } = require('./generate-numerals');

const OUT_DIR = path.join(__dirname, '..', 'assets', 'images');

const SILVER = {
  face: '#F2F3F5', tick: '#15171A', hand: '#0A5BC4', lume: '#8BE3B6', edge: '#0B5A39',
  hour: '#4C5057', track: '#B7BBC2', trackStrong: '#737880',
};
const TROPICAL = {
  face: '#0F1012', tick: '#F2F3F5', hand: '#5AA8FF', lume: '#52DDA0', edge: '#52DDA0',
  hour: '#B0B4BB', track: '#43474D', trackStrong: '#868B94',
};
const ONE_COLOR = { tick: '#FFFFFF', hand: '#FFFFFF', lume: '#FFFFFF', edge: '#FFFFFF' };

// 08:00 on a 24-hour dial with noon at the top.
const HAND_MINUTES = 8 * 60;
const getAngle = (minutes) => ((minutes - 720) / 1440) * Math.PI * 2;
const HAND_ANGLE = getAngle(HAND_MINUTES);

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
    const angle = getAngle(hour * 60);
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

/** Signed distance to printed figures, centred on a point. `fontSize` is in the same units as the point. */
function figures(text, centreX, centreY, fontSize) {
  const weight = WEIGHTS.find((entry) => entry.style === 'Medium');
  const glyphs = drawGlyphs(weight);
  const unit = fontSize / UNITS_PER_EM;
  const placed = [];
  let pen = 0;
  for (const character of text) {
    const glyph = glyphs[Object.keys(CHARS).find((name) => CHARS[name] === character)];
    placed.push({ contours: glyph.c, left: pen + weight.bearing });
    pen += glyph.w + weight.bearing * 2;
  }
  const edges = placed.flatMap(({ contours, left }) =>
    contours.flatMap((contour) =>
      contour.map((from, index) =>
        [from, contour[(index + 1) % contour.length]].map(([x, y]) => [
          centreX + (x + left - pen / 2) * unit,
          centreY - (y - FIGURE_HEIGHT / 2) * unit,
        ])
      )
    )
  );
  // Cut short, so an edge that runs into another stroke can be dropped from there on.
  const pieces = edges.flatMap(([[ax, ay], [bx, by]]) => {
    const count = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.1);
    const at = (step) => [ax + ((bx - ax) * step) / count, ay + ((by - ay) * step) / count];
    return Array.from({ length: count }, (_, step) => [at(step), at(step + 1)]);
  });
  const reach = (pen / 2) * unit + 1;

  const isInside = (x, y) => {
    let winding = 0;
    for (const [[ax, ay], [bx, by]] of edges) {
      if (ay <= y === by <= y) continue;
      if (ax + ((y - ay) / (by - ay)) * (bx - ax) > x) winding += by > ay ? 1 : -1;
    }
    return winding !== 0;
  };

  // Strokes overlap inside a figure, so an edge only counts where it is on the outside.
  const outline = pieces.filter(([[ax, ay], [bx, by]]) => {
    const length = Math.hypot(bx - ax, by - ay);
    const [midX, midY] = [(ax + bx) / 2, (ay + by) / 2];
    const [stepX, stepY] = [((by - ay) / length) * 0.01, ((ax - bx) / length) * 0.01];
    return isInside(midX + stepX, midY + stepY) !== isInside(midX - stepX, midY - stepY);
  });

  return (x, y) => {
    if (Math.abs(x - centreX) > reach || Math.abs(y - centreY) > reach) return reach;
    let nearest = Infinity;
    for (const [[ax, ay], [bx, by]] of outline) {
      const [dx, dy] = [bx - ax, by - ay];
      const along = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
      nearest = Math.min(nearest, Math.hypot(x - ax - dx * along, y - ay - dy * along));
    }
    return isInside(x, y) ? -nearest : nearest;
  };
}

/**
 * The app's own dial in points, with the hand at a cleared checkpoint. `radius` is the outer end of the
 * track. A small dial prints only the hours, as it does in the app.
 */
function getDialShapes(colors, { radius, isSmall }) {
  const shapes = [];
  for (let minutes = 0; minutes < 1440; minutes += isSmall ? 60 : 15) {
    if (minutes === HAND_MINUTES) continue;
    const isQuarterDay = minutes % 360 === 0;
    const isHour = minutes % 60 === 0;
    const isDot = !isHour && (minutes < 360 || minutes > 1200);
    const length = isDot ? 2 : isQuarterDay ? 15 : isHour ? 10 : 5.5;
    const width = isDot ? 2 : 1.25;
    const outer = radius - (isDot ? 1.5 : 0);
    const color = isQuarterDay ? colors.tick : isHour ? colors.trackStrong : colors.track;
    shapes.push([color, (x, y) => radialBox(x, y, getAngle(minutes), outer - length / 2, width, length, width / 2)]);
  }

  if (!isSmall) {
    for (const hour of [0, 6, 12, 18]) {
      const angle = getAngle(hour * 60);
      const reach = radius - 31;
      shapes.push([
        colors.hour,
        figures(String(hour).padStart(2, '0'), Math.sin(angle) * reach, -Math.cos(angle) * reach, 14),
      ]);
    }
  }

  const ring = isSmall ? 10 : 12;
  const handLength = isSmall ? (radius + 14) * 0.4 : 52;
  const stem = handLength - ring + 1;
  shapes.push([colors.hand, (x, y) => radialBox(x, y, HAND_ANGLE, radius + 4 - stem / 2, 2.5, stem, 1.25)]);
  const ringAt = radius + 4 - handLength + ring / 2;
  const [ringX, ringY] = [Math.sin(HAND_ANGLE) * ringAt, -Math.cos(HAND_ANGLE) * ringAt];
  shapes.push([colors.hand, (x, y) => Math.abs(Math.hypot(x - ringX, y - ringY) - (ring - 2.5) / 2) - 1.25]);

  // The size a checkpoint has on the screen that is about it.
  const raised = 1.7;
  const [width, height, corner, border] = [8 * raised, 13 * raised, 2 * raised, 2];
  const at = radius + 5 + height / 2;
  shapes.push([colors.edge, (x, y) => radialBox(x, y, HAND_ANGLE, at, width, height, corner)]);
  shapes.push([
    colors.lume,
    (x, y) => radialBox(x, y, HAND_ANGLE, at, width - border * 2, height - border * 2, corner - border),
  ]);
  return shapes;
}

/** Draws the mark, or the whole dial when `dial` is given. `dial.points` is the width of that image in points. */
function draw({ size, colors, radius, face, dial }) {
  const pixels = Buffer.alloc(size * size * 4);
  const shapes = (dial ? getDialShapes(colors, dial) : getShapes(colors)).map(([hex, distance]) => [rgb(hex), distance]);
  const scale = dial ? size / dial.points : size * radius;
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

// `points` has to match `imageWidth` in app.json, or the lines lose the weight they have in the app.
const SPLASH = { points: 300, radius: 122, isSmall: false };
// Android 12 and later show only a circle 192 points across.
const SPLASH_ANDROID = { points: 192, radius: 68, isSmall: true };
writePng('splash-icon.png', { size: SPLASH.points * 4, colors: SILVER, dial: SPLASH });
writePng('splash-icon-dark.png', { size: SPLASH.points * 4, colors: TROPICAL, dial: SPLASH });
writePng('splash-icon-android.png', { size: SPLASH_ANDROID.points * 4, colors: SILVER, dial: SPLASH_ANDROID });
writePng('splash-icon-android-dark.png', { size: SPLASH_ANDROID.points * 4, colors: TROPICAL, dial: SPLASH_ANDROID });
