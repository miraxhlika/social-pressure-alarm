import { PropsWithChildren } from 'react';
import { StyleProp, StyleSheet, ViewStyle } from 'react-native';

import { SurfaceTone, Radius, Shadows, Spacing } from '@/constants/theme';
import { GlassSurface } from '@/components/ui/glass-surface';

type AppCardVariant = 'default' | 'hero' | 'inline';

type AppCardProps = PropsWithChildren<{
  tone?: SurfaceTone;
  variant?: AppCardVariant;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  elevated?: boolean;
}>;

export function AppCard({ children, tone = 'default', variant = 'default', style, padded = true, elevated = false }: AppCardProps) {
  return (
    <GlassSurface tone={tone}
      style={[
        styles.card,
        variant === 'hero' && styles.hero,
        variant === 'inline' && styles.inline,
        padded && styles.padded,
        padded && variant === 'inline' && styles.paddedInline,
        elevated && variant === 'hero' ? Shadows.hero : elevated ? Shadows.card : null,
        style,
      ]}>
      {children}
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.lg,
    gap: Spacing.lg,
    margin: 0,
    minWidth: 0,
  },
  hero: {
    borderRadius: Radius.xl,
  },
  inline: {
    borderRadius: Radius.md,
  },
  padded: {
    padding: Spacing.xl - 4,
  },
  paddedInline: {
    padding: Spacing.lg,
  },
});
