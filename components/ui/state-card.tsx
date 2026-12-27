import { PropsWithChildren, ReactNode } from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { AppCard } from '@/components/ui/app-card';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

type StateCardTone = 'default' | 'muted' | 'primary' | 'success' | 'danger' | 'canvas' | 'transparent';

type StateCardProps = PropsWithChildren<{
  eyebrow?: string;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  /** Adds “Not now” under the main button. */
  onDismiss?: () => void;
  tone?: StateCardTone;
  variant?: 'default' | 'inline';
  actionVariant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  style?: StyleProp<ViewStyle>;
  align?: 'start' | 'center';
  leading?: ReactNode;
}>;

export function StateCard({
  eyebrow,
  title,
  description,
  actionLabel,
  onAction,
  onDismiss,
  tone = 'default',
  variant = 'default',
  actionVariant = 'primary',
  style,
  children,
  align = 'start',
  leading,
}: StateCardProps) {
  const colors = getAppColors(useColorScheme());
  const isCentered = align === 'center';

  return (
    <AppCard
      elevated={variant !== 'inline'}
      tone={variant === 'inline' && tone === 'default' ? 'transparent' : tone}
      variant={variant === 'inline' ? 'inline' : 'default'}
      style={[styles.card, variant === 'inline' && styles.inlineCard, isCentered && styles.centeredCard, style]}>
      {leading ? <View style={[styles.leadingWrap, isCentered && styles.leadingCentered]}>{leading}</View> : null}
      {eyebrow ? (
        <Text style={[TextPresets.eyebrow, { color: colors.textSoft }, isCentered && styles.centeredText]}>{eyebrow}</Text>
      ) : null}
      <Text maxFontSizeMultiplier={1.5} style={[styles.title, variant === 'inline' && styles.titleInline, { color: colors.text }, isCentered && styles.centeredText]}>
        {title}
      </Text>
      <Text style={[styles.description, { color: colors.textSoft }, isCentered && styles.centeredText]}>{description}</Text>
      {children ? <View style={[styles.childrenWrap, isCentered && styles.childrenCentered]}>{children}</View> : null}
      {actionLabel && onAction ? (
        <AppButton label={actionLabel} onPress={onAction} style={isCentered ? styles.actionCentered : undefined} variant={actionVariant} />
      ) : null}
      {onDismiss ? <AppButton label="Not now" onPress={onDismiss} size="compact" variant="ghost" /> : null}
    </AppCard>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: Spacing.md,
    paddingVertical: Spacing.xl,
  },
  inlineCard: {
    alignItems: 'flex-start',
    minHeight: 112,
  },
  centeredCard: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  leadingWrap: {
    alignItems: 'flex-start',
  },
  leadingCentered: {
    alignItems: 'center',
  },
  title: {
    ...TextPresets.title,
    fontSize: 22,
    lineHeight: 28,
    flexShrink: 1,
  },
  titleInline: {
    fontSize: 20,
    letterSpacing: -0.3,
    lineHeight: 26,
  },
  description: {
    ...TextPresets.body,
    flexShrink: 1,
    maxWidth: 460,
  },
  childrenWrap: {
    gap: Spacing.sm,
    width: '100%',
  },
  childrenCentered: {
    alignItems: 'center',
  },
  actionCentered: {
    marginTop: Spacing.xs,
    minWidth: 180,
  },
  centeredText: {
    textAlign: 'center',
  },
});
