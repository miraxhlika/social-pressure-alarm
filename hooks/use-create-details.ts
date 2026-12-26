import { useCallback, useState } from 'react';

import { createChecklistItemId } from '@/lib/checkpoint-completion';
import type { NotificationSoundId } from '@/lib/notification-sounds';
import {
  MAX_CHECKLIST_ITEMS,
  MAX_CHECKLIST_ITEM_LENGTH,
  type ChecklistItem,
  type UseCaseType,
} from '@/types/alarm';

type SavedDetails = {
  checklistItems: ChecklistItem[];
  label: string;
  notes: string;
  /** Null until someone enters a place of their own. */
  place: string | null;
  soundId: NotificationSoundId | undefined;
  useCaseType: UseCaseType;
};

/** What the checkpoint is: its name, category, place, notes, checklist and sound. */
export function useCreateDetails(clearLabelError: () => void) {
  const [label, setLabel] = useState('');
  // Let iOS own the composing text. Remount only when hydration or a template replaces the name.
  const [nameRevision, setNameRevision] = useState(0);
  // The form starts over with what was loaded, already open where it should be.
  const [loadRevision, setLoadRevision] = useState(0);
  const [useCaseType, setUseCaseType] = useState<UseCaseType>('custom');
  const [enteredPlace, setEnteredPlace] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>([]);
  const [soundId, setSoundId] = useState<NotificationSoundId | undefined>(undefined);

  const replaceName = useCallback((name: string) => {
    setNameRevision((revision) => revision + 1);
    setLabel(name);
  }, []);

  const load = useCallback(
    (saved: SavedDetails) => {
      setLoadRevision((revision) => revision + 1);
      setUseCaseType(saved.useCaseType);
      replaceName(saved.label);
      setEnteredPlace(saved.place);
      setNotes(saved.notes);
      setChecklistItems(saved.checklistItems);
      setSoundId(saved.soundId);
    },
    [replaceName]
  );

  return {
    checklistItems,
    enteredPlace,
    label,
    loadRevision,
    nameRevision,
    notes,
    soundId,
    useCaseType,
    load,
    replaceName,
    setEnteredPlace,
    setNotes,
    setSoundId,
    setUseCaseType,
    changeLabel: (nextLabel: string) => {
      setLabel(nextLabel);
      clearLabelError();
    },
    /** False when it was not added: empty, already in the list, or the list is full. */
    addChecklistItem: (rawLabel: string) => {
      const nextLabel = rawLabel.trim().slice(0, MAX_CHECKLIST_ITEM_LENGTH);
      const isDuplicate = checklistItems.some(
        (item) => item.label.toLocaleLowerCase() === nextLabel.toLocaleLowerCase()
      );

      if (!nextLabel || isDuplicate || checklistItems.length >= MAX_CHECKLIST_ITEMS) {
        return false;
      }

      setChecklistItems([...checklistItems, { id: createChecklistItemId(), label: nextLabel }]);
      return true;
    },
    moveChecklistItemUp: (itemId: string) => {
      setChecklistItems((currentItems) => {
        const index = currentItems.findIndex((item) => item.id === itemId);

        if (index <= 0) {
          return currentItems;
        }

        const nextItems = [...currentItems];
        [nextItems[index - 1], nextItems[index]] = [nextItems[index], nextItems[index - 1]];
        return nextItems;
      });
    },
    removeChecklistItem: (itemId: string) => {
      setChecklistItems((currentItems) => currentItems.filter((item) => item.id !== itemId));
    },
  };
}

export type CreateDetails = ReturnType<typeof useCreateDetails>;
