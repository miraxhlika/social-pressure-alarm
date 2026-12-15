import { buildStickerHtml, createMadeCodePayload, getCodeRuns, isMadeCode } from './code-sticker-plan.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('a made code is recognised, other codes are not', () => {
  const payload = createMadeCodePayload('0f8fad5b-d9cb-469f-a165-70867728950e');
  assertEquals(payload, 'CHECKPOINT:A16570867728950E');
  assertEquals(isMadeCode(payload), true);
  assertEquals(isMadeCode(` ${payload} `), true);
  assertEquals(isMadeCode('5901234123457'), false);
  assertEquals(isMadeCode('https://example.com'), false);
});

Deno.test('every made code is different', () => {
  const codes = new Set(Array.from({ length: 200 }, () => createMadeCodePayload(crypto.randomUUID())));
  assertEquals(codes.size, 200);
});

Deno.test('dark cells are joined into runs, also at the edge', () => {
  const rows = ['##.#', '....', '####', '.#.#'];
  assertEquals(getCodeRuns(4, (row, column) => rows[row][column] === '#'), [
    { row: 0, start: 0, length: 2 },
    { row: 0, start: 3, length: 1 },
    { row: 2, start: 0, length: 4 },
    { row: 3, start: 1, length: 1 },
    { row: 3, start: 3, length: 1 },
  ]);
});

Deno.test('a label cannot add markup to the sticker', () => {
  const html = buildStickerHtml({ label: '<img src=x> "Sink" & co', runs: [], size: 1 });
  assertEquals(html.includes('<img'), false);
  assertEquals(html.includes('&lt;img src=x&gt; &quot;Sink&quot; &amp; co'), true);
});

Deno.test('the sticker keeps an empty border around the code', () => {
  const html = buildStickerHtml({ label: 'Sink', runs: [{ row: 0, start: 0, length: 1 }], size: 1 });
  assertEquals(html.includes('viewBox="0 0 9 9"'), true);
  assertEquals(html.includes('M4 4h1v1h-1z'), true);
});
