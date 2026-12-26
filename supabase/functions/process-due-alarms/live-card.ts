/**
 * What Apple needs to put the Lock Screen card up. The card has to say the same as one the
 * app starts, but functions can't import from `lib/`, so the rules of `lib/live-activity-plan.ts`
 * are repeated here. `live-card.test.ts` compares the two for every kind of checkpoint.
 */

/** A row of `user_alarms`, as far as the card needs it. */
export type LiveCardAlarm = {
  id: string;
  label: string;
  scheduled_for: string;
  grace_period_seconds: number;
  completion_method?: string | null;
  proof_code_type?: string | null;
  proof_method?: string | null;
  proof_tag_id?: string | null;
  checklist_items?: unknown;
  place_object?: string | null;
  use_case_type?: string | null;
};

/**
 * A little under two minutes. The card then goes up at the last run of the minute job before
 * the checkpoint, so its alert doesn't light up a bedroom long before a wake-up. It also has to
 * stay under `minimumStaleDelay` in CheckpointLiveActivityWidget.swift: closer than that, the card
 * uses the layout that stays true once the checkpoint opens, and nothing has to redraw it.
 */
export const LIVE_CARD_LEAD_SECONDS = 110;
const APP_SCHEME = 'socialpressurealarm';
/** Apple refuses more than 4 KB. The card shows one line of each anyway. */
const MAX_TEXT_LENGTH = 200;
/** Same as in `lib/checkpoint-steps-plan.ts`. */
const STEPS_TO_WALK = 30;
/** Swift reads a date without a format as seconds since 2001, and Apple allows no other. */
const SWIFT_REFERENCE_DATE_SECONDS = Date.UTC(2001, 0, 1) / 1000;

/** The example places that setup used to save. See `getEnteredPlace`. */
const EXAMPLE_PLACES: Record<string, string> = {
  wake_up: 'Bathroom sink',
  medication: 'Medicine cabinet',
  study_start: 'Desk',
  deep_work: 'Workstation',
  leave_home: 'Front door',
  workout: 'Gym bag',
};

function shorten(text: string) {
  return [...text].slice(0, MAX_TEXT_LENGTH).join('');
}

function hasChecklist(items: unknown) {
  return Array.isArray(items) && items.some((item) => typeof item?.label === 'string' && item.label.trim());
}

/** Same as `getProof(alarm) === 'tag'`. A code always wins. */
function hasTag(alarm: LiveCardAlarm) {
  return alarm.completion_method === 'confirm' && alarm.proof_method === 'tag' && Boolean(alarm.proof_tag_id);
}

/** Same as `getCheckpointActivityBadge`. */
export function getLiveCardBadge(alarm: LiveCardAlarm) {
  const isChecklist = hasChecklist(alarm.checklist_items);
  const suffix = isChecklist ? ' and checklist' : '';

  // Walking or reaching a tag takes getting up, so the list never hides it. A code always wins.
  if (alarm.completion_method !== 'scan' && alarm.proof_method === 'walk') {
    return { kind: 'confirm', label: `Walk ${STEPS_TO_WALK} steps${suffix}` };
  }

  if (hasTag(alarm)) {
    return { kind: 'confirm', label: `Tap your tag${suffix}` };
  }

  if (isChecklist) {
    return { kind: 'checklist', label: 'Checklist' };
  }

  if (alarm.completion_method === 'scan') {
    return { kind: 'scan', label: alarm.proof_code_type === 'barcode' ? 'Barcode Scan' : 'QR Scan' };
  }

  // Without a tag to compare with, the app falls back to its button.
  return { kind: 'confirm', label: 'Open to check in' };
}

/** Same as `getEnteredPlace`: only a place the person typed. */
function getPlace(alarm: LiveCardAlarm) {
  const place = alarm.place_object?.trim() ?? '';
  const isOwnName = place.toLocaleLowerCase() === alarm.label.trim().toLocaleLowerCase();
  const isUnusedExample =
    alarm.completion_method === 'confirm' &&
    !hasTag(alarm) &&
    place === (EXAMPLE_PLACES[alarm.use_case_type ?? ''] ?? '');

  return isOwnName || isUnusedExample ? '' : place;
}

export function getLiveCardWindow(alarm: LiveCardAlarm) {
  const firesAtMs = Date.parse(alarm.scheduled_for);
  return { firesAtMs, deadlineMs: firesAtMs + Math.max(0, alarm.grace_period_seconds) * 1000 };
}

/** Field names and dates have to match CheckpointActivityAttributes.swift, or iOS shows nothing. */
export function buildLiveCardStart(alarm: LiveCardAlarm, now = Date.now()) {
  const { firesAtMs, deadlineMs } = getLiveCardWindow(alarm);
  const badge = getLiveCardBadge(alarm);
  const title = shorten(alarm.label.trim() || 'Checkpoint');

  return {
    aps: {
      timestamp: Math.floor(now / 1000),
      event: 'start',
      'attributes-type': 'CheckpointActivityAttributes',
      attributes: {
        alarmId: alarm.id,
        ringingURL: `${APP_SCHEME}://ringing?alarmId=${encodeURIComponent(alarm.id)}`,
      },
      'content-state': {
        title,
        badgeKind: badge.kind,
        badgeLabel: badge.label,
        placeHint: shorten(getPlace(alarm)),
        firesAt: firesAtMs / 1000 - SWIFT_REFERENCE_DATE_SECONDS,
        deadline: deadlineMs / 1000 - SWIFT_REFERENCE_DATE_SECONDS,
      },
      // The one redraw iOS gives us. Until then nothing on the card goes out of date.
      'stale-date': Math.floor(deadlineMs / 1000),
      'relevance-score': 100,
      // Apple requires an alert. Without a sound, because the alarm or reminder brings its own.
      alert: {
        title,
        body: now < firesAtMs ? 'Your checkpoint is about to open.' : 'Your checkpoint is open.',
      },
    },
  };
}
