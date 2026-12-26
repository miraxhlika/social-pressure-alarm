import { type ReactNode, useRef } from 'react';
import { Pressable, StyleSheet, Text, View, type ViewInstance } from 'react-native';

import { DisclosureChevron, DisclosureContent } from '@/components/create/disclosure';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';

/** Everything that already has a good answer. The subtitle names what was changed, so closed never means hidden. */
export function MoreDisclosure({
  children,
  error,
  expanded,
  onToggle,
  subtitle,
}: {
  children: ReactNode;
  /** Something inside that must be changed first. It takes the subtitle's place. */
  error?: string;
  expanded: boolean;
  onToggle: () => void;
  subtitle: string;
}) {
  const colors = getAppColors(useColorScheme());
  const block = useRef<ViewInstance>(null);

  return (
    <View ref={block}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More. ${error ?? subtitle}`}
        accessibilityState={{ expanded }}
        onPress={() => {
          haptics.selection();
          onToggle();
        }}
        style={({ pressed }) => [styles.moreButton, { borderBottomColor: colors.line }, pressed && styles.disclosurePressed]}>
        <View style={styles.moreCopy}>
          <Text style={[styles.moreTitle, { color: colors.text }]}>More</Text>
          <Text style={[styles.moreDescription, { color: error ? colors.danger : colors.textSoft }]}>{error ?? subtitle}</Text>
        </View>
        <DisclosureChevron color={colors.muted} expanded={expanded} size={18} />
      </Pressable>
      <DisclosureContent expanded={expanded} revealRef={block}>{children}</DisclosureContent>
    </View>
  );
}

const styles = StyleSheet.create({
  disclosurePressed: {
    opacity: 0.92,
  },
  moreButton: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 72,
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
  moreDescription: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
});
