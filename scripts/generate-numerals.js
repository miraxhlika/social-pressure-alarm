/*
 * Draws Checkpoint Numerals, the typeface used for every clock reading in the app, and writes it as
 * TrueType files. Run `npm run numerals:generate` after changing a shape.
 *
 * The figures are tall, narrow and drawn with one even stroke, like the printed numerals on a watch
 * dial. All ten share one width, so a running countdown never shifts sideways. Only the characters a
 * time or a rate can contain are drawn: digits, colon, A, P, M, percent and a little punctuation.
 */
const fs = require('node:fs');
const path = require('node:path');

const UNITS_PER_EM = 1000;
const H = 720; // Figure height.
const ASCENT = 860;
const DESCENT = 180;
// The widget extension is a separate bundle, so it needs its own copy.
const OUT_DIRS = [
  path.join(__dirname, '..', 'assets', 'fonts'),
  path.join(__dirname, '..', 'targets', 'checkpoint-live-activity'),
];

const WEIGHTS = [
  { file: 'CheckpointNumerals-Light', style: 'Light', weightClass: 300, stroke: 50, width: 400, bearing: 44 },
  { file: 'CheckpointNumerals-Medium', style: 'Medium', weightClass: 500, stroke: 80, width: 412, bearing: 42 },
];

// ---------------------------------------------------------------------------------------------
// Geometry. A stroke is a centre line sampled densely and offset to both sides.

const line = (a, b) => [a, b];

function cubic(p0, p1, p2, p3, steps = 36) {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const u = 1 - t;
    return [0, 1].map(
      (axis) => u ** 3 * p0[axis] + 3 * u * u * t * p1[axis] + 3 * u * t * t * p2[axis] + t ** 3 * p3[axis]
    );
  });
}

/** A superellipse: rounder than a rectangle, squarer than an oval. Angles run anticlockwise in degrees. */
function arc(cx, cy, rx, ry, from, to, n = 2.28) {
  const steps = Math.max(12, Math.round(Math.abs(to - from) / 2.5));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    const c = Math.cos(t);
    const s = Math.sin(t);
    return [
      cx + rx * Math.sign(c) * Math.abs(c) ** (2 / n),
      cy + ry * Math.sign(s) * Math.abs(s) ** (2 / n),
    ];
  });
}

const join = (...paths) => paths.reduce((all, next) => all.concat(all.length ? next.slice(1) : next), []);

function dedupe(points) {
  return points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 0.4);
}

function offsetSides(points, half, closed) {
  const left = [];
  const right = [];
  const last = points.length - 1;
  points.forEach((point, i) => {
    const before = points[i === 0 ? (closed ? last : 0) : i - 1];
    const after = points[i === last ? (closed ? 0 : last) : i + 1];
    const dx = after[0] - before[0];
    const dy = after[1] - before[1];
    const length = Math.hypot(dx, dy) || 1;
    const nx = (-dy / length) * half;
    const ny = (dx / length) * half;
    left.push([point[0] + nx, point[1] + ny]);
    right.push([point[0] - nx, point[1] - ny]);
  });
  return { left, right };
}

function area(points) {
  return points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length];
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0) / 2;
}

// TrueType fills clockwise contours, so solid shapes are clockwise and holes run the other way.
const clockwise = (points) => (area(points) > 0 ? [...points].reverse() : points);
const anticlockwise = (points) => (area(points) < 0 ? [...points].reverse() : points);

/** Cuts a shape flat along a horizontal or vertical edge, so terminals end square with the figure. */
function cut(points, axis, limit, keepBelow) {
  const inside = (p) => (keepBelow ? p[axis] <= limit : p[axis] >= limit);
  const out = [];
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    if (inside(p)) out.push(p);
    if (inside(p) !== inside(q)) {
      const t = (limit - p[axis]) / (q[axis] - p[axis]);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  });
  return out;
}

function stroke(points, width, { top, bottom } = {}) {
  const sides = offsetSides(dedupe(points), width / 2, false);
  let outline = [...sides.left, ...sides.right.reverse()];
  if (top !== undefined) outline = cut(outline, 1, top, true);
  if (bottom !== undefined) outline = cut(outline, 1, bottom, false);
  return [clockwise(outline)];
}

function ring(cx, cy, rx, ry, width, n) {
  const centre = dedupe(arc(cx, cy, rx, ry, 0, 360, n).slice(0, -1));
  const sides = offsetSides(centre, width / 2, true);
  const [outer, inner] =
    Math.abs(area(sides.left)) > Math.abs(area(sides.right)) ? [sides.left, sides.right] : [sides.right, sides.left];
  return [clockwise(outer), anticlockwise(inner)];
}

const dot = (cx, cy, r) => [clockwise(arc(cx, cy, r, r, 0, 360, 2).slice(0, -1))];
const bar = (x0, x1, y, width) => [clockwise([[x0, y - width / 2], [x1, y - width / 2], [x1, y + width / 2], [x0, y + width / 2]])];
const stem = (x, y0, y1, width) => [clockwise([[x - width / 2, y0], [x + width / 2, y0], [x + width / 2, y1], [x - width / 2, y1]])];
const rotate180 = (contours, w) => contours.map((c) => c.map(([x, y]) => [w - x, H - y]));

// ---------------------------------------------------------------------------------------------
// The figures. W is the drawn width, s the stroke, h half the stroke.

function drawGlyphs({ stroke: s, width: W }) {
  const h = s / 2;
  const o = 7; // Round shapes overshoot a little, or they look shorter than flat ones.
  const rx = W / 2 - h;
  const thin = s * 0.94; // Horizontals look heavier than verticals at the same width.

  const six = () => {
    const bowlTop = H * 0.605;
    const ry = (bowlTop + o) / 2 - h;
    const cy = bowlTop / 2 - o / 2;
    return [
      ...ring(W / 2, cy, rx, ry, s),
      ...stroke(
        cubic([h, cy], [h, cy + H * 0.235], [W * 0.36, H * 0.745], [W * 0.735, H * 1.05]),
        s,
        { top: H }
      ),
    ];
  };

  const eightWaist = H * 0.535;
  const waist = H * 0.54; // Where the two halves of the 3 meet.
  const fiveX = W * 0.1; // Left edge of the 5.

  return {
    zero: { w: W, c: ring(W / 2, H / 2, rx, H / 2 - h + o, s, 2.42) },
    one: {
      w: W,
      c: [
        ...stem(W * 0.56, 0, H, s),
        ...stroke(line([W * 0.56 + h * 0.1, H - h * 0.4], [W * 0.17, H * 0.735]), s, { top: H }),
      ],
    },
    two: {
      w: W,
      c: [
        ...stroke(
          join(
            arc(W / 2, H - H * 0.285, rx, H * 0.285 - h + o, 172, -14),
            cubic(
              arc(W / 2, H - H * 0.285, rx, H * 0.285 - h + o, -14, -15).slice(-1)[0],
              [W * 0.86, H * 0.45],
              [W * 0.32, H * 0.27],
              [-h * 1.2, -H * 0.1]
            )
          ),
          s,
          { bottom: 0 }
        ),
        ...bar(s * 0.9, W * 0.985, thin / 2, thin),
      ],
    },
    three: {
      w: W,
      c: [
        ...stroke(arc(W * 0.485, (H + o - h + waist) / 2, rx * 0.92, (H + o - h - waist) / 2, 168, -90), s),
        ...stroke(arc(W * 0.485, (waist + h - o) / 2, rx, (waist - h + o) / 2, 90, -168), s),
        ...bar(W * 0.34, W * 0.5, waist, s),
      ],
    },
    four: {
      w: W,
      c: [
        ...stem(W * 0.735, 0, H, s),
        ...stroke(line([W * 0.735 + h * 0.2, H + h * 0.6], [h * 1.25 - (W * 0.735 - h) * 0.1, H * 0.12]), s * 0.98, { top: H, bottom: H * 0.225 - thin / 2 }),
        ...bar(s * 0.9, W, H * 0.225, thin),
      ],
    },
    five: {
      w: W,
      c: [
        ...bar(fiveX, W * 0.9, H - thin / 2, thin),
        // The bowl starts inside the stem, which ends in one flat cut.
        ...stem(fiveX + h, H * 0.4, H, s),
        ...stroke(
          join(
            cubic([fiveX + h, H * 0.4 + h], [W * 0.23, H * 0.555], [W * 0.35, H * 0.618 - h + o], [W * 0.49, H * 0.618 - h + o], 24),
            arc(W * 0.49, H * 0.309, rx * 0.995, H * 0.309 - h + o, 90, -160)
          ),
          s
        ),
      ],
    },
    six: { w: W, c: six() },
    seven: {
      w: W,
      c: [
        ...bar(W * 0.02, W * 0.985, H - thin / 2, thin),
        ...stroke(
          cubic([W * 0.985 - h * 1.05, H], [W * 0.78, H * 0.68], [W * 0.43, H * 0.4], [W * 0.36, -H * 0.03]),
          s,
          { top: H, bottom: 0 }
        ),
      ],
    },
    eight: {
      w: W,
      c: [
        ...ring(W / 2, (eightWaist + H) / 2 - h / 2 + o / 2, rx * 0.885, (H - eightWaist) / 2 - h / 2 + o / 2, s),
        ...ring(W / 2, (eightWaist - o) / 2, rx, (eightWaist + o) / 2 - h, s),
      ],
    },
    nine: { w: W, c: rotate180(six(), W) },
    colon: { w: s * 1.5, c: [...dot(s * 0.75, H * 0.31, s * 0.75), ...dot(s * 0.75, H * 0.69, s * 0.75)] },
    period: { w: s * 1.4, c: dot(s * 0.7, s * 0.7, s * 0.7) },
    comma: { w: s * 1.4, c: [...dot(s * 0.7, s * 0.7, s * 0.7), ...stroke(line([s * 1.0, s * 0.6], [s * 0.35, -s * 1.5]), s * 0.6)] },
    hyphen: { w: W * 0.5, c: bar(0, W * 0.5, H * 0.46, thin) },
    endash: { w: W * 0.72, c: bar(0, W * 0.72, H * 0.46, thin) },
    emdash: { w: W * 1.05, c: bar(0, W * 1.05, H * 0.46, thin) },
    plus: { w: W * 0.8, c: [...bar(0, W * 0.8, H * 0.46, thin), ...stem(W * 0.4, H * 0.46 - W * 0.4, H * 0.46 + W * 0.4, s)] },
    slash: { w: W * 0.72, c: stroke(line([0, -H * 0.06], [W * 0.72, H * 1.06]), s * 0.9) },
    percent: {
      w: W * 1.5,
      c: [
        ...ring(W * 0.33, H * 0.745, W * 0.33 - h, H * 0.255 - h + o, s),
        ...ring(W * 1.17, H * 0.255, W * 0.33 - h, H * 0.255 - h + o, s),
        ...stroke(line([W * 0.39, -H * 0.02], [W * 1.11, H * 1.02]), s * 0.88, { top: H, bottom: 0 }),
      ],
    },
    A: {
      w: W * 1.08,
      c: [
        ...stroke(line([h * 0.4, -H * 0.04], [W * 0.54, H * 1.04]), s, { top: H, bottom: 0 }),
        ...stroke(line([W * 1.08 - h * 0.4, -H * 0.04], [W * 0.54, H * 1.04]), s, { top: H, bottom: 0 }),
        ...bar(W * 0.2, W * 0.88, H * 0.27, thin),
      ],
    },
    P: {
      w: W * 0.92,
      c: [
        ...stem(h, 0, H, s),
        ...stroke(
          join(
            line([h, H - thin / 2], [W * 0.46, H - thin / 2]),
            arc(W * 0.46, H * 0.72, W * 0.46 - h, H * 0.28 - thin / 2, 90, -90),
            line([W * 0.46, H * 0.44 + thin / 2], [h, H * 0.44 + thin / 2])
          ),
          thin
        ),
      ],
    },
    M: {
      w: W * 1.3,
      c: [
        ...stem(h, 0, H, s),
        ...stem(W * 1.3 - h, 0, H, s),
        ...stroke(line([h, H * 1.02], [W * 0.65, H * 0.2]), s * 0.96, { top: H }),
        ...stroke(line([W * 1.3 - h, H * 1.02], [W * 0.65, H * 0.2]), s * 0.96, { top: H }),
      ],
    },
  };
}

// ---------------------------------------------------------------------------------------------
// TrueType writer.

const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v & 0xffff); return b; };
const i16 = (v) => { const b = Buffer.alloc(2); b.writeInt16BE(Math.round(v)); return b; };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b; };
const pad4 = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
const checksum = (b) => {
  const p = pad4(b);
  let sum = 0;
  for (let i = 0; i < p.length; i += 4) sum = (sum + p.readUInt32BE(i)) >>> 0;
  return sum;
};

function encodeGlyph(contours, dx) {
  const rounded = contours
    .map((c) => dedupe(c.map(([x, y]) => [Math.round(x + dx), Math.round(y)])))
    .filter((c) => c.length > 2);
  const all = rounded.flat();
  if (!all.length) return { data: Buffer.alloc(0), points: 0, contours: 0, box: [0, 0, 0, 0] };
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  let end = -1;
  const parts = [i16(rounded.length), ...box.map(i16), ...rounded.map((c) => u16((end += c.length))), u16(0)];
  // Bit 0: on the curve. Bit 6 of the first flag: the shapes overlap on purpose.
  parts.push(Buffer.from(all.map((_, i) => (i === 0 ? 0x41 : 0x01))));
  [0, 1].forEach((axis) => {
    let previous = 0;
    all.forEach((p) => { parts.push(i16(p[axis] - previous)); previous = p[axis]; });
  });
  return { data: pad4(Buffer.concat(parts)), points: all.length, contours: rounded.length, box };
}

const CHARS = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  colon: ':', period: '.', comma: ',', hyphen: '-', endash: '–', emdash: '—', plus: '+', slash: '/', percent: '%',
  A: 'A', P: 'P', M: 'M',
};

function buildFont(weight) {
  const family = 'Checkpoint Numerals';
  const drawn = drawGlyphs(weight);
  const { bearing } = weight;
  const glyphs = [
    { name: '.notdef', advance: 500, ...encodeGlyph([], 0) },
    { name: 'space', advance: 190, ...encodeGlyph([], 0) },
    { name: 'thinspace', advance: 110, ...encodeGlyph([], 0) },
    ...Object.entries(drawn).map(([name, glyph]) => ({
      name,
      advance: Math.round(glyph.w + bearing * (name === 'colon' ? 2.5 : 2)),
      ...encodeGlyph(glyph.c, name === 'colon' ? bearing * 1.25 : bearing),
    })),
  ];
  const indexOf = (name) => glyphs.findIndex((g) => g.name === name);
  const mapping = [
    [0x20, indexOf('space')], [0xa0, indexOf('space')], [0x2009, indexOf('thinspace')], [0x202f, indexOf('thinspace')],
    ...Object.entries(CHARS).map(([name, ch]) => [ch.codePointAt(0), indexOf(name)]),
  ].sort((a, b) => a[0] - b[0]);

  const offsets = [0];
  glyphs.forEach((g) => offsets.push(offsets[offsets.length - 1] + g.data.length));
  const boxes = glyphs.filter((g) => g.points).map((g) => g.box);
  const bounds = [0, 1, 2, 3].map((i) => (i < 2 ? Math.min : Math.max)(...boxes.map((b) => b[i])));

  const segments = [...mapping.map(([code, gid]) => ({ code, delta: (gid - code) & 0xffff })), { code: 0xffff, delta: 1 }];
  const segX2 = segments.length * 2;
  const search = 2 * 2 ** Math.floor(Math.log2(segments.length));
  const subtable = Buffer.concat([
    u16(4), u16(16 + segments.length * 8), u16(0), u16(segX2), u16(search), u16(Math.log2(search / 2)), u16(segX2 - search),
    ...segments.map((s) => u16(s.code)), u16(0), ...segments.map((s) => u16(s.code)),
    ...segments.map((s) => u16(s.delta)), ...segments.map(() => u16(0)),
  ]);

  const names = [
    [1, `${family} ${weight.style}`], [2, 'Regular'], [3, weight.file], [4, `${family} ${weight.style}`],
    [5, 'Version 1.000'], [6, weight.file], [16, family], [17, weight.style],
  ].map(([id, text]) => [id, Buffer.from(text, 'utf16le').swap16()]);
  let nameOffset = 0;
  const nameRecords = names.map(([id, data]) => {
    const record = Buffer.concat([u16(3), u16(1), u16(0x409), u16(id), u16(data.length), u16(nameOffset)]);
    nameOffset += data.length;
    return record;
  });

  const tables = {
    'OS/2': Buffer.concat([
      u16(4), i16(450), u16(weight.weightClass), u16(5), u16(0),
      ...[650, 600, 0, 75, 650, 600, 0, 350, 50, 260, 0].map(i16),
      Buffer.alloc(10), u32(1), u32(0), u32(0), u32(0), Buffer.from('CKPT'), u16(0x40),
      u16(0x20), u16(0x2014), i16(ASCENT), i16(-DESCENT), i16(0), u16(ASCENT), u16(DESCENT),
      u32(1), u32(0), i16(500), i16(H), u16(0), u16(0x20), u16(1),
    ]),
    cmap: Buffer.concat([u16(0), u16(1), u16(3), u16(1), u32(12), subtable]),
    glyf: Buffer.concat(glyphs.map((g) => g.data)),
    head: Buffer.concat([
      u32(0x00010000), u32(0x00010000), u32(0), u32(0x5f0f3cf5), u16(0x000b), u16(UNITS_PER_EM),
      Buffer.alloc(16), ...bounds.map(i16), u16(0), u16(8), i16(2), i16(1), i16(0),
    ]),
    hhea: Buffer.concat([
      u32(0x00010000), i16(ASCENT), i16(-DESCENT), i16(0), u16(Math.max(...glyphs.map((g) => g.advance))),
      i16(0), i16(0), i16(bounds[2]), i16(1), i16(0), i16(0), Buffer.alloc(8), i16(0), u16(glyphs.length),
    ]),
    hmtx: Buffer.concat(glyphs.map((g) => Buffer.concat([u16(g.advance), i16(g.box[0])]))),
    loca: Buffer.concat(offsets.map(u32)),
    maxp: Buffer.concat([
      u32(0x00010000), u16(glyphs.length), u16(Math.max(...glyphs.map((g) => g.points))),
      u16(Math.max(...glyphs.map((g) => g.contours))), u16(0), u16(0), u16(2), Buffer.alloc(16),
    ]),
    name: Buffer.concat([u16(0), u16(names.length), u16(6 + nameRecords.length * 12), ...nameRecords, ...names.map((n) => n[1])]),
    post: Buffer.concat([u32(0x00030000), u32(0), i16(-75), i16(50), u32(1), Buffer.alloc(16)]),
  };

  const tags = Object.keys(tables);
  const range = 16 * 2 ** Math.floor(Math.log2(tags.length));
  let offset = 12 + tags.length * 16;
  const directory = tags.map((tag) => {
    const entry = Buffer.concat([Buffer.from(tag), u32(checksum(tables[tag])), u32(offset), u32(tables[tag].length)]);
    offset += pad4(tables[tag]).length;
    return entry;
  });
  const font = Buffer.concat([
    u32(0x00010000), u16(tags.length), u16(range), u16(Math.log2(range / 16)), u16(tags.length * 16 - range),
    ...directory, ...tags.map((tag) => pad4(tables[tag])),
  ]);
  const headOffset = directory[tags.indexOf('head')].readUInt32BE(8);
  font.writeUInt32BE((0xb1b0afba - checksum(font)) >>> 0, headOffset + 8);
  return font;
}

if (require.main === module) {
  OUT_DIRS.forEach((dir) => fs.mkdirSync(dir, { recursive: true }));
  for (const weight of WEIGHTS) {
    const font = buildFont(weight);
    OUT_DIRS.forEach((dir) => fs.writeFileSync(path.join(dir, `${weight.file}.ttf`), font));
    console.log(`${weight.file}.ttf  ${(font.length / 1024).toFixed(1)} KB`);
  }
}

// The splash screen prints its hours in the same figures.
module.exports = { CHARS, FIGURE_HEIGHT: H, UNITS_PER_EM, WEIGHTS, drawGlyphs };
