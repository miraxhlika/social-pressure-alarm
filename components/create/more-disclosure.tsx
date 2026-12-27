import { type ReactNode, useRef } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions, type ViewInstance } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { DisclosureChevron, DisclosureContent, useDisclosureProgress } from '@/components/create/disclosure';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { MORE_HINT } from '@/lib/create-more-plan';
import { haptics } from '@/lib/haptics';

/** Everything that already has a good answer. What was changed is named below, so closed never means hidden. */
export function MoreDisclosure({
  changes,
  children,
  error,
  expanded,
  onToggle,
}: {
  changes: readonly string[];
  children: ReactNode;
  /** Something inside that must be changed first. It takes the place of the changes. */
  error?: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const colors = getAppColors(useColorScheme());
  const { fontScale } = useWindowDimensions();
  const block = useRef<ViewInstance>(null);
  const progress = useDisclosureProgress(expanded);
  const hintStyle = useAnimatedStyle(() => ({ opacity: 1 - progress.get() }));
  const subtitle = error ?? changes.join(' · ');

  return (
    <View ref={block}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More. ${subtitle || MORE_HINT}`}
        accessibilityState={{ expanded }}
        onPress={() => {
          haptics.selection();
          onToggle();
        }}
        style={({ pressed }) => [styles.moreButton, { borderBottomColor: colors.line }, pressed && styles.pressed]}>
        <View style={styles.moreCopy}>
          <Text style={[styles.moreTitle, { color: colors.text }]}>More</Text>
          {subtitle ? (
            <Text style={[styles.moreChanges, { color: error ? colors.danger : colors.textSoft }]}>{subtitle}</Text>
          ) : null}
        </View>
        {subtitle || fontScale >= 1.3 ? null : (
          <Animated.Text numberOfLines={1} style={[styles.moreHint, { color: colors.muted }, hintStyle]}>
            {MORE_HINT}
          </Animated.Text>
        )}
        <DisclosureChevron color={colors.muted} expanded={expanded} pointsForwardWhenClosed size={18} />
      </Pressable>
      <DisclosureContent expanded={expanded} revealRef={block}>{children}</DisclosureContent>
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.92,
  },
  moreButton: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 60,
    paddingVertical: Spacing.md,
  },
  moreCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  moreTitle: {
    ...TextPresets.label,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  moreChanges: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  moreHint: {
    ...TextPresets.body,
    fontSize: 17,
    lineHeight: 23,
  },
});
