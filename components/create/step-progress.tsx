import { StyleSheet, Text, View } from 'react-native';

import { Plot } from '@/components/ui/plot';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

/** One index per step, filled as each is done. The same mark the dial uses. */
export function CreateStepProgress({
  current,
  label,
  stageName,
  total,
}: {
  current: number;
  label: string;
  stageName: string;
  total: number;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View
      accessible
      accessibilityLabel={`Step ${current} of ${total}. ${label}. ${stageName}`}
      accessibilityRole="progressbar"
      style={styles.stepProgress}>
      <View style={styles.stepProgressMarks}>
        {Array.from({ length: total }, (_, index) => (
          <Plot key={index} size={16} status={index < current ? 'cleared' : 'upcoming'} />
        ))}
      </View>
      <Text style={[styles.stepProgressLabel, { color: colors.text }]}>{label}</Text>
      <Text style={[styles.stepProgressStage, { color: colors.textSoft }]}>{stageName}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stepProgressLabel: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
  },
  stepProgress: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  stepProgressMarks: {
    flexDirection: 'row',
    gap: 5,
    marginRight: Spacing.xs,
  },
  stepProgressStage: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
    marginLeft: 'auto',
  },
});
