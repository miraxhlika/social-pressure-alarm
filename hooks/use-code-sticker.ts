import { useState } from 'react';

import { printSticker, shareSticker } from '@/lib/code-sticker';
import { haptics } from '@/lib/haptics';
import { useAppDialog } from '@/providers/app-dialog-provider';

/** Prints or shares a code made here. */
export function useCodeSticker(payload: string, label: string) {
  const { alert } = useAppDialog();
  const [isPreparing, setIsPreparing] = useState(false);

  const prepare = async (action: 'print' | 'share') => {
    setIsPreparing(true);

    await (action === 'print' ? printSticker : shareSticker)(payload.trim(), label).catch(() => {
      haptics.error();
      void alert({
        title: action === 'print' ? 'Couldn’t print' : 'Couldn’t share',
        description: 'The sticker could not be prepared. Your code is still linked to this checkpoint.',
        tone: 'warning',
      });
    });
    setIsPreparing(false);
  };

  return { isPreparing, label, prepare };
}
