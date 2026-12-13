import { addOfferedKey, getComebackOfferKey, normalizeOfferedKeys } from '@/lib/comeback-plan';
import { readScopedStorageValue, writeScopedStorageValue } from '@/lib/storage';
import type { FailureHistoryEntry } from '@/types/alarm';

const COMEBACK_OFFERS_STORAGE_KEY = 'social-pressure-alarm/comeback-offers';

export async function readOfferedComebacks() {
  try {
    const { value } = await readScopedStorageValue(COMEBACK_OFFERS_STORAGE_KEY);
    return normalizeOfferedKeys(value ? JSON.parse(value) : null);
  } catch {
    return [];
  }
}

/** Remember that a miss had its Grace Pass offer, so Today doesn't bring it up again. */
export async function rememberComebackOffer(offerKey: string) {
  const offeredKeys = await readOfferedComebacks();

  if (!offeredKeys.includes(offerKey)) {
    await writeScopedStorageValue(
      COMEBACK_OFFERS_STORAGE_KEY,
      JSON.stringify(addOfferedKey(offeredKeys, offerKey))
    );
  }
}

export async function rememberComebackOfferForMiss(failure: FailureHistoryEntry) {
  await rememberComebackOffer(getComebackOfferKey(failure));
}
