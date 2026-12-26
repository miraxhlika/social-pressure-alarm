import { describeWindow, getWindowChoices, readWindowMinutes, showWindowMinutes } from './create-window-plan';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const labels = (...args: Parameters<typeof getWindowChoices>) => getWindowChoices(...args).map(({ label }) => label);

Deno.test('an alarm needs room to ring again, so short windows are left out', () => {
  assertEquals(labels('reminder', 600), ['2 min', '5 min', '10 min', '15 min']);
  assertEquals(labels('alarm', 600), ['5 min', '10 min', '15 min']);
});

Deno.test('a saved window that isn’t whole minutes stays a choice', () => {
  assertEquals(labels('reminder', 90), ['1m 30s', '2 min', '5 min', '10 min', '15 min']);
  assertEquals(labels('reminder', 45), ['45s', '2 min', '5 min', '10 min', '15 min']);
  assertEquals(labels('alarm', 90), ['5 min', '10 min', '15 min']);
  assertEquals(labels('reminder', NaN), ['2 min', '5 min', '10 min', '15 min']);
});

Deno.test('the field shows whole minutes only, so nothing is rounded without being asked', () => {
  assertEquals(showWindowMinutes('600'), '10');
  assertEquals(showWindowMinutes('90'), '');
  assertEquals(showWindowMinutes(''), '');
});

Deno.test('typed minutes become seconds', () => {
  assertEquals(readWindowMinutes('25'), '1500');
  assertEquals(readWindowMinutes('07'), '420');
  assertEquals(readWindowMinutes('0'), '0');
  assertEquals(readWindowMinutes(''), '');
  assertEquals(readWindowMinutes(' min'), '');
});

Deno.test('a window reads as words', () => {
  assertEquals(
    [15, 60, 90, 600, 5400, 7200, 9000].map(describeWindow),
    ['15 seconds', '1 minute', '1 minute and 30 seconds', '10 minutes', '90 minutes', '2 hours', '2 hours and 30 minutes']
  );
});
