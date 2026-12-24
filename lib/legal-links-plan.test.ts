import { readLegalLinks } from './legal-links-plan.ts';

function assertEquals<T>(actual: T, expected: T) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const NOTHING = { privacyUrl: null, termsUrl: null, supportEmail: null };

Deno.test('unset, blank and unusable settings give no links', () => {
  assertEquals(readLegalLinks({}), NOTHING);
  assertEquals(readLegalLinks({ privacyUrl: '', termsUrl: '  ', supportEmail: ' ' }), NOTHING);

  for (const address of ['example', 'example.com', 'http://example.com', 'https://', 'https://localhost', 'https://a b.com']) {
    assertEquals(readLegalLinks({ privacyUrl: address, termsUrl: address }), NOTHING);
  }

  for (const supportEmail of ['example', 'help@', 'help@example', '@example.com', 'a@example.com?bcc=b@example.com']) {
    assertEquals(readLegalLinks({ supportEmail }), NOTHING);
  }
});

Deno.test('usable settings are trimmed and kept, each on its own', () => {
  assertEquals(
    readLegalLinks({
      privacyUrl: ' https://example.com/privacy ',
      termsUrl: 'https://www.example.com',
      supportEmail: ' help@example.com ',
    }),
    { privacyUrl: 'https://example.com/privacy', termsUrl: 'https://www.example.com', supportEmail: 'help@example.com' }
  );
  assertEquals(readLegalLinks({ supportEmail: 'help@example.com' }), { ...NOTHING, supportEmail: 'help@example.com' });
});
