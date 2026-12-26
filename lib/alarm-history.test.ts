import { describeEmergencyStop, formatEmergencyStop } from './alarm-history.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (actual !== expected) {
    throw new Error(`Expected ${String(expected)}, received ${String(actual)}`);
  }
}

const emergencyStoppedAt = '2026-12-26T07:03:20.000Z';
const time = new Date(emergencyStoppedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

Deno.test('a run ended by the person says so, with the time', () => {
  assertEquals(formatEmergencyStop({ emergencyStoppedAt }), `Alarm stopped, ${time}`);
  assertEquals(
    describeEmergencyStop({ emergencyStoppedAt }),
    `You stopped the alarm at ${time} without checking in.`
  );
});

Deno.test('every other miss says nothing about stopping', () => {
  assertEquals(formatEmergencyStop({}), null);
  assertEquals(describeEmergencyStop({}), null);
});
