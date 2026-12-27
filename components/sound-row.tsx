import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { Plot } from '@/components/ui/plot';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';
import { useMaterialPreferences } from '@/providers/material-preferences';

/** One sound to choose, with a button to hear it. */
export function SoundRow({
  canPreview = true,
  description,
  isPlaying,
  isSelected,
  label,
  onPreview,
  onSelect,
}: {
  canPreview?: boolean;
  description: string;
  isPlaying: boolean;
  isSelected: boolean;
  label: string;
  /** Plays it, or stops it while it plays. */
  onPreview: () => void;
  onSelect: () => void;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={[styles.row, { borderTopColor: colors.line }]}>
      <Pressable
        accessibilityLabel={`${label}. ${description}`}
        accessibilityRole="radio"
        accessibilityState={{ checked: isSelected }}
        onPress={() => {
          haptics.selection();
          onSelect();
        }}
        style={({ pressed }) => [styles.selectArea, pressed && styles.pressed]}>
        <Plot size={18} status={isSelected ? 'cleared' : 'idle'} />
        <View style={styles.copy}>
          <Text style={[styles.label, { color: colors.text, fontWeight: isSelected ? '600' : '400' }]}>{label}</Text>
          <Text style={[styles.description, { color: colors.textSoft }]}>{description}</Text>
        </View>
      </Pressable>
      {canPreview ? (
        <Pressable
          accessibilityHint={isPlaying ? 'Stops it.' : 'Plays this tone once.'}
          accessibilityLabel={isPlaying ? `Playing ${label}` : `Preview ${label}`}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            haptics.selection();
            onPreview();
          }}
          style={({ pressed }) => [styles.previewButton, pressed && styles.pressed]}>
          <PreviewIndicator color={isPlaying ? colors.accent : colors.textSoft} playing={isPlaying} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Speaker icon that breathes while a preview plays (static with Reduce Motion). */
function PreviewIndicator({ color, playing }: { color: string; playing: boolean }) {
  const { reduceMotion } = useMaterialPreferences();
  const scale = useSharedValue(1);

  useEffect(() => {
    if (playing && !reduceMotion) {
      scale.set(
        withRepeat(withSequence(withTiming(1.08, { duration: 420 }), withTiming(1, { duration: 420 })), -1, false)
      );
    } else {
      cancelAnimation(scale);
      scale.set(1);
    }
  }, [playing, reduceMotion, scale]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));

  return (
    <Animated.View style={animatedStyle}>
      <Ionicons color={color} name={playing ? 'volume-high' : 'play'} size={20} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.sm,
    minHeight: 62,
  },
  selectArea: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  copy: {
    flex: 1,
    gap: 1,
  },
  label: {
    ...TextPresets.label,
    fontSize: 17,
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  description: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  previewButton: {
    alignItems: 'flex-end',
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  pressed: {
    opacity: 0.6,
  },
});
