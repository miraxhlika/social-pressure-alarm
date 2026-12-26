import { GlassMaterial, GlassSurface } from '@/components/ui/glass-surface';
import { AppButton } from '@/components/ui/app-button';
import { Ionicons } from '@expo/vector-icons';
import { ReactNode } from 'react';
import { GestureResponderEvent, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';

import { StatusPill } from '@/components/ui/status-pill';
import { ClockType, Fonts, TabularType, Radius, Spacing, TextPresets, getAppColors, getTonePalette } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';

type IconName = keyof typeof Ionicons.glyphMap;
type FlowTone = 'default' | 'primary' | 'success' | 'danger' | 'warning' | 'muted';

type FlowTopBarProps = {
  title: string;
  subtitle?: string;
  statusMessage?: string;
  leftLabel?: string;
  rightLabel?: string;
  leftIcon?: IconName;
  rightIcon?: IconName;
  rightTone?: 'default' | 'primary';
  rightHaptic?: 'tap' | 'selection' | 'none';
  onLeftPress?: () => void;
  onRightPress?: (event: GestureResponderEvent) => void;
  leftAccessibilityLabel?: string;
  rightAccessibilityLabel?: string;
};

export function FlowTopBar({
  title,
  subtitle,
  statusMessage,
  leftLabel,
  rightLabel,
  leftIcon,
  rightIcon,
  rightTone = 'default',
  rightHaptic,
  onLeftPress,
  onRightPress,
  leftAccessibilityLabel,
  rightAccessibilityLabel,
}: FlowTopBarProps) {
  const colors = getAppColors(useColorScheme());
  const page = !onLeftPress;
  const leftActionLabel = leftAccessibilityLabel ?? leftLabel;
  const rightActionLabel = rightAccessibilityLabel ?? rightLabel;
  const rightIsPrimary = rightTone === 'primary';
  const rightForeground = rightIsPrimary ? colors.primaryText : colors.text;

  return (
    <View style={styles.topBar}>
      {!page && <View style={styles.topBarActionSlot}>
        {(leftIcon || leftLabel) && onLeftPress ? (
          <Pressable
            accessibilityLabel={leftActionLabel}
            accessibilityRole="button"
            onPress={() => {
              haptics.selection();
              onLeftPress();
            }}
            style={({ pressed }) => [
              styles.topBarAction,
              leftIcon && styles.topBarIconAction,
              { backgroundColor: colors.primarySurface },
              pressed && styles.pressed,
            ]}>
            {leftIcon ? (
              <Ionicons color={colors.text} name={leftIcon} size={20} />
            ) : (
              <Text maxFontSizeMultiplier={1.6} style={[styles.topBarActionText, { color: colors.text }]}>{leftLabel}</Text>
            )}
          </Pressable>
        ) : null}
      </View>}

      <View style={[styles.topBarCopy, page && styles.topBarPageCopy]}>
        <Text accessibilityRole="header" maxFontSizeMultiplier={1.55} style={[styles.topBarTitle, page && TextPresets.titleLg, page && { textAlign: 'left' }, { color: colors.text }]}>
          {title}
        </Text>
        {(statusMessage || subtitle) ? (
          <Text
            accessibilityLiveRegion={statusMessage ? 'polite' : 'none'}
            numberOfLines={statusMessage ? 1 : undefined}
            style={[styles.topBarSubtitle, page && { fontSize: 16, lineHeight: 22, textAlign: 'left' }, { color: statusMessage ? colors.success : colors.textSoft }]}>
            {statusMessage ?? subtitle}
          </Text>
        ) : null}
      </View>

      <View style={[styles.topBarActionSlot, styles.topBarActionSlotEnd, page && styles.topBarPageActionSlot]}>
        {(rightIcon || rightLabel) && onRightPress ? (
          <Pressable
            accessibilityLabel={rightActionLabel}
            accessibilityRole="button"
            onPress={(event) => {
              const resolvedHaptic = rightHaptic ?? (rightIsPrimary ? 'tap' : 'selection');
              if (resolvedHaptic === 'tap') {
                haptics.tap();
              } else if (resolvedHaptic === 'selection') {
                haptics.selection();
              }
              onRightPress(event);
            }}
            style={({ pressed }) => [
              styles.topBarAction,
              rightIcon && styles.topBarIconAction,
              { backgroundColor: rightIsPrimary ? colors.primary : colors.primarySurface },
              pressed && styles.pressed,
            ]}>
            {rightIcon ? (
              <Ionicons color={rightForeground} name={rightIcon} size={rightIsPrimary ? 22 : 20} />
            ) : (
              <Text maxFontSizeMultiplier={1.6} style={[styles.topBarActionText, { color: rightForeground }]}>{rightLabel}</Text>
            )}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function FlowIconBadge({
  icon,
  label,
  tone = 'default',
  size = 'default',
}: {
  icon?: IconName;
  label?: string;
  tone?: FlowTone;
  size?: 'default' | 'small' | 'large';
}) {
  const colors = getAppColors(useColorScheme());
  const palette = getTonePalette(tone === 'muted' ? 'muted' : tone, colors);

  return (
    <View
      style={[
        styles.badge,
        size === 'small' && styles.badgeSmall,
        size === 'large' && styles.badgeLarge,
        icon ? { borderWidth: 0 } : { backgroundColor: palette.backgroundColor, borderColor: palette.borderColor },
      ]}>
      {icon ? (
        <Ionicons color={palette.foregroundColor} name={icon} size={size === 'large' ? 31 : size === 'small' ? 17 : 23} />
      ) : (
        <Text style={[styles.badgeLabel, { color: palette.foregroundColor }]}>{label}</Text>
      )}
    </View>
  );
}

export function FlowPanel({
  children,
  style,
  tone = 'default',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: FlowTone | 'canvas';
}) {
  return <GlassSurface style={[styles.panel, style]} tone={tone}>{children}</GlassSurface>;
}

export function FlowListRow({
  title,
  description,
  eyebrow,
  leading,
  trailing,
  statusLabel,
  statusTone = 'default',
  onPress,
  accessibilityLabel,
  isExpanded,
  grouped = false,
  style,
}: {
  title: string;
  description?: string;
  eyebrow?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  statusLabel?: string;
  statusTone?: 'default' | 'primary' | 'success' | 'danger' | 'warning';
  onPress?: () => void;
  accessibilityLabel?: string;
  isExpanded?: boolean;
  grouped?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = getAppColors(useColorScheme());
  const content = (
    <>
      {!grouped && <GlassMaterial radius={Radius.md} />}
      {leading ? <View style={styles.rowLeading}>{leading}</View> : null}
      <View style={styles.rowCopy}>
        {eyebrow ? <Text style={[styles.rowEyebrow, { color: colors.textSoft }]}>{eyebrow}</Text> : null}
        <Text style={[styles.rowTitle, { color: colors.text }]}>{title}</Text>
        {description ? <Text style={[styles.rowDescription, { color: colors.textSoft }]}>{description}</Text> : null}
      </View>
      <View style={styles.rowTrailing}>
        {statusLabel ? <StatusPill label={statusLabel} tone={statusTone} /> : null}
        {trailing}
        {onPress ? <FlowRowChevron color={colors.muted} isExpanded={isExpanded} /> : null}
      </View>
    </>
  );

  if (onPress) {
    return (
      <Pressable
        accessibilityLabel={accessibilityLabel ?? [eyebrow, title, description, statusLabel].filter(Boolean).join('. ')}
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [
          styles.listRow,
          grouped && styles.groupedRow,
          grouped && { borderTopColor: colors.line },
          pressed && styles.pressed,
          style,
        ]}>
        {content}
      </Pressable>
    );
  }

  return (
    <View
      style={[
        styles.listRow,
        grouped && styles.groupedRow,
        grouped && { borderTopColor: colors.line },
        style,
      ]}>
      {content}
    </View>
  );
}

function FlowRowChevron({ color, isExpanded }: { color: string; isExpanded?: boolean }) {
  return <Ionicons color={color} name={isExpanded ? 'chevron-down' : 'chevron-forward'} size={16} />;
}

export function FlowSectionLabel({ children }: { children: ReactNode }) {
  const colors = getAppColors(useColorScheme());

  return <Text style={[styles.sectionLabel, { color: colors.textSoft }]}>{children}</Text>;
}

export function FlowFooterButton({
  label,
  onPress,
  disabled,
  busy,
  busyLabel,
  icon,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  busyLabel?: string;
  icon?: IconName;
}) {
  return <AppButton busy={busy} busyLabel={busyLabel} disabled={disabled} icon={icon} label={label} onPress={onPress} />;
}

export function FlowMetricTile({
  label,
  value,
  helper,
  tone = 'primary',
  children,
}: {
  label: string;
  value: string;
  helper: string;
  tone?: FlowTone;
  children?: ReactNode;
}) {
  const colors = getAppColors(useColorScheme());
  const palette = getTonePalette(tone === 'muted' ? 'muted' : tone, colors);

  return (
    <GlassSurface style={styles.metricTile}>
      <Text style={[styles.sectionLabel, { color: colors.textSoft }]}>{label}</Text>
      <Text style={[styles.metricValue, { color: palette.foregroundColor }]}>{value}</Text>
      <Text style={[styles.metricHelper, { color: colors.textSoft }]}>{helper}</Text>
      {children}
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  topBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
  },
  topBarActionSlot: {
    alignItems: 'flex-start',
    justifyContent: 'center',
    minWidth: 60,
  },
  topBarActionSlotEnd: {
    alignItems: 'flex-end',
  },
  // Centred on the title line, not the whole block, so a subtitle never moves the button between tabs.
  topBarPageActionSlot: {
    alignSelf: 'flex-start',
    marginTop: -3,
  },
  topBarAction: {
    borderRadius: Radius.pill,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 16,
  },
  topBarIconAction: {
    alignItems: 'center',
    height: 44,
    justifyContent: 'center',
    paddingHorizontal: 0,
    paddingVertical: 0,
    width: 44,
  },
  topBarActionText: {
    ...TextPresets.label,
    fontFamily: Fonts.sans,
    fontSize: 15,
    lineHeight: 20,
  },
  // Starts at the top with or without a subtitle, so the title holds still between tabs.
  topBarPageCopy: {
    alignItems: 'flex-start',
    alignSelf: 'flex-start',
    gap: 1,
  },
  topBarCopy: {
    alignItems: 'center',
    flex: 1,
    gap: 1,
  },
  topBarTitle: {
    fontFamily: Fonts.sans,
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.3,
    lineHeight: 22,
    textAlign: 'center',
  },
  topBarSubtitle: {
    ...TextPresets.body,
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  badge: {
    alignItems: 'center',
    borderRadius: Radius.lg,
    borderWidth: 1,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  badgeSmall: {
    borderRadius: Radius.sm,
    height: 32,
    width: 32,
  },
  badgeLarge: {
    borderRadius: Radius.lg,
    height: 56,
    width: 56,
  },
  badgeLabel: {
    ...TextPresets.label,
    fontSize: 18,
    lineHeight: 22,
  },
  panel: {
    borderRadius: Radius.lg,
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  listRow: {
    alignItems: 'center',
    borderRadius: Radius.md,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 60,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  // Rows inside a section share its surface. A hairline separates them, and they take no card of their own.
  groupedRow: {
    borderRadius: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 0,
  },
  rowLeading: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  rowEyebrow: {
    ...TextPresets.eyebrow,
    ...TabularType,
    fontSize: 13,
    lineHeight: 18,
  },
  rowTitle: {
    ...TextPresets.label,
    flexShrink: 1,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  rowDescription: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 19,
  },
  rowTrailing: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs,
    justifyContent: 'flex-end',
  },
  sectionLabel: {
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  metricTile: {
    borderRadius: Radius.lg,
    flex: 1,
    gap: Spacing.xs,
    minWidth: 0,
    padding: Spacing.lg,
  },
  metricValue: {
    ...ClockType,
    fontSize: 34,
    lineHeight: 38,
  },
  metricHelper: {
    ...TextPresets.body,
    fontSize: 13,
    lineHeight: 18,
  },
});
