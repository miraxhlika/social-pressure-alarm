import { StyleSheet, Text, View } from 'react-native';

import { Plot, PlotStatus } from '@/components/ui/plot';
import { Spacing, getAppColors, getTonePalette, TextPresets } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

type StatusTone = 'default' | 'primary' | 'success' | 'danger' | 'warning';

type StatusPillProps = {
  label: string;
  tone?: StatusTone;
};

const TONE_PLOT: Record<StatusTone, PlotStatus> = {
  default: 'idle',
  primary: 'upcoming',
  success: 'cleared',
  danger: 'missed',
  warning: 'live',
};

/** A state in words, with the same mark it has on the dial. */
export function StatusPill({ label, tone = 'default' }: StatusPillProps) {
  const colors = getAppColors(useColorScheme());
  const color = tone === 'default' || tone === 'primary' ? colors.textSoft : getTonePalette(tone, colors).foregroundColor;

  return (
    <View style={styles.row}>
      <Plot size={12} status={TONE_PLOT[tone]} />
      <Text numberOfLines={1} style={[styles.label, { color }]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.sm,
    maxWidth: '100%',
    minHeight: 24,
  },
  label: {
    ...TextPresets.eyebrow,
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 19,
  },
});
