import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

import { TAG_ID_PREFIX, normalizeTagId, type TagReading } from '@/lib/checkpoint-tag-plan';
import { readTagStandIn, type TagStandIn } from '@/lib/proof-stand-in';

/**
 * Bridge to the NFC reader. iOS shows its own sheet, the tag's number is hashed before it gets here,
 * and nothing is ever written to a tag. iPhone only.
 */

type CheckpointTagNativeModule = {
  isAvailable(): boolean;
  read(options: {
    prompt: string;
    matched: string;
    different: string;
    random: string;
    several: string;
    expectedTagId?: string;
  }): Promise<{ status: string; tagId?: string }>;
  cancel(): Promise<void>;
};

const nativeModule =
  Platform.OS === 'ios' ? requireOptionalNativeModule<CheckpointTagNativeModule>('CheckpointTag') : null;

export function isTagReaderAvailable() {
  return readTagStandIn() !== null || (nativeModule?.isAvailable() ?? false);
}

/**
 * Opens the sheet for one tap. `expectedTagId` lets the sheet itself say when it's a different tag.
 * Never fails: every way it can end is a reading.
 */
export async function readTag({
  expectedTagId,
  matched,
  prompt,
}: {
  expectedTagId?: string;
  matched: string;
  prompt: string;
}): Promise<TagReading> {
  const standIn = readTagStandIn();

  if (standIn) {
    return readStandIn(standIn, expectedTagId);
  }

  if (!nativeModule) {
    return { status: 'failed' };
  }

  try {
    const { status, tagId } = await nativeModule.read({
      prompt,
      matched,
      different: 'That’s a different tag.',
      random: 'This one can’t be used. Try a plain NFC tag.',
      several: 'More than one tag here. Hold your iPhone over just one.',
      expectedTagId,
    });

    if (status === 'read') {
      const id = normalizeTagId(tagId);
      return id ? { status, tagId: id } : { status: 'failed' };
    }

    return status === 'random' || status === 'cancelled' || status === 'timed-out' || status === 'busy'
      ? { status }
      : { status: 'failed' };
  } catch {
    return { status: 'failed' };
  }
}

/** Closes the sheet, for when the screen behind it goes away. */
export function closeTagSheet() {
  void nativeModule?.cancel().catch(() => null);
}

let standInTaps = 0;

async function readStandIn(standIn: TagStandIn, expectedTagId?: string): Promise<TagReading> {
  await new Promise((resolve) => setTimeout(resolve, 900));

  switch (standIn) {
    case 'matches':
      return { status: 'read', tagId: expectedTagId ?? `${TAG_ID_PREFIX}${'a1'.repeat(32)}` };
    case 'different':
      standInTaps += 1;
      return { status: 'read', tagId: `${TAG_ID_PREFIX}${standInTaps.toString(16).padStart(64, '0')}` };
    default:
      return { status: standIn };
  }
}
