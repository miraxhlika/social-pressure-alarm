import { createAlarmOccurrenceKey } from '@/lib/alarm-schedule';
import { Alarm } from '@/types/alarm';

type Occurrence = Pick<Alarm, 'id' | 'scheduledFor'>;

let visible: { key: string } | null = null;

/** Called by the live screen while it is in front. Returns the cleanup. */
export function markRingingVisible(alarm: Occurrence) {
  const entry = { key: createAlarmOccurrenceKey(alarm.id, alarm.scheduledFor) };
  visible = entry;

  return () => {
    // A replacement screen may already have taken over.
    if (visible === entry) {
      visible = null;
    }
  };
}

export function isRingingVisible(alarm: Occurrence) {
  return visible?.key === createAlarmOccurrenceKey(alarm.id, alarm.scheduledFor);
}
