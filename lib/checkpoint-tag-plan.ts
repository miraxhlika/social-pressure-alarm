/**
 * Rules for checking in by tapping an NFC tag. The phone reads only the tag's
 * own number and hands over a hash of it; nothing is written to the tag. No
 * React Native imports so Deno can test it.
 */

/** Keep in sync with `TagIdentity.prefix` in TagIdentity.swift, and with the check in the database. */
export const TAG_ID_PREFIX = 'tag1:';
const TAG_ID = /^tag1:[0-9a-f]{64}$/;

export function normalizeTagId(value: unknown): string | undefined {
  return typeof value === 'string' && TAG_ID.test(value.trim()) ? value.trim() : undefined;
}

export type TagReading =
  | { status: 'read'; tagId: string }
  /** Its number changes on every tap, as on bank cards and phones, so it can never match. */
  | { status: 'random' }
  | { status: 'cancelled' }
  /** Nothing was tapped before iOS closed the sheet. */
  | { status: 'timed-out' }
  /** The last sheet is still closing. */
  | { status: 'busy' }
  /** This phone or this build can't read tags. */
  | { status: 'failed' };

export type TagLink = {
  /** Read once, and waiting for the same tag again. */
  firstTagId?: string;
  /** Read twice, so it can be saved. */
  tagId?: string;
  problem?: string;
};

const LINK_PROBLEM = {
  random: 'This one won’t work. Bank cards, phones and some passes show a new number every time. Try a plain NFC tag.',
  'timed-out': 'No tag found. Hold the top of your iPhone right on the tag.',
  busy: 'Give it a moment, then try again.',
  failed: 'Tags can’t be read right now. Try again, or pick another way to finish.',
  different: 'That was a different tag. Start again with the one you want to use.',
} as const;

/** Two taps of the same tag before it is saved, so nobody finds out at 7 in the morning that it can't be read. */
export function applyTagTap(link: TagLink, reading: TagReading): TagLink {
  if (reading.status === 'cancelled') {
    return { ...link, problem: undefined };
  }

  if (reading.status !== 'read') {
    return { ...link, problem: LINK_PROBLEM[reading.status] };
  }

  if (!link.firstTagId) {
    return { firstTagId: reading.tagId };
  }

  return reading.tagId === link.firstTagId ? { tagId: reading.tagId } : { problem: LINK_PROBLEM.different };
}

export type TagCheckIn = { isMatch: boolean; problem?: string; needsButton: boolean };

/** At check-in. Closing the sheet needs no comment, and a phone that can't read tags gets the button. */
export function getTagCheckIn(reading: TagReading, expectedTagId: string): TagCheckIn {
  switch (reading.status) {
    case 'read':
      return reading.tagId === expectedTagId
        ? { isMatch: true, needsButton: false }
        : { isMatch: false, needsButton: false, problem: 'That’s a different tag. Tap the one you saved for this checkpoint.' };
    case 'random':
      return { isMatch: false, needsButton: false, problem: 'That’s a card or a phone, not your tag.' };
    case 'cancelled':
      return { isMatch: false, needsButton: false };
    case 'timed-out':
    case 'busy':
      return { isMatch: false, needsButton: false, problem: LINK_PROBLEM[reading.status] };
    case 'failed':
      return {
        isMatch: false,
        needsButton: true,
        problem: 'Tags can’t be read right now. You can hold the button to check in instead.',
      };
  }
}

/** For the forms and the checkpoint's page, before the run. */
export const TAG_FALLBACK_NOTE = 'This phone can’t read tags, so here you’ll hold a button to check in instead.';
