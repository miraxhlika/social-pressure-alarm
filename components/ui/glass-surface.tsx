import { requireOptionalNativeModule } from 'expo';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Platform, StyleSheet, View, ViewProps } from 'react-native';

import { Colors, Radius, SurfaceTone, getAppColors, getTonePalette, withAlpha } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useMaterialPreferences } from '@/providers/material-preferences';

/**
 * Three materials. A `panel` is matte and sits flat on the canvas. A `sheet` is matte too, one step
 * brighter, for anything that covers the screen. Only `control` is glass, and only where content moves
 * underneath it: the tab dock and the camera controls.
 */
type Material = 'control' | 'panel' | 'sheet';
type MaterialProps = {
  material?: Material;
  tone?: SurfaceTone;
  camera?: boolean;
};

// Older development clients can have the JS package without the native module.
const supportsGlass =
  Platform.OS === 'ios' &&
  Boolean(requireOptionalNativeModule('ExpoGlassEffect')) &&
  isLiquidGlassAvailable() &&
  isGlassEffectAPIAvailable();

export function GlassMaterial({
  material = 'panel',
  tone = 'default',
  radius = Radius.lg,
  camera = false,
}: MaterialProps & { radius?: number }) {
  const scheme = useColorScheme();
  const colors = camera ? Colors.dark : getAppColors(scheme);
  const { reduceTransparency } = useMaterialPreferences();
  if (tone === 'transparent') return null;

  const palette = getTonePalette(tone, colors);
  const neutral = tone === 'default' || tone === 'canvas';
  const fill = camera ? colors.card : material === 'sheet' && neutral ? colors.elevated : palette.backgroundColor;
  const isGlass = material === 'control' && supportsGlass && !reduceTransparency;
  const shape = [StyleSheet.absoluteFill, { borderRadius: radius, borderCurve: 'continuous' as const }];

  // Keep the decorative view separate from children so changing material never remounts a field or camera.
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[shape, styles.clip]}>
      {isGlass ? (
        <GlassView
          colorScheme={camera ? 'dark' : 'auto'}
          glassEffectStyle="regular"
          style={shape}
          tintColor={withAlpha(fill, camera ? 'B8' : 'A8')}
        />
      ) : (
        <View
          style={[
            shape,
            { backgroundColor: fill },
            // A matte control over moving content, or high contrast, needs an edge to be found by.
            (material === 'control' || reduceTransparency) && {
              borderColor: reduceTransparency ? colors.borderStrong : colors.border,
              borderWidth: StyleSheet.hairlineWidth,
            },
          ]}
        />
      )}
    </View>
  );
}

export function GlassSurface({ material = 'panel', tone, camera, children, style, ...props }: ViewProps & MaterialProps) {
  const defaultRadius = material === 'sheet' ? Radius.xl : Radius.lg;
  const radius = StyleSheet.flatten(style)?.borderRadius ?? defaultRadius;
  return (
    <View {...props} style={[{ borderRadius: radius, borderColor: 'transparent' }, style]}>
      {tone !== 'transparent' && (
        <GlassMaterial
          camera={camera}
          material={material}
          radius={typeof radius === 'number' ? radius : defaultRadius}
          tone={tone}
        />
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
});
