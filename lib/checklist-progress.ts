import {
  ChecklistRun,
  getCheckedItemIds,
  parseChecklistProgress,
  withCheckedItemIds,
} from '@/lib/checklist-progress-plan';
import { readScopedStorageValue, writeScopedStorageValue } from '@/lib/storage';

const CHECKLIST_PROGRESS_STORAGE_KEY = 'social-pressure-alarm/checklist-progress';

/** Quick taps save one after another, so an older set of ticks cannot land last. */
let pendingSave: Promise<void> = Promise.resolve();

async function readChecklistProgress() {
  const { value } = await readScopedStorageValue(CHECKLIST_PROGRESS_STORAGE_KEY);
  return parseChecklistProgress(value);
}

export async function readCheckedItemIds(run: ChecklistRun) {
  await pendingSave;
  return getCheckedItemIds(await readChecklistProgress(), run);
}

export function saveCheckedItemIds(run: ChecklistRun, itemIds: string[]) {
  pendingSave = pendingSave
    .then(async () => {
      const nextStore = withCheckedItemIds(await readChecklistProgress(), run, itemIds);
      await writeScopedStorageValue(CHECKLIST_PROGRESS_STORAGE_KEY, JSON.stringify(nextStore));
    })
    // Losing the ticks is better than blocking the check-in.
    .catch(() => undefined);

  return pendingSave;
}
