import { createAutoSave } from './auto-save';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

type Settings = { a: boolean; b: boolean };
const OFF: Settings = { a: false, b: false };

/** Every save waits until the test answers it. */
function setUp() {
  const saves: { next: Settings; previous: Settings; succeed: () => Promise<void>; fail: () => Promise<void> }[] = [];
  const log = { shown: OFF, failures: 0 };
  // Long enough for the answer to be handled.
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const settings = createAutoSave<Settings>({
    initial: OFF,
    onFail: () => { log.failures += 1; },
    onShow: (value) => { log.shown = value; },
    save: (next, previous) =>
      new Promise<void>((resolve, reject) => {
        saves.push({
          next,
          previous,
          succeed: () => { resolve(); return settle(); },
          fail: () => { reject(new Error('offline')); return settle(); },
        });
      }),
  });

  return { log, saves, settings };
}

Deno.test('a switch moves at once and is saved', async () => {
  const { log, saves, settings } = setUp();
  void settings.change({ a: true });
  assertEquals(log.shown, { a: true, b: false });
  assertEquals([saves[0].next, saves[0].previous], [{ a: true, b: false }, OFF]);
  await saves[0].succeed();
  assertEquals([saves.length, log.failures], [1, 0]);
});

Deno.test('quick taps are saved one after another, and the last one wins', async () => {
  const { log, saves, settings } = setUp();
  void settings.change({ a: true });
  void settings.change({ b: true });
  void settings.change({ a: false });
  assertEquals(saves.length, 1);
  await saves[0].succeed();
  assertEquals([saves.length, saves[1].next, saves[1].previous], [2, { a: false, b: true }, { a: true, b: false }]);
  await saves[1].succeed();
  assertEquals([saves.length, log.shown], [2, { a: false, b: true }]);
});

Deno.test('a switch that could not be saved goes back', async () => {
  const { log, saves, settings } = setUp();
  void settings.change({ a: true });
  await saves[0].succeed();
  void settings.change({ b: true });
  await saves[1].fail();
  assertEquals([log.shown, log.failures], [{ a: true, b: false }, 1]);
  void settings.change({ b: true });
  await saves[2].succeed();
  assertEquals([log.shown, log.failures], [{ a: true, b: true }, 1]);
});

Deno.test('a newer change gets its own try before anything goes back', async () => {
  const { log, saves, settings } = setUp();
  void settings.change({ a: true });
  void settings.change({ b: true });
  await saves[0].fail();
  assertEquals([saves[1].next, log.failures], [{ a: true, b: true }, 0]);
  await saves[1].fail();
  assertEquals([log.shown, log.failures], [OFF, 1]);
});

Deno.test('switching back before a failed save needs no message', async () => {
  const { log, saves, settings } = setUp();
  void settings.change({ a: true });
  void settings.change({ a: false });
  await saves[0].fail();
  assertEquals([saves.length, log.shown, log.failures], [1, OFF, 0]);
});

Deno.test('loading doesn’t undo a change that is still being saved', async () => {
  const { log, saves, settings } = setUp();
  settings.beginLoad()({ a: false, b: true });
  assertEquals([log.shown, saves.length], [{ a: false, b: true }, 0]);
  void settings.change({ a: true });
  settings.beginLoad()(OFF);
  assertEquals(log.shown, { a: true, b: true });
  await saves[0].succeed();
  settings.beginLoad()(OFF);
  assertEquals(log.shown, OFF);
});

Deno.test('someone else’s settings replace everything, whatever the old save answers', async () => {
  for (const answer of ['succeed', 'fail'] as const) {
    const { log, saves, settings } = setUp();
    void settings.change({ a: true });
    settings.beginLoad()({ a: false, b: true }, { isSomeoneElse: true });
    await saves[0][answer]();
    assertEquals([saves.length, log.shown, log.failures], [1, { a: false, b: true }, 0]);
    void settings.change({ b: false });
    assertEquals([saves[1].next, saves[1].previous], [OFF, { a: false, b: true }]);
  }
});

Deno.test('what was read before a change is older than that change', async () => {
  const { log, saves, settings } = setUp();
  const show = settings.beginLoad();
  void settings.change({ a: true });
  await saves[0].succeed();
  show(OFF);
  assertEquals(log.shown, { a: true, b: false });
});
