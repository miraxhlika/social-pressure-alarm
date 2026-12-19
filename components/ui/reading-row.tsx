import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { ClockText } from '@/components/ui/clock-text';
import { Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

/** One figure with its name: the name on the left, the figure in the dial's numerals on the right. */
export function ReadingRow({ helper, label, value }: { helper?: string; label: string; value: string }) {
  const colors = getAppColors(useColorScheme());
  const isStacked = useWindowDimensions().fontScale >= 1.4;

  return (
    <View accessible style={[styles.row, { borderTopColor: colors.line }, isStacked && styles.stacked]}>
      <View style={isStacked ? undefined : styles.copy}>
        <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
        {helper ? <Text style={[styles.helper, { color: colors.textSoft }]}>{helper}</Text> : null}
      </View>
      <ClockText color={colors.text} size={30}>{value}</ClockText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.lg,
    minHeight: 68,
    paddingVertical: Spacing.md,
  },
  stacked: { alignItems: 'flex-start', flexDirection: 'column', gap: Spacing.xs },
  copy: { flex: 1, minWidth: 0 },
  label: { ...TextPresets.label, fontSize: 17, fontWeight: '500', letterSpacing: -0.2, lineHeight: 23 },
  helper: { ...TabularType, fontSize: 15, lineHeight: 20 },
});
