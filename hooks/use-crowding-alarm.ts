import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { formatAlarmRuntimeTime } from '@/lib/alarms';
import { describeCrowding, getRingingCheckpoints } from '@/lib/attention-choice-plan';
import { findCrowdingAlarm } from '@/lib/ring-spacing-plan';
import type { Alarm, CheckpointAttention } from '@/types/alarm';

type Start = Parameters<typeof findCrowdingAlarm>[0];

/** The alarm that `start` is too close to, and the words for it. For a last look when saving too. */
export function readCrowding(start: Start, alarms: readonly Alarm[], access: Parameters<typeof getRingingCheckpoints>[1]) {
  const other = findCrowdingAlarm(start, getRingingCheckpoints(alarms, access));
  return other ? { id: other.id, reason: describeCrowding(other.label, formatAlarmRuntimeTime(other)) } : null;
}

/**
 * For a form: a time too close to another alarm can only be a reminder. What the person chose is
 * left alone, so it comes back by itself once the time is free.
 */
export function useCrowdingAlarm({
  alarms,
  chosen,
  isShown = true,
  start,
}: {
  alarms: readonly Alarm[];
  chosen: CheckpointAttention;
  isShown?: boolean;
  start: Start;
}) {
  const { access } = useAlarmAttention();
  const crowding = readCrowding(start, alarms, access);
  const reason = crowding?.reason ?? '';
  // Keeps its words while the note slides away.
  const [noteText, setNoteText] = useState(reason);
  if (reason && reason !== noteText) setNoteText(reason);

  // Only said when it changes what was chosen, and once for each alarm in the way.
  const announcedId = isShown && chosen === 'alarm' ? crowding?.id : undefined;
  const lastAnnouncedId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (announcedId === lastAnnouncedId.current) return;
    lastAnnouncedId.current = announcedId;
    // In line, because the sheet that set the time is still closing.
    if (announcedId) AccessibilityInfo.announceForAccessibilityWithOptions(reason, { queue: true });
  }, [announcedId, reason]);

  return {
    attention: crowding ? ('reminder' as const) : chosen,
    isCrowded: Boolean(crowding),
    noteText,
    /** Empty while an alarm is possible. */
    reason,
  };
}
