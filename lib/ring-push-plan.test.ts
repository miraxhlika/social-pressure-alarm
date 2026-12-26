import { FOLLOW_UP_LEAD_MS } from './alarm-engine-plan.ts';
import { LAST_RING_LEAD_SECONDS, RING_DISTANCE_MINUTES } from './attention-plan.ts';
import { buildRingPush, describeExpoPushReceipt, describeExpoPushResponse, isExpoPushToken } from './ring-push-plan.ts';
import { buildRingTests, describeRingStatus, type RingEvent } from './ring-test-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const SHARED_SWIFT = [
  'AlarmController.swift',
  'AlarmSound.swift',
  'FollowUpRing.swift',
  'FollowUpTime.swift',
  'OpenRingIntent.swift',
  'RingLog.swift',
  'RingRegister.swift',
  'StopRingIntent.swift',
];
const extensionSource = () => Deno.readTextFile('targets/checkpoint-ring-push/NotificationService.swift');

Deno.test('the push runs the extension and carries what it needs to set the alarm', () => {
  const message = buildRingPush({ token: ' ExponentPushToken[abc] ', sentAtMs: 1000 });

  assertEquals(message.to, 'ExponentPushToken[abc]');
  assertEquals(message.mutableContent, true);
  assertEquals(message.priority, 'high');
  assertEquals(message.data.ringPush, {
    title: 'Ring test',
    ringInSeconds: 60,
    repeatAfterStopSeconds: 60,
    sentAtMs: 1000,
  });
});

Deno.test('only Expo push codes are accepted', () => {
  assertEquals(isExpoPushToken('ExponentPushToken[xxxx-yyyy]'), true);
  assertEquals(isExpoPushToken('ExpoPushToken[abc]'), true);
  assertEquals(isExpoPushToken('abc'), false);
  assertEquals(isExpoPushToken('ExponentPushToken[]'), false);
});

Deno.test('a refused ticket is reported even though Expo answers 200', () => {
  assertEquals(describeExpoPushResponse(200, { data: { status: 'ok', id: 't1' } }), {
    ok: true,
    message: 'Expo accepted the push.',
    ticketId: 't1',
  });
  assertEquals(
    describeExpoPushResponse(200, {
      data: [{ status: 'error', message: 'Not registered.', details: { error: 'DeviceNotRegistered' } }],
    }),
    { ok: false, message: 'Expo didn’t send it: DeviceNotRegistered: Not registered.' }
  );
  assertEquals(describeExpoPushResponse(401, { errors: [] }).ok, false);
});

Deno.test('Apple’s answer is read from the receipt, and missing until it is ready', () => {
  assertEquals(describeExpoPushReceipt({ data: {} }, 't1'), undefined);
  assertEquals(describeExpoPushReceipt({ data: { t1: { status: 'ok' } } }, 't1')?.ok, true);
  assertEquals(
    describeExpoPushReceipt(
      {
        data: {
          t1: {
            status: 'error',
            message: 'The Apple Push Notification service failed to send the notification.',
            details: { error: 'DeveloperError', apns: { reason: 'BadDeviceToken' } },
          },
        },
      },
      't1'
    ),
    {
      ok: false,
      message: 'Apple refused it: BadDeviceToken: The Apple Push Notification service failed to send the notification.',
    }
  );
});

Deno.test('a push that could not set an alarm shows as a result', () => {
  const failed: RingEvent = { kind: 'failed', alarmId: 'push', atMs: 5, detail: "By push. Alarms aren't allowed" };
  const [test] = buildRingTests([failed], [], 10);

  assertEquals(test.situation, 'No alarm set');
  assertEquals(describeRingStatus(test.first.status), "Not set: By push. Alarms aren't allowed");
  assertEquals(test.second, undefined);
});

Deno.test('a repeat that failed after Stop is not shown as a test of its own', () => {
  const events: RingEvent[] = [
    { kind: 'scheduled', alarmId: 'first', atMs: 0, firesAtMs: 10, detail: 'Locked' },
    { kind: 'stopped', alarmId: 'first', atMs: 12 },
    { kind: 'failed', alarmId: 'first', atMs: 13, detail: 'Refused' },
  ];

  assertEquals(buildRingTests(events, [], 20).length, 1);
});

Deno.test('the extension keeps identical copies of the shared alarm code', async () => {
  for (const file of SHARED_SWIFT) {
    const moduleCopy = await Deno.readTextFile(`modules/checkpoint-alarm/ios/${file}`);
    const extensionCopy = await Deno.readTextFile(`targets/checkpoint-ring-push/${file}`);
    if (moduleCopy !== extensionCopy) {
      throw new Error(`${file} differs between modules/checkpoint-alarm and targets/checkpoint-ring-push`);
    }
  }
});

Deno.test('the extension brings its own Crisp Beacon, so its alarms can be heard', async () => {
  const [app, extension] = await Promise.all([
    Deno.readFile('assets/sounds/crisp_beacon.wav'),
    Deno.readFile('targets/checkpoint-ring-push/assets/crisp_beacon.wav'),
  ]);
  assertEquals(app.length === extension.length && app.every((byte, index) => byte === extension[index]), true);
});

Deno.test('the extension reads the keys the push sends', async () => {
  const source = await extensionSource();
  const message = buildRingPush({ token: 'ExponentPushToken[abc]', sentAtMs: 0 });

  assertEquals(source.includes('static let key = "ringPush"'), true);
  for (const key of Object.keys(message.data.ringPush)) {
    assertEquals(source.includes(`raw["${key}"]`), true);
  }
});

Deno.test('the ring log and the extension use the app’s App Group and alarm wording', async () => {
  const app = JSON.parse(await Deno.readTextFile('app.json')).expo.ios;
  const ringLog = await Deno.readTextFile('modules/checkpoint-alarm/ios/RingLog.swift');
  const infoPlist = await Deno.readTextFile('targets/checkpoint-ring-push/Info.plist');

  assertEquals(ringLog.includes(`"${app.entitlements['com.apple.security.application-groups'][0]}"`), true);
  assertEquals(infoPlist.includes(`<string>${app.infoPlist.NSAlarmKitUsageDescription}</string>`), true);
});

Deno.test('the app and the ring after Stop use the same distances', async () => {
  const source = await Deno.readTextFile('modules/checkpoint-alarm/ios/FollowUpTime.swift');
  const readSeconds = (name: string) => {
    const value = new RegExp(`static let ${name}: Double = ([\\d* ]+)`).exec(source)?.[1] ?? '';
    return value.split('*').reduce((product, factor) => product * Number(factor), 1);
  };

  assertEquals(readSeconds('ringDistance'), RING_DISTANCE_MINUTES * 60);
  assertEquals(readSeconds('leadBeforeOther') * 1000, FOLLOW_UP_LEAD_MS);
  assertEquals(readSeconds('lastRingLead'), LAST_RING_LEAD_SECONDS);
});
