export type LegalLinks = {
  privacyUrl: string | null;
  termsUrl: string | null;
  supportEmail: string | null;
};

function readWebAddress(value: string | undefined) {
  const address = value?.trim() ?? '';
  return /^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}([/?#]\S*)?$/i.test(address) ? address : null;
}

function readEmailAddress(value: string | undefined) {
  const address = value?.trim() ?? '';
  return /^[^\s@?&]+@([a-z0-9-]+\.)+[a-z]{2,}$/i.test(address) ? address : null;
}

/** Null for anything missing or not usable, so a half-filled setting never becomes a dead link. */
export function readLegalLinks(settings: {
  privacyUrl?: string;
  termsUrl?: string;
  supportEmail?: string;
}): LegalLinks {
  return {
    privacyUrl: readWebAddress(settings.privacyUrl),
    termsUrl: readWebAddress(settings.termsUrl),
    supportEmail: readEmailAddress(settings.supportEmail),
  };
}
