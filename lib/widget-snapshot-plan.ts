import type { AlarmStore, CompletionMethod } from '../types/alarm';
import { getCountedMisses } from './alarm-history';
import { getEnteredPlace } from './checkpoint-templates';

/**
 * Pure planning for the Home Screen and Lock Screen widgets: the compact JSON
 * the app writes to the shared App Group `UserDefaults`, which the WidgetKit
 * extension decodes. No React Native imports so Deno can test it.
 *
 * Keep the keys in sync with `WidgetSnapshot` in
 * targets/checkpoint-live-activity/CheckpointWidgetSnapshot.swift.
 * `lib/widget-snapshot-plan.test.ts` fails if they drift.
 */

/** Must match app.json, the widget target's entitlements, and the Swift reader. */
export const WIDGET_APP_GROUP_ID = 'group.com.miraxhlika.socialpressurealarm';
/** `UserDefaults` key the widget extension reads. Bump the suffix on breaking changes. */
export const WIDGET_SNAPSHOT_STORAGE_KEY = 'checkpoint-widget-snapshot-v1';
export const WIDGET_SNAPSHOT_SCHEMA_VERSION = 1;
/** Checkpoints after the next one, so the widget can roll forward without the app. */
export const MAX_WIDGET_LATER_CHECKPOINTS = 3;
const MAX_WIDGET_TEXT_LENGTH = 80;

export type WidgetCheckpoint = {
  id: string;
  label: string;
  scheduledForISO: string;
  /** `scheduledForISO` + grace period. The widget shows "Check in now" until then. */
  deadlineISO: string;
  completionMethod: CompletionMethod;
  placeObject: string | null;
};

export type WidgetSnapshot = {
  schemaVersion: number;
  nextAlarmId: string | null;
  nextAlarmLabel: string | null;
  nextScheduledForISO: string | null;
  nextDeadlineISO: string | null;
  completionMethod: CompletionMethod | null;
  placeObject: string | null;
  currentStreak: number;
  todayClearedCount: number;
  todayTotalCount: number;
  /** Local day (`YYYY-MM-DD`) the today counts belong to. The widget resets them after midnight. */
  todayKey: string;
  updatedAtISO: string;
  laterCheckpoints: WidgetCheckpoint[];
};

type SnapshotStore = Pick<AlarmStore, 'alarms' | 'currentStreak' | 'successHistory' | 'failureHistory'>;

function clampText(value: string) {
  const trimmed = value.trim();
  return trimmed.length > MAX_WIDGET_TEXT_LENGTH ? `${trimmed.slice(0, MAX_WIDGET_TEXT_LENGTH - 1)}…` : trimmed;
}

function toTimestamp(value: string | undefined) {
  if (!value) {
    return null;
  }

  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

/** Device-local calendar day, e.g. `2026-11-30`. */
export function getLocalDayKey(timestamp: number) {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Active checkpoints that are ringing or still ahead, earliest first. A
 * checkpoint stays listed until its grace window closes.
 */
export function getWidgetCheckpoints(alarms: SnapshotStore['alarms'], now: number): WidgetCheckpoint[] {
  return alarms
    .flatMap((alarm) => {
      const firesAtMs = alarm.isActive ? toTimestamp(alarm.scheduledFor) : null;

      if (firesAtMs === null) {
        return [];
      }

      const deadlineMs = firesAtMs + Math.max(0, alarm.gracePeriodSeconds) * 1000;

      if (deadlineMs < now) {
        return [];
      }

      const placeObject = clampText(getEnteredPlace(alarm));

      return [
        {
          firesAtMs,
          checkpoint: {
            id: alarm.id,
            label: clampText(alarm.label) || 'Checkpoint',
            scheduledForISO: new Date(firesAtMs).toISOString(),
            deadlineISO: new Date(deadlineMs).toISOString(),
            completionMethod: alarm.completionMethod,
            placeObject: placeObject || null,
          } satisfies WidgetCheckpoint,
        },
      ];
    })
    .sort((left, right) => left.firesAtMs - right.firesAtMs || left.checkpoint.id.localeCompare(right.checkpoint.id))
    .map((entry) => entry.checkpoint);
}

/**
 * Today's progress: clears and misses already logged today, plus active
 * checkpoints still scheduled today. Recurring checkpoints advance past today
 * once resolved, and one-time checkpoints go inactive, so nothing is counted twice.
 */
export function getTodayWidgetProgress(store: SnapshotStore, now: number) {
  const todayKey = getLocalDayKey(now);
  const isToday = (timestamp: string) => {
    const value = toTimestamp(timestamp);
    return value !== null && getLocalDayKey(value) === todayKey;
  };

  // Same occurrence rule as lib/alarm-history.ts: the scheduled slot, else when it resolved.
  const clearedCount = store.successHistory.filter((entry) =>
    isToday(entry.scheduledFor && toTimestamp(entry.scheduledFor) !== null ? entry.scheduledFor : entry.confirmedAt)
  ).length;
  const missedCount = getCountedMisses(store.failureHistory).filter((entry) =>
    isToday(entry.scheduledFor && toTimestamp(entry.scheduledFor) !== null ? entry.scheduledFor : entry.failedAt)
  ).length;
  const pendingCount = store.alarms.filter(
    (alarm) => alarm.isActive && alarm.scheduledFor !== undefined && isToday(alarm.scheduledFor)
  ).length;

  return {
    todayKey,
    todayClearedCount: clearedCount,
    todayTotalCount: clearedCount + missedCount + pendingCount,
  };
}

export function buildWidgetSnapshot(store: SnapshotStore, now = Date.now()): WidgetSnapshot {
  const [next, ...later] = getWidgetCheckpoints(store.alarms, now);
  const today = getTodayWidgetProgress(store, now);

  return {
    schemaVersion: WIDGET_SNAPSHOT_SCHEMA_VERSION,
    nextAlarmId: next?.id ?? null,
    nextAlarmLabel: next?.label ?? null,
    nextScheduledForISO: next?.scheduledForISO ?? null,
    nextDeadlineISO: next?.deadlineISO ?? null,
    completionMethod: next?.completionMethod ?? null,
    placeObject: next?.placeObject ?? null,
    currentStreak: Math.max(0, Math.trunc(store.currentStreak) || 0),
    todayClearedCount: today.todayClearedCount,
    todayTotalCount: today.todayTotalCount,
    todayKey: today.todayKey,
    updatedAtISO: new Date(now).toISOString(),
    laterCheckpoints: later.slice(0, MAX_WIDGET_LATER_CHECKPOINTS),
  };
}

/** JSON with a fixed key order, so equal snapshots serialize to equal strings. */
export function serializeWidgetSnapshot(snapshot: WidgetSnapshot) {
  return JSON.stringify({
    schemaVersion: snapshot.schemaVersion,
    nextAlarmId: snapshot.nextAlarmId,
    nextAlarmLabel: snapshot.nextAlarmLabel,
    nextScheduledForISO: snapshot.nextScheduledForISO,
    nextDeadlineISO: snapshot.nextDeadlineISO,
    completionMethod: snapshot.completionMethod,
    placeObject: snapshot.placeObject,
    currentStreak: snapshot.currentStreak,
    todayClearedCount: snapshot.todayClearedCount,
    todayTotalCount: snapshot.todayTotalCount,
    todayKey: snapshot.todayKey,
    updatedAtISO: snapshot.updatedAtISO,
    laterCheckpoints: snapshot.laterCheckpoints.map((checkpoint) => ({
      id: checkpoint.id,
      label: checkpoint.label,
      scheduledForISO: checkpoint.scheduledForISO,
      deadlineISO: checkpoint.deadlineISO,
      completionMethod: checkpoint.completionMethod,
      placeObject: checkpoint.placeObject,
    })),
  });
}

/**
 * Identity of a snapshot ignoring `updatedAtISO`, so an unchanged store
 * doesn't spend a WidgetKit timeline reload.
 */
export function getWidgetSnapshotKey(snapshot: WidgetSnapshot) {
  return serializeWidgetSnapshot({ ...snapshot, updatedAtISO: '' });
}

/** Where tapping the widget goes. Mirrors `CheckpointWidgetLinks` in Swift. */
export function buildWidgetDeepLink(alarmId: string | null, scheme = 'socialpressurealarm') {
  return alarmId ? `${scheme}://checkpoint/${encodeURIComponent(alarmId)}` : `${scheme}://`;
}
