import { StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { AppIconButton } from '@/components/ui/app-icon-button';
import { FlowPanel } from '@/components/ui/flow-primitives';
import { Plot } from '@/components/ui/plot';
import { Fonts, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { TagLink } from '@/lib/checkpoint-tag-plan';

/** Linking a tag takes two taps, so a tag that can't be recognised is found out now. */
export function TagLinkStep({
  link,
  onClear,
  onUseConfirmInstead,
}: {
  link: TagLink;
  onClear: () => void;
  onUseConfirmInstead: () => void;
}) {
  const colors = getAppColors(useColorScheme());
  const isLinked = Boolean(link.tagId);
  const hasTapped = isLinked || Boolean(link.firstTagId);

  return (
    <>
      <View style={[styles.taps, { borderTopColor: colors.line }]}>
        <TapRow isDone={hasTapped} label="Tap your tag" />
        <TapRow isDone={isLinked} label="Tap it again to check" />
      </View>

      <FlowPanel>
        {link.problem ? (
          <Text accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.body, { color: colors.danger }]}>
            {link.problem}
          </Text>
        ) : null}
        {isLinked ? (
          <View style={styles.linked}>
            <View style={styles.linkedCopy}>
              <Text style={[TextPresets.label, { color: colors.text }]}>Tag linked</Text>
              <Text style={[styles.body, { color: colors.textSoft }]}>
                Put it where the routine happens. Only this tag clears the checkpoint.
              </Text>
            </View>
            <AppIconButton
              accessibilityHint="Removes the linked tag from this checkpoint"
              accessibilityLabel="Clear tag"
              icon="trash-outline"
              onPress={onClear}
              size="compact"
              variant="danger"
            />
          </View>
        ) : (
          <>
            <Text style={[styles.body, { color: colors.textSoft }]}>
              Any plain NFC tag works, like a sticker or a key fob. Bank cards and phones don’t, because their number
              changes. Nothing is written to your tag.
            </Text>
            <Text style={[styles.body, { color: colors.textSoft }]}>No tag nearby? Use Confirm now and add one later.</Text>
            <AppButton
              icon="checkmark-done-outline"
              label="Use Confirm for now"
              onPress={onUseConfirmInstead}
              size="compact"
              variant="secondary"
            />
          </>
        )}
      </FlowPanel>
    </>
  );
}

function TapRow({ isDone, label }: { isDone: boolean; label: string }) {
  const colors = getAppColors(useColorScheme());

  return (
    <View accessible accessibilityLabel={`${label}. ${isDone ? 'Done' : 'To do'}`} style={[styles.tap, { borderBottomColor: colors.line }]}>
      <Plot size={16} status={isDone ? 'cleared' : 'upcoming'} />
      <Text style={[styles.tapLabel, { color: colors.text }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  taps: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tap: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 52,
    paddingVertical: Spacing.sm,
  },
  tapLabel: {
    flex: 1,
    fontFamily: Fonts.sans,
    fontSize: 16,
    fontWeight: '500',
    lineHeight: 21,
  },
  linked: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  linkedCopy: {
    flex: 1,
    gap: Spacing.xs,
  },
  body: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
});
