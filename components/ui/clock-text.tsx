import { useEffect, useRef } from 'react';
import { StyleSheet, Text, TextProps, TextStyle, View, useWindowDimensions } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';

import { Fonts, Numerals } from '@/constants/theme';
import { useMaterialPreferences } from '@/providers/material-preferences';

const READING = /([\d:.,%/+\-–—]+)/;

/**
 * Spare room beside a figure, in ems. Every figure has the same width so columns line up, which leaves
 * the narrow ones standing apart at display sizes. A large reading takes most of that room back.
 */
const AIR: Partial<Record<string, { left: number; right: number }>> = {
  '1': { left: 0.045, right: 0.105 },
  '4': { left: 0.012, right: 0 },
  '5': { left: 0.02, right: 0 },
  '7': { left: 0, right: 0.03 },
};
/** Below this size the figures sit in columns, and even widths matter more than even gaps. */
const KERN_FROM_SIZE = 34;

function kern(reading: string, size: number) {
  if (size < KERN_FROM_SIZE || !/[1457]/.test(reading)) return reading;
  const figures = [...reading];
  return figures.map((figure, index) => {
    const next = figures[index + 1];
    const gap = (AIR[figure]?.right ?? 0) + (next ? (AIR[next]?.left ?? 0) : 0);
    return gap ? (
      <Text key={index} style={{ letterSpacing: -gap * size }}>
        {figure}
      </Text>
    ) : (
      figure
    );
  });
}

type ClockTextProps = Omit<TextProps, 'children'> & {
  children: string;
  color: string;
  size: number;
  weight?: keyof typeof Numerals;
};

/**
 * A time or a rate in Checkpoint Numerals. Anything the typeface does not hold, such as a spelled-out
 * day period in another language, is set small beside the figures in the system font.
 */
export function ClockText({ children, color, size, weight = 'medium', style, ...props }: ClockTextProps) {
  // Line up the ink, not the empty space in front of it, with whatever sits above and below.
  const overhang = size >= KERN_FROM_SIZE ? (AIR[children[0]]?.left ?? 0) * size : 0;

  return (
    <Text
      {...props}
      style={[
        {
          color,
          fontFamily: Numerals[weight],
          fontSize: size,
          lineHeight: Math.round(size * 1.08),
          marginLeft: -overhang,
        },
        style,
      ]}>
      {children.split(READING).map((part, index) =>
        READING.test(part) || !part ? (
          kern(part, size)
        ) : (
          <Text key={index} style={[styles.aside, { fontSize: Math.max(11, size * (size > 60 ? 0.2 : 0.46)) }]}>
            {part.trim() ? ` ${part.trim()}${/\s$/.test(part) ? ' ' : ''}` : ' '}
          </Text>
        )
      )}
    </Text>
  );
}

/** A time that changes in place. Each figure keeps its own cell, and only the ones that change roll over. */
export function RollingClock({
  accessibilityLabel,
  children,
  color,
  kerned = false,
  maxFontScale = 1.2,
  size,
}: {
  accessibilityLabel?: string;
  children: string;
  color: string;
  /** For a time that was picked. One that keeps ticking needs figures that never shift sideways. */
  kerned?: boolean;
  maxFontScale?: number;
  size: number;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const { fontScale } = useWindowDimensions();
  const isFirstRender = useRef(true);
  const scaled = size * Math.min(fontScale, maxFontScale);
  const text: TextStyle = {
    color,
    fontFamily: Numerals.light,
    fontSize: scaled,
    lineHeight: Math.round(scaled * 1.08),
    textAlign: 'center',
  };

  // Where each run of letters starts, and what it says.
  const asides = new Map<number, string>();
  let offset = 0;
  for (const part of children.split(READING)) {
    if (part.trim() && !READING.test(part)) asides.set(offset, part.trim());
    offset += part.length;
  }

  useEffect(() => {
    isFirstRender.current = false;
  }, []);

  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityLiveRegion="none"
      accessibilityRole="timer"
      style={styles.row}>
      {[...children].map((character, index) => {
        // Day periods are spelled in letters the typeface does not have, so they sit small beside the figures.
        if (!READING.test(character)) {
          return asides.has(index) ? (
            <Text
              allowFontScaling={false}
              key={index}
              style={[styles.aside, styles.rollingAside, { color, fontSize: scaled * 0.2, marginBottom: scaled * 0.145 }]}>
              {asides.get(index)}
            </Text>
          ) : null;
        }
        const width = scaled * (character === ':' ? 0.2 : 0.488);
        const air = kerned ? (AIR[children[index - 1]]?.right ?? 0) + (AIR[character]?.left ?? 0) : 0;
        return (
          <View key={index} style={{ height: text.lineHeight, marginLeft: -air * scaled, overflow: 'hidden', width }}>
            <Animated.Text
              allowFontScaling={false}
              entering={reduceMotion || isFirstRender.current ? undefined : FadeInDown.duration(220).withInitialValues({ opacity: 0, transform: [{ translateY: scaled * 0.22 }] })}
              exiting={reduceMotion ? undefined : FadeOutUp.duration(160)}
              key={character}
              style={[StyleSheet.absoluteFill, text]}>
              {character}
            </Animated.Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  aside: { fontFamily: Fonts.sans, fontWeight: '500', letterSpacing: 0 },
  rollingAside: { alignSelf: 'flex-end', paddingHorizontal: 5 },
  row: { direction: 'ltr', flexDirection: 'row' },
});
