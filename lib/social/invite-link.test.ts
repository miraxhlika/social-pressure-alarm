import { buildCircleInviteUrl, extractCircleInviteCode, readCircleInviteUrl } from './invite-link.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

Deno.test('an invite link carries the code and who sent it', () => {
  const invite = { code: 'abc123def456', from: 'maya' };
  assertEquals(readCircleInviteUrl(buildCircleInviteUrl(invite)), invite);
  assertEquals(readCircleInviteUrl(buildCircleInviteUrl({ code: 'abc' })), { code: 'abc', from: undefined });
});

Deno.test('other links are not invites', () => {
  assertEquals(readCircleInviteUrl(null), null);
  assertEquals(readCircleInviteUrl('socialpressurealarm://account?code=secret'), null);
});

Deno.test('a pasted link, message or code all give the code', () => {
  const url = buildCircleInviteUrl({ code: 'abc123def456', from: 'maya' });
  assertEquals(extractCircleInviteCode(url), 'abc123def456');
  assertEquals(extractCircleInviteCode(`Join my circle:\n${url}\n\nInvite code: abc123def456`), 'abc123def456');
  assertEquals(extractCircleInviteCode('Invite code: abc123def456'), 'abc123def456');
  assertEquals(extractCircleInviteCode('  abc123def456 '), 'abc123def456');
});
