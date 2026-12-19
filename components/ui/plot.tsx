import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

import { getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

export type PlotStatus = 'cleared' | 'upcoming' | 'live' | 'missed' | 'idle';

/**
 * The mark for one checkpoint, shaped like the applied index on a watch dial. It is the app's only
 * status symbol. Each state has its own shape, so it still reads without colour: filled once cleared,
 * hollow while ahead, half filled while open, and a flat dash when missed.
 */
export function Plot({
  status,
  size = 14,
  style,
}: {
  status: PlotStatus;
  /** Height of a full index. */
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = getAppColors(useColorScheme());
  const width = Math.round(size * 0.62);
  const stroke = size >= 24 ? 2 : 1.5;
  const radius = Math.max(1.5, size * 0.14);

  return (
    <View style={[styles.box, { height: size, width }, style]}>
      {status === 'missed' ? (
        <View style={{ backgroundColor: colors.danger, borderRadius: 1, height: Math.max(3, size * 0.24), width: width + 2 }} />
      ) : (
        <View
          style={[
            styles.index,
            {
              borderColor:
                status === 'live'
                  ? colors.warning
                  : status === 'idle'
                    ? colors.trackStrong
                    : status === 'cleared'
                      ? colors.lumeEdge
                      : colors.indexEdge,
              borderRadius: radius,
              borderWidth: stroke,
              height: size,
              width,
            },
            status === 'cleared' && { backgroundColor: colors.lume },
          ]}>
          {status === 'live' ? <View style={{ backgroundColor: colors.warning, height: '55%' }} /> : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center' },
  index: { justifyContent: 'flex-end', overflow: 'hidden' },
});
