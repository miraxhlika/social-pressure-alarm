/**
 * A QR code the app makes itself, for places with no code to scan. No React
 * Native imports so Deno can test it.
 */

const MADE_CODE_PREFIX = 'CHECKPOINT:';
/** Capitals, digits and a colon keep the QR code small and easy to scan from a distance. */
const MADE_CODE_PATTERN = /^CHECKPOINT:[0-9A-F]{16}$/;
/** Empty cells around the code. Scanners need them to find it. */
const QUIET_ZONE = 4;

/** The code holds only a random id, so a lost sticker says nothing about the person or the checkpoint. */
export function createMadeCodePayload(uuid: string) {
  return `${MADE_CODE_PREFIX}${uuid.replace(/-/g, '').slice(-16).toUpperCase()}`;
}

export function isMadeCode(payload: string) {
  return MADE_CODE_PATTERN.test(payload.trim());
}

export type CodeRun = { row: number; start: number; length: number };

/** Dark cells joined into horizontal runs, so drawing a code takes far fewer shapes. */
export function getCodeRuns(size: number, isDark: (row: number, column: number) => boolean): CodeRun[] {
  const runs: CodeRun[] = [];

  for (let row = 0; row < size; row += 1) {
    let start = -1;

    for (let column = 0; column <= size; column += 1) {
      const dark = column < size && isDark(row, column);

      if (dark && start < 0) {
        start = column;
      } else if (!dark && start >= 0) {
        runs.push({ row, start, length: column - start });
        start = -1;
      }
    }
  }

  return runs;
}

function escapeHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** One page with a labelled sticker to cut out. The margin is padding because iOS ignores `@page`. */
export function buildStickerHtml({ label, runs, size }: { label: string; runs: readonly CodeRun[]; size: number }) {
  const side = size + QUIET_ZONE * 2;
  const path = runs
    .map((run) => `M${run.start + QUIET_ZONE} ${run.row + QUIET_ZONE}h${run.length}v1h-${run.length}z`)
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
@page { margin: 0; }
body { margin: 0; padding: 20mm; background: #fff; color: #000; font-family: -apple-system, Roboto, Helvetica, Arial, sans-serif; }
.sticker { width: 70mm; margin: 0 auto; padding: 4mm; box-sizing: border-box; border: 1px dashed #999; text-align: center; page-break-inside: avoid; }
svg { display: block; width: 100%; height: auto; }
.label { margin: 0 0 1mm; font-size: 16pt; font-weight: 700; overflow-wrap: anywhere; }
.hint { margin: 0; font-size: 10pt; }
</style>
</head>
<body>
<div class="sticker">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><rect width="${side}" height="${side}" fill="#fff"/><path d="${path}" fill="#000"/></svg>
<p class="label">${escapeHtml(label)}</p>
<p class="hint">Scan with Checkpoint Alarm</p>
</div>
</body>
</html>`;
}
