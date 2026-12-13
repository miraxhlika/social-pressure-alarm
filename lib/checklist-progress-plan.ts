import type { Alarm } from '../types/alarm';
import { createAlarmOccurrenceKey } from './alarm-schedule';

/** Ticked item ids per run, so a run that is reopened after a snooze keeps its ticks. */
export type ChecklistProgressStore = Record<string, { itemIds: string[]; expiresAt: number }>;

export type ChecklistRun = Pick<Alarm, 'id' | 'scheduledFor' | 'gracePeriodSeconds' | 'checklistItems'>;

export function parseChecklistProgress(value: string | null): ChecklistProgressStore {
  let parsed: unknown;

  try {
    parsed = value ? JSON.parse(value) : null;
  } catch {
    return {};
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(parsed as Record<string, { itemIds?: unknown; expiresAt?: unknown } | null>).flatMap(
      ([runKey, record]) =>
        Array.isArray(record?.itemIds) && typeof record.expiresAt === 'number'
          ? [
              [
                runKey,
                {
                  itemIds: record.itemIds.filter((itemId): itemId is string => typeof itemId === 'string'),
                  expiresAt: record.expiresAt,
                },
              ],
            ]
          : []
    )
  );
}

/** Ticks belong to one run: the next day's run starts empty, and so does a rescheduled one. */
export function getCheckedItemIds(store: ChecklistProgressStore, run: ChecklistRun) {
  const savedItemIds = store[createAlarmOccurrenceKey(run.id, run.scheduledFor)]?.itemIds ?? [];
  // The checklist can be edited while the run is snoozed.
  const currentItemIds = new Set(run.checklistItems?.map((item) => item.id));
  return savedItemIds.filter((itemId) => currentItemIds.has(itemId));
}

/** Save this run's ticks and forget runs whose window has closed. */
export function withCheckedItemIds(
  store: ChecklistProgressStore,
  run: ChecklistRun,
  itemIds: string[],
  now = Date.now()
): ChecklistProgressStore {
  const scheduledAt = run.scheduledFor ? new Date(run.scheduledFor).getTime() : NaN;

  return {
    ...Object.fromEntries(Object.entries(store).filter(([, record]) => record.expiresAt > now)),
    [createAlarmOccurrenceKey(run.id, run.scheduledFor)]: {
      itemIds,
      expiresAt: (Number.isNaN(scheduledAt) ? now : scheduledAt) + run.gracePeriodSeconds * 1000,
    },
  };
}
