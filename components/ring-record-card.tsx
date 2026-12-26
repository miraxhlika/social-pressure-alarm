import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { AppCard } from '@/components/ui/app-card';
import { Plot, type PlotStatus } from '@/components/ui/plot';
import { Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';
import { readRings } from '@/lib/ring-record';
import {
  RING_SUMMARY_DAYS,
  type Ring,
  describeRefusal,
  isLateRing,
  summarizeRings,
} from '@/lib/ring-record-plan';
import type { Alarm } from '@/types/alarm';

/** The newest marks, so the row stays small enough to take in at once. */
const MAX_MARKS = 30;
const ROWS_BEFORE_MORE = 3;

function getRingStatus(ring: Ring): PlotStatus {
  if (ring.outcome === 'confirmed') {
    return isLateRing(ring) ? 'live' : 'cleared';
  }

  return ring.outcome === 'refused' ? 'missed' : 'idle';
}

function describeRing(ring: Ring) {
  if (ring.outcome === 'confirmed') {
    return `Stopped ${Math.round((ring.secondsAfterDue ?? 0) / 60)} min after it was due`;
  }

  return ring.outcome === 'refused' ? describeRefusal(ring.reason ?? '') : 'Not confirmed';
}

function formatRingTime(ms: number) {
  const date = new Date(ms);
  const day = date.toLocaleDateString([], { day: 'numeric', month: 'short', weekday: 'short' });
  return `${day}, ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

/** How many of the alarms that came due are known to have rung. Nothing for people without alarms. */
export function RingRecordCard({ alarms }: { alarms: readonly Alarm[] }) {
  const router = useRouter();
  const colors = getAppColors(useColorScheme());
  const { getShown } = useAlarmAttention();
  const [record, setRecord] = useState<{ rings: Ring[]; readAtMs: number } | null>(null);
  const [showsAll, setShowsAll] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let isCurrent = true;

      void readRings()
        .then((rings) => {
          if (isCurrent) {
            setRecord({ rings, readAtMs: Date.now() });
          }
        })
        .catch(() => null);

      return () => {
        isCurrent = false;
      };
    }, [])
  );

  if (!record) {
    return null;
  }

  const { isCapped, rangCount, rings, toExplain } = summarizeRings(record.rings, record.readAtMs);

  if (rings.length === 0) {
    return alarms.some((alarm) => alarm.isActive && getShown(alarm) === 'alarm') ? (
      <AppCard style={styles.card}>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>No alarms were due yet</Text>
          <Text style={[styles.body, { color: colors.textSoft }]}>
            When an alarm is due, you’ll see its record here.
          </Text>
        </View>
        <AppButton
          label="Test my alarm"
          onPress={() => router.push('/test-alarm' as Href)}
          size="compact"
          style={styles.action}
          variant="secondary"
        />
      </AppCard>
    ) : null;
  }

  const hasUnconfirmed = toExplain.some((ring) => ring.outcome === 'unconfirmed');
  const visibleRings = showsAll ? toExplain : toExplain.slice(0, ROWS_BEFORE_MORE);
  const hiddenCount = toExplain.length - ROWS_BEFORE_MORE;

  return (
    <AppCard style={styles.card}>
      <View accessible accessibilityRole="header" style={styles.heading}>
        <Text style={[styles.title, { color: colors.text }]}>
          {`Alarms stopped · ${rangCount} of ${rings.length}`}
        </Text>
        <Text style={[styles.body, { color: colors.textSoft }]}>
          {`${isCapped ? `Your last ${rings.length} alarms` : `Alarms in the last ${RING_SUMMARY_DAYS} days`}. Each check-in window counts once.`}
        </Text>
      </View>

      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.marks}>
        {rings.slice(-MAX_MARKS).map((ring) => (
          <Plot key={`${ring.alarmId}-${ring.dueAtMs}`} size={18} status={getRingStatus(ring)} />
        ))}
      </View>

      {toExplain.length > 0 ? (
        <View>
          {visibleRings.map((ring) => (
            <View
              accessible
              key={`${ring.alarmId}-${ring.dueAtMs}`}
              style={[styles.row, { borderTopColor: colors.line }]}>
              <View style={styles.rowMark}>
                <Plot size={15} status={getRingStatus(ring)} />
              </View>
              <View style={styles.rowCopy}>
                <Text style={[styles.rowTitle, { color: colors.text }]}>{ring.label}</Text>
                <Text style={[styles.rowDetail, { color: colors.textSoft }]}>{formatRingTime(ring.dueAtMs)}</Text>
                <Text style={[styles.rowDetail, { color: ring.outcome === 'refused' ? colors.danger : colors.textSoft }]}>
                  {describeRing(ring)}
                </Text>
              </View>
            </View>
          ))}
          {hiddenCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showsAll }}
              onPress={() => {
                haptics.selection();
                setShowsAll((current) => !current);
              }}
              style={({ pressed }) => [styles.more, { borderTopColor: colors.line }, pressed && styles.pressed]}>
              <Text style={[styles.moreLabel, { color: colors.accent }]}>
                {showsAll ? 'Show less' : `Show ${hiddenCount} more`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <Text style={[styles.note, { color: colors.textSoft }]}>
        {hasUnconfirmed ? '“Not confirmed” means there’s no record of the alarm stopping. ' : ''}
        iOS doesn’t tell us whether the sound played.
      </Text>
    </AppCard>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.lg },
  heading: { gap: 2 },
  title: { ...TextPresets.title, ...TabularType, fontSize: 20, lineHeight: 26 },
  body: { ...TextPresets.body, fontSize: 15, lineHeight: 20 },
  action: { alignSelf: 'flex-start' },
  marks: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  row: {
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    paddingVertical: Spacing.md,
  },
  // Centres the mark on the first line.
  rowMark: { height: 22, justifyContent: 'center' },
  rowCopy: { flex: 1, gap: 1, minWidth: 0 },
  rowTitle: { ...TextPresets.label, fontSize: 16, fontWeight: '500', lineHeight: 22 },
  rowDetail: { ...TabularType, fontSize: 15, lineHeight: 20 },
  more: { borderTopWidth: StyleSheet.hairlineWidth, justifyContent: 'center', minHeight: 44 },
  moreLabel: { ...TextPresets.label, fontSize: 15, lineHeight: 20 },
  note: { ...TextPresets.body, fontSize: 14, lineHeight: 19 },
  pressed: { opacity: 0.6 },
});
