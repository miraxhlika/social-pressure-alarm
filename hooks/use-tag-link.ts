import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { closeTagSheet, readTag } from '@/lib/checkpoint-tag';
import { type TagLink, applyTagTap } from '@/lib/checkpoint-tag-plan';
import { haptics } from '@/lib/haptics';

/** The NFC tag that clears the checkpoint, linked with two taps. */
export function useTagLink() {
  const [link, setLink] = useState<TagLink>({});
  const [isReading, setIsReading] = useState(false);

  useEffect(() => closeTagSheet, []);

  const load = useCallback((tagId: string | undefined) => setLink(tagId ? { tagId } : {}), []);

  return {
    isLinked: Boolean(link.tagId),
    isReading,
    link,
    load,
    clear: () => setLink({}),
    tap: async () => {
      if (isReading) {
        return;
      }

      haptics.medium();
      setIsReading(true);
      const isSecondTap = Boolean(link.firstTagId);
      const reading = await readTag({
        expectedTagId: link.firstTagId,
        matched: isSecondTap ? 'That’s it. Your tag works.' : 'Got it. Now tap it once more.',
        prompt: isSecondTap
          ? 'Take your iPhone away, then hold it on the same tag again.'
          : 'Hold the top of your iPhone on your tag.',
      });
      const nextLink = applyTagTap(link, reading);
      setIsReading(false);
      setLink(nextLink);

      if (nextLink.tagId) {
        haptics.success();
        AccessibilityInfo.announceForAccessibility('Tag linked.');
      } else if (nextLink.problem) {
        haptics.error();
      }
    },
  };
}
