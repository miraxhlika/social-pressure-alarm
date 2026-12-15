import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { getMadeCodeImage } from '@/lib/code-sticker';

const QUIET_ZONE_CELLS = 4;

/** Always black on white, also in dark mode: many scanners can't read an inverted code. */
export function MadeCodeImage({ cellSize = 5, payload }: { cellSize?: number; payload: string }) {
  const { runs, size } = useMemo(() => getMadeCodeImage(payload), [payload]);
  const side = (size + QUIET_ZONE_CELLS * 2) * cellSize;

  return (
    <View
      accessibilityLabel="QR code for this checkpoint"
      accessibilityRole="image"
      accessible
      style={[styles.code, { height: side, width: side }]}>
      {runs.map((run) => (
        <View
          key={`${run.row}-${run.start}`}
          style={[
            styles.run,
            {
              height: cellSize,
              left: (run.start + QUIET_ZONE_CELLS) * cellSize,
              top: (run.row + QUIET_ZONE_CELLS) * cellSize,
              width: run.length * cellSize,
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  code: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
  },
  run: {
    backgroundColor: '#000000',
    position: 'absolute',
  },
});
