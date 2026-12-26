import { normalizeChecklistItems, normalizeProof } from '../../../lib/checkpoint-completion.ts';
import { CHECKPOINT_TEMPLATES } from '../../../lib/checkpoint-templates.ts';
import { buildCheckpointActivityPayload } from '../../../lib/live-activity-plan.ts';
import type { Alarm } from '../../../types/alarm.ts';
import { LIVE_CARD_LEAD_SECONDS, buildLiveCardStart, type LiveCardAlarm } from './live-card.ts';

function assertEquals(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const FIRES_AT = Date.UTC(2026, 11, 28, 6, 0, 0);
const SWIFT_EPOCH = Date.UTC(2001, 0, 1);

/** As Postgres writes it. */
function makeRow(overrides: Partial<LiveCardAlarm> = {}): LiveCardAlarm {
  return {
    id: 'alarm-1',
    label: 'Wake up',
    scheduled_for: '2026-12-28T06:00:00+00:00',
    grace_period_seconds: 600,
    completion_method: 'scan',
    proof_code_type: 'qr',
    checklist_items: [],
    place_object: 'Hall mirror',
    use_case_type: 'wake_up',
    ...overrides,
  };
}

/** The same checkpoint as the app holds it. */
function toAppAlarm(row: LiveCardAlarm) {
  return {
    id: row.id,
    label: row.label,
    isActive: true,
    scheduledFor: new Date(row.scheduled_for).toISOString(),
    gracePeriodSeconds: row.grace_period_seconds,
    completionMethod: row.completion_method,
    proofCodeType: row.proof_code_type ?? undefined,
    ...normalizeProof(row.proof_method, row.proof_tag_id),
    checklistItems: normalizeChecklistItems(row.checklist_items),
    placeObject: row.place_object ?? undefined,
    useCaseType: row.use_case_type,
  } as Alarm;
}

Deno.test('the server card says exactly what the app’s own card says', () => {
  const proofs: Partial<LiveCardAlarm>[] = [
    { completion_method: 'confirm', proof_code_type: null },
    { completion_method: 'scan', proof_code_type: 'qr' },
    { completion_method: 'scan', proof_code_type: 'barcode' },
    { completion_method: 'scan', proof_code_type: null },
    { completion_method: 'confirm', proof_code_type: null, proof_method: 'confirm' },
    { completion_method: 'confirm', proof_code_type: null, proof_method: 'walk' },
    { completion_method: 'confirm', proof_code_type: null, proof_method: 'tag', proof_tag_id: `tag1:${'a1'.repeat(32)}` },
    { completion_method: 'confirm', proof_code_type: null, proof_method: 'tag', proof_tag_id: null },
    // An older app version changed a walk to a code.
    { completion_method: 'scan', proof_code_type: 'qr', proof_method: 'walk' },
  ];
  const checklists = [[], [{ id: 'a', label: 'Keys' }], [{ id: 'a', label: '  ' }], null];
  let compared = 0;

  for (const template of CHECKPOINT_TEMPLATES) {
    for (const proof of proofs) {
      for (const checklist_items of checklists) {
        for (const place_object of [null, '', ' Hall ', template.defaultPlace, 'wake UP']) {
          for (const label of ['Wake up', '  ', 'Ça va? 🙂']) {
            const row = makeRow({ ...proof, checklist_items, label, place_object, use_case_type: template.id });
            const app = buildCheckpointActivityPayload(toAppAlarm(row))!;
            const { attributes, 'content-state': state } = buildLiveCardStart(row, FIRES_AT).aps;
            assertEquals(
              {
                alarmId: attributes.alarmId,
                title: state.title,
                badgeKind: state.badgeKind,
                badgeLabel: state.badgeLabel,
                placeHint: state.placeHint,
                firesAtMs: state.firesAt * 1000 + SWIFT_EPOCH,
                deadlineMs: state.deadline * 1000 + SWIFT_EPOCH,
                ringingUrl: attributes.ringingURL,
              },
              app
            );
            compared += 1;
          }
        }
      }
    }
  }

  assertEquals(compared, CHECKPOINT_TEMPLATES.length * proofs.length * 4 * 5 * 3);
});

Deno.test('the payload has every field the Swift card needs, and no other', () => {
  const swift = Deno.readTextFileSync('modules/checkpoint-live-activity/ios/CheckpointActivityAttributes.swift');
  const [, state, attributes] = /struct ContentState[^{]*\{(.*?)\n  \}(.*)/s.exec(swift)!;
  const readFields = (source: string) => [...source.matchAll(/^\s*var (\w+):/gm)].map((match) => match[1]);
  const { aps } = buildLiveCardStart(makeRow(), FIRES_AT);

  assertEquals(Object.keys(aps['content-state']), readFields(state));
  assertEquals(Object.keys(aps.attributes), readFields(attributes));
  assertEquals(swift.includes(`struct ${aps['attributes-type']}: ActivityAttributes`), true);
});

Deno.test('the card starts close enough that it stays true without a redraw at the start', () => {
  const widget = Deno.readTextFileSync('targets/checkpoint-live-activity/CheckpointLiveActivityWidget.swift');
  const native = Deno.readTextFileSync('modules/checkpoint-live-activity/ios/CheckpointLiveActivityModule.swift');

  assertEquals(widget.includes('minimumStaleDelay: TimeInterval = 2 * 60'), true);
  assertEquals(native.includes('firesAt.timeIntervalSince(Date()) > 2 * 60 ? firesAt : deadline'), true);
  assertEquals(LIVE_CARD_LEAD_SECONDS < 2 * 60, true);
  // The job runs once a minute, so at least one run falls before the start.
  assertEquals(LIVE_CARD_LEAD_SECONDS > 60, true);
  assertEquals(buildLiveCardStart(makeRow(), FIRES_AT).aps['stale-date'], FIRES_AT / 1000 + 600);
});

Deno.test('the alert Apple requires is silent and true on both sides of the start', () => {
  const before = buildLiveCardStart(makeRow(), FIRES_AT - 60_000).aps;
  assertEquals(before.alert, { title: 'Wake up', body: 'Your checkpoint is about to open.' });
  assertEquals(before.timestamp, FIRES_AT / 1000 - 60);
  assertEquals(buildLiveCardStart(makeRow(), FIRES_AT).aps.alert.body, 'Your checkpoint is open.');
});

Deno.test('the longest names and places fit in the 4 KB Apple allows', () => {
  const long = '👩‍🚀'.repeat(500);
  const payload = JSON.stringify(buildLiveCardStart(makeRow({ label: long, place_object: `x${long}` }), FIRES_AT));
  assertEquals(new TextEncoder().encode(payload).length <= 4096, true);
});
