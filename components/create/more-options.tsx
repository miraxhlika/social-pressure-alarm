import { type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { DisclosureChevron, DisclosureContent } from '@/components/create/disclosure';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';

export function MoreOptionsDisclosure({
  children,
  expanded,
  onToggle,
  subtitle,
}: {
  children: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  subtitle: string;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={styles.moreOptionsBlock}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More options. ${subtitle}`}
        accessibilityState={{ expanded }}
        onPress={() => {
          haptics.selection();
          onToggle();
        }}
        style={({ pressed }) => [styles.moreOptionsButton, { borderBottomColor: colors.line }, pressed && styles.disclosurePressed]}>
        <View style={styles.moreOptionsCopy}>
          <Text style={[styles.moreOptionsTitle, { color: colors.text }]}>More options</Text>
          <Text style={[styles.moreOptionsDescription, { color: colors.textSoft }]}>{subtitle}</Text>
        </View>
        <DisclosureChevron color={colors.muted} expanded={expanded} size={18} />
      </Pressable>
      <DisclosureContent expanded={expanded}>{children}</DisclosureContent>
    </View>
  );
}

const styles = StyleSheet.create({
  disclosurePressed: {
    opacity: 0.92,
  },
  moreOptionsBlock: {
    gap: 0,
    marginTop: -Spacing.xl,
  },
  moreOptionsButton: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 72,
    paddingVertical: Spacing.md,
  },
  moreOptionsCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  moreOptionsTitle: {
    ...TextPresets.label,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  moreOptionsDescription: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
});
