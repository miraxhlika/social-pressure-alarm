import { requireOptionalNativeModule } from 'expo';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { LinearGradient } from 'expo-linear-gradient';
import { Platform, StyleSheet, View, ViewProps } from 'react-native';

import { Colors, Radius, Shadows, SurfaceTone, getAppColors, getTonePalette, withAlpha } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useMaterialPreferences } from '@/providers/material-preferences';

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

const treatments = {
  control: { tint: '48', fill: 'E8' },
  panel: { tint: '38', fill: 'B8' },
  sheet: { tint: '80', fill: 'EF' },
} as const;

export function GlassMaterial({
  material = 'panel',
  tone = 'default',
  radius = Radius.lg,
  camera = false,
}: MaterialProps & { radius?: number }) {
  const scheme = useColorScheme();
  const colors = camera ? Colors.dark : getAppColors(scheme);
  const { reduceTransparency } = useMaterialPreferences();
  const palette = getTonePalette(tone, colors);
  const fill = camera ? Colors.dark.card : palette.backgroundColor;
  const neutral = tone === 'default' || tone === 'canvas' || tone === 'muted';
  const edge = reduceTransparency ? colors.borderStrong : neutral ? colors.border : palette.borderColor;
  const treatment = treatments[material];
  const shape = [StyleSheet.absoluteFill, { borderRadius: radius }];

  // Keep the decorative view separate from children so changing material never remounts a field or camera.
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[shape, styles.clip]}>
      {reduceTransparency ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: fill }]} />
      ) : supportsGlass ? (
        <>
          {material === 'sheet' && !camera ? (
            // Sheets hold dialog and form copy over busy content. Liquid Glass cannot sample what sits
            // behind a Modal window, so without a backing fill the text reads straight through.
            <View style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(fill, 'FA') }]} />
          ) : null}
          <GlassView
            colorScheme={camera ? 'dark' : 'auto'}
            glassEffectStyle="regular"
            style={shape}
            tintColor={withAlpha(fill, camera ? 'CD' : treatment.tint)}
          />
        </>
      ) : (
        <LinearGradient
          colors={[withAlpha(fill, 'FA'), withAlpha(fill, camera ? 'EF' : treatment.fill)]}
          end={{ x: 1, y: 1 }}
          start={{ x: 0, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
      )}
      <View style={[shape, { borderWidth: 1, borderColor: edge, borderTopColor: reduceTransparency ? edge : colors.glassEdge }]} />
    </View>
  );
}

export function GlassSurface({ material = 'panel', tone, camera, children, style, ...props }: ViewProps & MaterialProps) {
  const defaultRadius = material === 'sheet' ? Radius.xl : Radius.lg;
  const radius = StyleSheet.flatten(style)?.borderRadius ?? defaultRadius;
  return (
    <View {...props} style={[{ borderRadius: radius, borderColor: 'transparent' }, tone !== 'transparent' && Shadows.card, style]}>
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

export function GlassBackdrop() {
  const colors = getAppColors(useColorScheme());
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.clip, { backgroundColor: colors.canvas }]}>
      <LinearGradient
        colors={[colors.glow, colors.canvas, colors.background, colors.horizon]}
        end={{ x: 0.12, y: 1 }}
        locations={[0, 0.34, 0.67, 1]}
        start={{ x: 1, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={[styles.arc, { borderColor: withAlpha(colors.glassEdge, '70') }]} />
      <View style={[styles.arc, styles.innerArc, { borderColor: withAlpha(colors.glassEdge, '48') }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  arc: { position: 'absolute', right: -155, top: -306, width: 510, height: 510, borderRadius: 255, borderWidth: 1 },
  innerArc: { right: -137, top: -288, width: 474, height: 474, borderRadius: 237 },
});
