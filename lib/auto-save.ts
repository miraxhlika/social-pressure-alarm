/**
 * Saves a group of settings as soon as one of them changes. No React Native
 * imports so Deno can test it.
 */

type AutoSaveHandlers<T> = {
  /** Nothing newer was waiting, so the switches are back at what is really saved. */
  onFail: (error: unknown) => void;
  save: (next: T, previous: T) => Promise<unknown>;
};

function isSame<T extends object>(left: T, right: T) {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]) as Set<keyof T>;
  return [...keys].every((key) => left[key] === right[key]);
}

/** One save runs at a time, so quick taps can't overtake each other and the last one always wins. */
export function createAutoSave<T extends object>({
  initial,
  onShow,
  ...firstHandlers
}: AutoSaveHandlers<T> & {
  initial: T;
  /** What the switches should show now. */
  onShow: (value: T) => void;
}) {
  let handlers: AutoSaveHandlers<T> = firstHandlers;
  let saved = initial;
  let shown = initial;
  let isSaving = false;
  let changes = 0;
  // Goes up when somebody else's settings replace these while a save is still on its way.
  let owner = 0;

  const show = (value: T) => {
    shown = value;
    onShow(value);
  };

  const saveUntilDone = async () => {
    if (isSaving) return;
    isSaving = true;

    while (!isSame(shown, saved)) {
      const next = shown;
      const startedBy = owner;

      try {
        await handlers.save(next, saved);
        if (owner === startedBy) saved = next;
      } catch (error) {
        // Something newer is waiting. It holds this change too, so it gets its own try.
        if (owner !== startedBy || shown !== next) continue;
        show(saved);
        handlers.onFail(error);
      }
    }

    isSaving = false;
  };

  return {
    change: (change: Partial<T>) => {
      changes += 1;
      show({ ...shown, ...change });
      return saveUntilDone();
    },
    /**
     * Call it before reading, and what it returns with what was read. Anything changed in the
     * meantime is newer and stays, unless the settings belong to someone else.
     */
    beginLoad: () => {
      const changesBefore = changes;

      return (stored: T, { isSomeoneElse = false }: { isSomeoneElse?: boolean } = {}) => {
        if ((isSaving || changes !== changesBefore) && !isSomeoneElse) return;
        if (isSomeoneElse) owner += 1;
        saved = stored;
        show(stored);
      };
    },
    /** A screen makes new ones each time it draws. The next save uses the latest. */
    setHandlers: (next: AutoSaveHandlers<T>) => {
      handlers = next;
    },
  };
}
