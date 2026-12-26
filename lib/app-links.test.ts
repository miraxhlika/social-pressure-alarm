import { buildCheckpointDeepLink } from './live-activity-plan.ts';
import { buildCircleInviteUrl } from './social/invite-link.ts';
import { buildWidgetDeepLink } from './widget-snapshot-plan.ts';

declare const Deno: {
  readDirSync: (path: URL) => Iterable<{ isDirectory: boolean; name: string }>;
  readTextFileSync: (path: URL) => string;
  test: (name: string, fn: () => void) => void;
};

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

/** Every screen file, such as "(tabs)/circles". */
function listScreens(folder = ''): string[] {
  return [...Deno.readDirSync(new URL(`../app/${folder}`, import.meta.url))].flatMap(({ isDirectory, name }) => {
    if (isDirectory) return listScreens(`${folder}${name}/`);
    return /^[^_+].*\.tsx$/.test(name) ? [`${folder}${name.slice(0, -'.tsx'.length)}`] : [];
  });
}

/** The screens an address opens, by the same rules as Expo Router: groups and "index" are left out. */
function findScreens(address: string) {
  const path = address.replace(/^socialpressurealarm:\/*/, '').replace(/[?#].*$/, '');
  return listScreens().filter((screen) => {
    const route = screen.replace(/\([^)]+\)\//g, '').replace(/(^|\/)index$/, '');
    return new RegExp(`^${route.replace(/\[[^\]]+\]/g, '[^/]+')}$`).test(path);
  });
}

Deno.test('links that are already out there still open the right screen', () => {
  const screens: [address: string, screen: string][] = [
    [buildWidgetDeepLink(null), '(tabs)/index'],
    [buildWidgetDeepLink('abc 123'), 'checkpoint/[id]'],
    [buildCheckpointDeepLink('abc 123'), 'ringing'],
    [buildCircleInviteUrl({ code: 'abc123', from: 'maya' }), '(tabs)/circles'],
    // Sign-in comes back to this one, with and without the extra slash.
    ['socialpressurealarm://account?code=secret', '(tabs)/account'],
    ['socialpressurealarm:///account#access_token=secret', '(tabs)/account'],
    // A tab until the list became a screen of its own.
    ['socialpressurealarm://alarms', 'alarms'],
  ];

  assertEquals(screens.map(([address]) => [address, findScreens(address)]), screens.map(([address, screen]) => [address, [screen]]));
});

Deno.test('the widget opens the same addresses as the app builds', () => {
  const swift = Deno.readTextFileSync(
    new URL('../targets/checkpoint-live-activity/CheckpointWidgetSnapshot.swift', import.meta.url)
  );

  for (const part of ['static let scheme = "socialpressurealarm"', '"ringing?alarmId=\\(id)"', '"checkpoint/\\(id)"']) {
    assertEquals([part, swift.includes(part)], [part, true]);
  }
});

Deno.test('a notification only opens screens that exist', () => {
  const runtime = Deno.readTextFileSync(new URL('../hooks/use-alarm-runtime.ts', import.meta.url));
  const paths = [...runtime.matchAll(/router\.\w+\((?:\{\s*pathname: )?['`](\/[^'`]*)['`]/g)].map(([, path]) =>
    path.slice(1).replace(/\$\{[^}]+\}/g, 'id')
  );

  assertEquals(paths.length > 0, true);
  assertEquals(paths.filter((path) => findScreens(path).length !== 1), []);
});
