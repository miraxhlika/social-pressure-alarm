import { useEffect } from 'react';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { ClockText } from '@/components/ui/clock-text';
import { RadialMark } from '@/components/ui/day-dial';
import { Plot, PlotStatus } from '@/components/ui/plot';
import { plotTiming } from '@/constants/motion';
import { AppColors, Fonts, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useMaterialPreferences } from '@/providers/material-preferences';

export type SeatStatus = 'cleared' | 'nudgeable' | 'nudged' | 'missed' | 'quiet';

export type CircleSeat = {
  key: string;
  displayName: string;
  initials: string;
  shortName: string;
  status: SeatStatus;
};

type CircleTableProps = {
  clearedToday: number;
  detail: string;
  maxSize?: number;
  /** Everyone in the circle. Seats without a name yet stay empty. */
  memberCount: number;
  seats: CircleSeat[];
};

const MAX_SEATS = 8;
const HOURS = Array.from({ length: 48 }, (_, index) => index);
const SEAT = 56;
const SEAT_BOX = { height: SEAT + 22, width: 84 };

const STATUS_COPY: Record<SeatStatus, string> = {
  cleared: 'Cleared',
  missed: 'Missed',
  nudgeable: 'Missed, not nudged yet',
  nudged: 'Missed, nudged',
  quiet: 'Nothing yet today',
};

const STATUS_PLOT: Record<SeatStatus, PlotStatus> = {
  cleared: 'cleared',
  missed: 'missed',
  nudgeable: 'missed',
  nudged: 'live',
  quiet: 'upcoming',
};

export function getInitials(label: string) {
  const cleaned = label.trim().replace(/^@+/, '');

  if (!cleaned) {
    return '•';
  }

  const parts = cleaned.split(/\s+/).filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }

  return cleaned.slice(0, 2).toUpperCase();
}

/** One person. The disc fills with lume when they clear, the way an index does on the dial. */
export function PersonDisc({
  initials,
  size = SEAT,
  status,
}: {
  initials: string;
  size?: number;
  status: SeatStatus;
}) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const isCleared = status === 'cleared';
  const charge = useSharedValue(isCleared && reduceMotion ? 1 : 0);

  useEffect(() => {
    const target = isCleared ? 1 : 0;
    charge.set(reduceMotion ? target : withTiming(target, plotTiming));
  }, [charge, isCleared, reduceMotion]);

  const chargeStyle = useAnimatedStyle(() => ({ opacity: charge.get() }));
  const isMissed = status === 'missed' || status === 'nudgeable';

  return (
    <View
      style={[
        styles.disc,
        {
          backgroundColor: colors.card,
          borderColor: getDiscEdge(status, colors),
          borderRadius: size / 2,
          borderWidth: status === 'quiet' ? 1 : 2,
          height: size,
          width: size,
        },
      ]}>
      <Animated.View
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.lume, borderRadius: size / 2 }, chargeStyle]}
      />
      <Text
        allowFontScaling={false}
        style={[
          styles.initials,
          { color: isCleared ? colors.lumeText : isMissed ? colors.danger : colors.text, fontSize: size * 0.32 },
        ]}>
        {initials}
      </Text>
    </View>
  );
}

function getDiscEdge(status: SeatStatus, colors: AppColors) {
  if (status === 'cleared') return colors.lumeEdge;
  if (status === 'nudged') return colors.warning;
  if (status === 'quiet') return colors.trackStrong;
  return colors.danger;
}

/** The circle, drawn as one: everyone seated round the same dial, with what they did today between them. */
export function CircleTable({ clearedToday, detail, maxSize = 372, memberCount, seats }: CircleTableProps) {
  const colors = getAppColors(useColorScheme());
  const { fontScale, width } = useWindowDimensions();
  const shown = seats.slice(0, MAX_SEATS);
  const emptySeats = Math.max(0, Math.min(MAX_SEATS, memberCount) - shown.length);
  const total = Math.max(1, shown.length + emptySeats);

  // Names stop fitting round the edge once they are large, so they line up instead.
  if (fontScale >= 1.4) {
    return (
      <View style={styles.list}>
        <View accessible style={styles.listLead}>
          <ClockText color={colors.text} size={56} weight="light">{String(clearedToday)}</ClockText>
          <Text style={[styles.caption, { color: colors.text }]}>cleared today</Text>
          <Text style={[styles.detail, { color: colors.textSoft }]}>{detail}</Text>
        </View>
        {shown.map((seat) => (
          <View accessible key={seat.key} style={[styles.listRow, { borderTopColor: colors.line }]}>
            <Plot size={18} status={STATUS_PLOT[seat.status]} />
            <View style={styles.listCopy}>
              <Text style={[styles.caption, { color: colors.text }]}>{seat.displayName}</Text>
              <Text style={[styles.detail, { color: colors.textSoft }]}>{STATUS_COPY[seat.status]}</Text>
            </View>
          </View>
        ))}
      </View>
    );
  }

  const size = Math.min(width - Spacing.lg * 2, maxSize);
  const orbit = size / 2 - SEAT / 2 - 8;
  const centre = size / 2;

  return (
    <View style={[styles.table, { height: size + 14, width: size }]}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={StyleSheet.absoluteFill}>
        {HOURS.map((mark) => {
          const angle = (mark / HOURS.length) * 360;
          const step = 360 / total;
          // Leave room for each disc, so the ring runs from one person to the next.
          const toSeat = Math.min(angle % step, step - (angle % step));
          if ((toSeat * Math.PI * orbit) / 180 < SEAT / 2 + 7) return null;
          // And for the name under it.
          const seatTurn = (Math.round(angle / step) * step * Math.PI) / 180;
          const markTurn = (angle * Math.PI) / 180;
          const across = Math.abs(Math.sin(markTurn) - Math.sin(seatTurn)) * orbit;
          const below = (Math.cos(seatTurn) - Math.cos(markTurn)) * orbit;
          if (across < SEAT_BOX.width / 2 && below > 0 && below < SEAT / 2 + 26) return null;
          return (
            <RadialMark
              angle={angle}
              color={colors.track}
              key={mark}
              length={6}
              radius={orbit + 3}
              size={size}
              width={1.25}
            />
          );
        })}
      </View>

      {Array.from({ length: total }, (_, index) => {
        const seat = shown[index];
        const turn = (index / total) * Math.PI * 2 - Math.PI / 2;
        const position = {
          left: centre + Math.cos(turn) * orbit - SEAT_BOX.width / 2,
          top: centre + Math.sin(turn) * orbit - SEAT / 2,
        };

        if (!seat) {
          return (
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              key={`empty-${index}`}
              style={[styles.seat, position]}>
              <View style={[styles.emptyDisc, { borderColor: colors.track }]} />
            </View>
          );
        }

        return (
          <View
            accessible
            accessibilityLabel={`${seat.displayName}. ${STATUS_COPY[seat.status]}.`}
            key={seat.key}
            style={[styles.seat, position]}>
            <PersonDisc initials={seat.initials} status={seat.status} />
            <Text maxFontSizeMultiplier={1.2} numberOfLines={1} style={[styles.name, { color: colors.text }]}>
              {seat.shortName}
            </Text>
          </View>
        );
      })}

      <View accessible pointerEvents="none" style={[styles.centre, { bottom: 14 }]}>
        <ClockText color={colors.text} maxFontSizeMultiplier={1.1} size={76} weight="light">
          {String(clearedToday)}
        </ClockText>
        <Text maxFontSizeMultiplier={1.2} style={[styles.caption, { color: colors.text }]}>cleared today</Text>
        <Text maxFontSizeMultiplier={1.2} style={[styles.detail, styles.centreDetail, { color: colors.textSoft }]}>
          {detail}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  table: { alignSelf: 'center', direction: 'ltr' },
  seat: { alignItems: 'center', height: SEAT_BOX.height, position: 'absolute', width: SEAT_BOX.width },
  disc: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  emptyDisc: { borderRadius: Radius.pill, borderWidth: 1, height: SEAT, width: SEAT },
  initials: { fontFamily: Fonts.sans, fontWeight: '600', letterSpacing: 0.2 },
  name: {
    fontFamily: Fonts.sans,
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 18,
    marginTop: 3,
    textAlign: 'center',
  },
  centre: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  centreDetail: { maxWidth: 150, textAlign: 'center' },
  caption: { ...TextPresets.label, fontSize: 17, letterSpacing: -0.2, lineHeight: 22 },
  detail: { ...TextPresets.body, fontSize: 15, lineHeight: 20 },
  list: { gap: Spacing.md },
  listLead: { gap: 2 },
  listRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.lg,
    paddingTop: Spacing.md,
  },
  listCopy: { flex: 1, minWidth: 0 },
});
