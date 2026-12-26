/** Clears and misses kept in full. Older ones live on only as `streakCarry`. */
export const MAX_HISTORY_ENTRIES = 400;
export const MAX_CHECKPOINT_PRESETS = 8;
export const MAX_CHECKLIST_ITEMS = 6;
export const MAX_CHECKLIST_ITEM_LENGTH = 60;
export const MAX_CHECKPOINT_NAME_LENGTH = 80;

export type AlarmOutcome = 'confirmed' | 'missed';
export type CompletionMethod = 'confirm' | 'scan';
/**
 * What a checkpoint without a code asks for. All three are saved with `completionMethod: 'confirm'`,
 * so an app version that knows only that can still check in. Use `getProof` to read the two together.
 * `confirm` is a choice someone made. Unset means the copy comes from before there was one.
 */
export type ProofMethod = 'confirm' | 'walk' | 'tag';
/** The ones a person can show they did. */
export type ShownProofMethod = Exclude<ProofMethod, 'confirm'>;
export type RepeatSchedule = 'once' | 'daily' | 'weekdays' | 'custom';
/** Day of week as returned by `Date#getDay()`: 0 = Sunday … 6 = Saturday. */
export type RepeatWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
/** `alarm` rings through silent mode until the check-in. `reminder` is a normal notification. */
export type CheckpointAttention = 'alarm' | 'reminder';
/** Minutes from a check-in until the app asks "Are you still up?". 0 is off. */
export type StillUpMinutes = 0 | 5 | 10 | 15;
/** `ring` is a real iOS alarm. The others are notifications. */
export type AlarmNotificationKind = 'primary' | 'urgency' | 'readiness' | 'ring';
export type AlarmProofCodeType = 'qr' | 'barcode';
export const NOTIFICATION_SOUND_IDS = ['default', 'terracotta-chime', 'sunrise-pulse', 'crisp-beacon'] as const;
/** `default` is the device notification sound; the others are bundled tones. */
export type NotificationSoundId = (typeof NOTIFICATION_SOUND_IDS)[number];
export type UseCaseType =
  | 'wake_up'
  | 'medication'
  | 'study_start'
  | 'deep_work'
  | 'leave_home'
  | 'workout'
  | 'custom';

export type AlarmSocialSettings = {
  circleId?: string;
  shareSuccesses: boolean;
  shareMisses: boolean;
};

export type AlarmEventSharePayload = {
  currentStreak: number;
  longestStreak: number;
  gracePeriodSeconds: number;
  timeToScanSeconds?: number;
  completionMethod?: CompletionMethod;
  /** Only when it was really done, so a check-in that fell back to a button has none. */
  proofMethod?: ShownProofMethod;
  checklistItemCount?: number;
  weeklyCompletionRate: number;
  weeklySuccesses: number;
  weeklyFailures: number;
};

export type ChecklistItem = {
  id: string;
  label: string;
};

export type AlarmEventRecord = {
  id: string;
  occurrenceKey: string;
  alarmId: string;
  alarmLabel: string;
  scheduledFor?: string;
  outcome: AlarmOutcome;
  resolvedAt: string;
  capturedAt: string;
  scheduleRevision: number;
  source: 'device';
  clientId?: string;
  idempotencyKey?: string;
  socialSettings?: AlarmSocialSettings;
  sharePayload: AlarmEventSharePayload;
};

export type QueuedAlarmEvent = AlarmEventRecord & {
  attempts: number;
  lastAttemptAt?: string;
  lastSyncError?: string;
};

export type FailureHistoryEntry = {
  alarmId: string;
  label: string;
  scheduledFor?: string;
  failedAt: string;
  /**
   * Set when a Grace Pass forgave this miss, on this phone before those were retired or on one with an
   * older version. A forgiven miss never counts.
   */
  gracedAt?: string;
  /** Exact occurrence started from this miss. Does not change historical scoring. */
  retryScheduledFor?: string;
  /** When the person says they did it, after the window closed. Still a miss everywhere. */
  doneLateAt?: string;
  /** When `doneLateAt` was last set or removed. The newest change wins across phones. */
  lateLoggedAt?: string;
  /** When the person ended the alarm without checking in. Kept on this phone only. */
  emergencyStoppedAt?: string;
};

export type SuccessHistoryEntry = {
  alarmId: string;
  label: string;
  scheduledFor?: string;
  confirmedAt: string;
  timeToScanSeconds: number;
  gracePeriodSeconds: number;
  completionMethod?: CompletionMethod;
  /** Only when it was really done, so a check-in that fell back to a button has none. */
  proofMethod?: ShownProofMethod;
};

/** A checkpoint's streak as of its last attempt that no longer fits in saved history. */
export type StreakCarry = {
  current: number;
  longest: number;
  /** Occurrence time of that attempt. Anything up to here is already counted. */
  through: string;
};

export type CheckpointPreset = {
  id: string;
  label: string;
  expectedQrPayload: string;
  createdAt: string;
  lastUsedAt: string;
};

export type AlarmDefinition = {
  id: string;
  clientId?: string;
  hour: number;
  minute: number;
  label: string;
  useCaseType: UseCaseType;
  placeObject?: string;
  notes?: string;
  completionMethod: CompletionMethod;
  /** Empty when `completionMethod` is `confirm`. */
  expectedQrPayload: string;
  proofCodeType?: AlarmProofCodeType;
  proofMethod?: ProofMethod;
  /** A hash of the NFC tag to tap, never its own number. Only with `proofMethod: 'tag'`. */
  proofTagId?: string;
  checklistItems?: ChecklistItem[];
  /** Per-checkpoint tone. Unset means the global Soundscape preference. */
  soundId?: NotificationSoundId;
  /** What the person chose. Unset means `reminder`, as for every checkpoint made before the choice existed. */
  attention?: CheckpointAttention;
  /** Unset is off too, but means nobody chose here, so a choice made on another phone stays. */
  stillUpMinutes?: StillUpMinutes;
  repeatSchedule: RepeatSchedule;
  /** Chosen days when `repeatSchedule` is `custom`; ignored otherwise. */
  repeatDays?: RepeatWeekday[];
  timezone: string;
  scheduleRevision: number;
  gracePeriodSeconds: number;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
  scheduledFor?: string;
  socialSettings?: AlarmSocialSettings;
  lastOutcome?: AlarmOutcome;
};

export type AlarmNotificationRegistration = {
  identifier: string;
  kind: AlarmNotificationKind;
  triggerSignature: string;
  /** On the first ring only. Later runs that need a dated reminder instead of an alarm. */
  fallbackDates?: string[];
  weekday?: number;
};

export type AlarmRuntimeMetadata = {
  isPracticeRun?: boolean;
  notificationRegistrations?: AlarmNotificationRegistration[];
  /** Legacy identifiers retained until the runtime store has been migrated. */
  notificationIds?: string[];
  scheduledFor?: string;
  notificationStrategyKey?: string;
};

export type Alarm = AlarmDefinition & AlarmRuntimeMetadata;

export type AlarmStore = {
  alarms: Alarm[];
  lifetimeAlarmCreations: number;
  /** The longest run going right now on any one checkpoint. Not shown; kept for older versions. */
  currentStreak: number;
  /** The best run any one checkpoint has ever had. */
  longestStreak: number;
  failureHistory: FailureHistoryEntry[];
  successHistory: SuccessHistoryEntry[];
  /** Per checkpoint id. Missing until history first overflows. */
  streakCarry?: Record<string, StreakCarry>;
  checkpointPresets: CheckpointPreset[];
  /** Banked Grace Passes (0 or 1). Retired, and kept as they were for older versions. See lib/grace-pass-sync.ts. */
  gracePasses: number;
  /** When the currently banked Grace Pass was earned. */
  gracePassEarnedAt?: string;
};
