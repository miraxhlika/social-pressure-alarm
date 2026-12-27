import { useLayoutEffect, useState } from 'react';

import { createAutoSave } from '@/lib/auto-save';

/** Settings without a Save button. They show the new value at once, and go back if it couldn't be saved. */
export function useAutoSave<T extends object>({
  initial,
  onFail,
  save,
}: {
  initial: T;
  onFail: (error: unknown) => void;
  save: (next: T, previous: T) => Promise<unknown>;
}) {
  const [value, setValue] = useState(initial);
  // Never replaced, so a save that is on its way keeps its place.
  const [{ beginLoad, change, setHandlers }] = useState(() => createAutoSave<T>({ initial, onFail, onShow: setValue, save }));

  useLayoutEffect(() => {
    setHandlers({ onFail, save });
  }, [onFail, save, setHandlers]);

  return { beginLoad, change, value };
}
