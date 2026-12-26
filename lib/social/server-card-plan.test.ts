import { planServerCard } from './server-card-plan.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const phone = { isSignedIn: true, isWanted: true, registeredToken: null, token: 'new' };

Deno.test('a signed-in phone registers its token each time, and replaces the one before', () => {
  assertEquals(planServerCard(phone), { type: 'register', token: 'new', previousToken: null });
  assertEquals(planServerCard({ ...phone, registeredToken: 'new' }), {
    type: 'register',
    token: 'new',
    previousToken: null,
  });
  assertEquals(planServerCard({ ...phone, registeredToken: 'old' }), {
    type: 'register',
    token: 'new',
    previousToken: 'old',
  });
});

Deno.test('turning Live Activities off removes what was sent, even when iOS gives no token any more', () => {
  assertEquals(planServerCard({ ...phone, isWanted: false, registeredToken: 'old', token: null }), {
    type: 'remove',
    token: 'old',
  });
  assertEquals(planServerCard({ ...phone, isWanted: false }), { type: 'none' });
});

Deno.test('signed out nothing is sent, and a token that is still on its way changes nothing', () => {
  assertEquals(planServerCard({ ...phone, isSignedIn: false, registeredToken: 'old' }), { type: 'none' });
  assertEquals(planServerCard({ ...phone, registeredToken: 'old', token: null }), { type: 'none' });
});
