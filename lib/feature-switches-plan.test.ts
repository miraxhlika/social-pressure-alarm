import {
  SWITCH_MAX_AGE_MS,
  hasSwitchChanged,
  isSwitchedOn,
  needsSwitchCheck,
  normalizeSavedSwitches,
} from './feature-switches-plan.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const now = Date.parse('2026-12-26T08:00:00Z');

Deno.test('a switch is on unless the server said it is off', () => {
  assertEquals(isSwitchedOn(null, 'alarms'), true);
  assertEquals(isSwitchedOn({ checkedAt: now, off: [] }, 'alarms'), true);
  assertEquals(isSwitchedOn({ checkedAt: now, off: ['other'] }, 'alarms'), true);
  assertEquals(isSwitchedOn({ checkedAt: now, off: ['alarms'] }, 'alarms'), false);
});

Deno.test('each feature has its own switch', () => {
  const saved = { checkedAt: now, off: ['still_up'] };
  assertEquals([isSwitchedOn(saved, 'alarms'), isSwitchedOn(saved, 'still_up')], [true, false]);
  assertEquals(isSwitchedOn({ checkedAt: now, off: ['alarms'] }, 'still_up'), true);
});

Deno.test('only a switch that this version knows counts as a change', () => {
  const answer = (...off: string[]) => ({ checkedAt: now, off });
  assertEquals(hasSwitchChanged(null, answer()), false);
  assertEquals(hasSwitchChanged(null, answer('still_up')), true);
  assertEquals(hasSwitchChanged(answer('still_up'), answer()), true);
  assertEquals(hasSwitchChanged(answer('alarms'), answer('still_up')), true);
  assertEquals(hasSwitchChanged(answer('alarms'), answer('alarms')), false);
  assertEquals(hasSwitchChanged(answer(), answer('other')), false);
});

Deno.test('the server is asked again only after a few hours', () => {
  assertEquals(needsSwitchCheck(null, now), true);
  assertEquals(needsSwitchCheck({ checkedAt: now - 60_000, off: [] }, now), false);
  assertEquals(needsSwitchCheck({ checkedAt: now - SWITCH_MAX_AGE_MS, off: [] }, now), true);
  // The phone's clock was set back.
  assertEquals(needsSwitchCheck({ checkedAt: now + 60_000, off: [] }, now), true);
});

Deno.test('damaged saved switches count as none', () => {
  for (const value of [null, '', 'not json', '[]', '{}', '{"checkedAt":"today","off":[]}', '{"checkedAt":1}']) {
    assertEquals(normalizeSavedSwitches(value), null);
  }
  assertEquals(normalizeSavedSwitches('{"checkedAt":1,"off":["alarms",2]}'), { checkedAt: 1, off: ['alarms'] });
});
