import { Ionicons } from '@expo/vector-icons';
import { ReactNode } from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

import { RadialMark } from '@/components/ui/day-dial';
import { StateCard } from '@/components/ui/state-card';
import { Spacing, getAppColors, getTonePalette } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

type EmptyStateIconName = keyof typeof Ionicons.glyphMap;

type EmptyStateProps = {
  /** Extra actions, shown under the main one. */
  children?: ReactNode;
  eyebrow?: string;
  title: string;
  description: string;
  icon?: EmptyStateIconName;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'default' | 'muted' | 'primary' | 'success' | 'danger' | 'canvas' | 'transparent';
  variant?: 'default' | 'inline';
  actionVariant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  /** Stands in for the whole page: sits in the middle of the space that is left. */
  fill?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function EmptyState({
  children,
  eyebrow,
  title,
  description,
  icon,
  actionLabel,
  onAction,
  fill = false,
  // Nothing to set it apart from when it is the whole page, so no panel.
  tone = fill ? 'transparent' : 'canvas',
  variant = 'default',
  actionVariant = 'primary',
  style,
}: EmptyStateProps) {
  const colors = getAppColors(useColorScheme());
  const palette = getTonePalette(tone === 'transparent' ? 'muted' : tone, colors);
  const iconTone = tone === 'canvas' || tone === 'default' || tone === 'transparent' ? colors.primary : palette.foregroundColor;

  return (
    <StateCard
      actionLabel={actionLabel}
      actionVariant={actionVariant}
      align="center"
      description={description}
      eyebrow={eyebrow}
      leading={icon ? <UnsetDial color={colors.track} icon={icon} iconColor={iconTone} /> : undefined}
      onAction={onAction}
      style={[fill && styles.fill, style]}
      title={title}
      tone={tone === 'danger' ? 'default' : tone}
      variant={variant}>
      {children}
    </StateCard>
  );
}

const HOURS = Array.from({ length: 24 }, (_, index) => index);
const DIAL_SIZE = 88;

/** A dial with nothing set on it. Every empty, error and permission state shares it. */
function UnsetDial({ color, icon, iconColor }: { color: string; icon: EmptyStateIconName; iconColor: string }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.dial}>
      {HOURS.map((hour) => (
        <RadialMark
          angle={hour * 15}
          color={color}
          length={hour % 6 === 0 ? 8 : 4}
          key={hour}
          radius={DIAL_SIZE / 2}
          size={DIAL_SIZE}
          width={1.5}
        />
      ))}
      <Ionicons color={iconColor} name={icon} size={26} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flexGrow: 1,
    // A little above the true middle, where a page feels balanced.
    paddingBottom: Spacing.xxxl * 2,
  },
  dial: {
    alignItems: 'center',
    height: DIAL_SIZE,
    justifyContent: 'center',
    width: DIAL_SIZE,
  },
});
