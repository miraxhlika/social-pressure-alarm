import { Ionicons } from '@expo/vector-icons';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { DisclosureChevron, DisclosureContent, useDisclosureProgress, useRevealOnRequest } from '@/components/create/disclosure';
import { Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';

const FIELD_HEADER_HEIGHT = 60;

export function CreateFieldRow({
  children,
  description,
  expanded,
  isDescriptionInEditor = false,
  note = '',
  onPress,
  revealRequest = 0,
  title,
  value,
}: {
  children?: ReactNode;
  description: string;
  expanded: boolean;
  /** The open row already says it, so only VoiceOver needs it here. */
  isDescriptionInEditor?: boolean;
  /** Something the form changed by itself. Shows with the row open or closed. */
  note?: string;
  onPress: () => void;
  /** A new number scrolls the row into view, for a tap somewhere else that leads here. */
  revealRequest?: number;
  title: string;
  value: string;
}) {
  const colors = getAppColors(useColorScheme());
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.3;
  const hasEditor = Boolean(children);
  const row = useRef<ViewInstance>(null);
  const header = useRef<ViewInstance>(null);
  const progress = useDisclosureProgress(expanded);
  // Keeps its words while it slides away.
  const [lastNote, setLastNote] = useState(note);
  if (note && note !== lastNote) setLastNote(note);

  useRevealOnRequest(row, header, revealRequest);

  useEffect(() => {
    if (note) AccessibilityInfo.announceForAccessibility(`${title}. ${note}`);
  }, [note, title]);

  // The header never changes size. The description opens with the editor and slides up into the
  // space under the title, and the value fades where it stands.
  const headerOverlap = largeText ? 0 : (FIELD_HEADER_HEIGHT - styles.fieldTitle.lineHeight * fontScale) / 2 - 2;
  const valueStyle = useAnimatedStyle(() => ({
    opacity: hasEditor && !largeText ? 1 - progress.get() : 1,
  }));

  return (
    <View ref={row}
      style={[
        styles.fieldCard,
        {
          borderBottomColor: colors.line,
        },
      ]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${description.replace(/\.$/, '')}. ${value}`}
        accessibilityState={{ expanded: hasEditor ? expanded : undefined }}
        onPress={() => {
          Keyboard.dismiss();
          haptics.selection();
          onPress();
        }}
        ref={header}
        style={({ pressed }) => [styles.fieldHeader, largeText && styles.fieldHeaderStacked, pressed && styles.disclosurePressed]}>
        <View style={[styles.fieldCopy, largeText && styles.fieldCopyStacked]}>
          <Text style={[styles.fieldTitle, { color: colors.text }]}>{title}</Text>
          {!hasEditor ? (
            <Text style={[styles.fieldDescription, { color: colors.textSoft }]}>{description}</Text>
          ) : null}
        </View>
        <Animated.Text
          numberOfLines={largeText ? undefined : 1}
          style={[
            styles.fieldValue,
            largeText && styles.fieldValueStacked,
            { color: value === 'Optional' ? colors.muted : colors.textSoft },
            valueStyle,
          ]}>
          {value}
        </Animated.Text>
        {hasEditor ? (
          <DisclosureChevron color={colors.muted} expanded={expanded} pointsForwardWhenClosed size={18} />
        ) : (
          <Ionicons color={colors.muted} name="chevron-forward" size={18} />
        )}
      </Pressable>
      <DisclosureContent expanded={Boolean(note)} headerOverlap={headerOverlap}>
        <Text style={[styles.fieldDescription, styles.fieldEditorDescription, styles.fieldNote, { color: colors.textSoft }]}>{lastNote}</Text>
      </DisclosureContent>
      {hasEditor ? (
        <DisclosureContent expanded={expanded} headerOverlap={note ? 0 : headerOverlap} revealRef={row}>
          {isDescriptionInEditor ? null : (
            <Text style={[styles.fieldDescription, styles.fieldEditorDescription, { color: colors.textSoft }]}>
              {description}
            </Text>
          )}
          <View style={styles.fieldEditor}>
            {children}
          </View>
        </DisclosureContent>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  disclosurePressed: {
    opacity: 0.92,
  },
  fieldCard: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  fieldHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: FIELD_HEADER_HEIGHT,
    paddingVertical: Spacing.md,
  },
  fieldHeaderStacked: {
    flexWrap: 'wrap',
  },
  fieldCopyStacked: {
    flexBasis: '100%',
  },
  fieldCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  fieldTitle: {
    ...TextPresets.label,
    flexShrink: 1,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  fieldDescription: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  fieldNote: {
    fontWeight: '500',
    paddingBottom: Spacing.md,
  },
  fieldValue: {
    ...TabularType,
    flexShrink: 1,
    fontSize: 17,
    lineHeight: 23,
    maxWidth: '56%',
    textAlign: 'right',
  },
  fieldValueStacked: {
    flex: 1,
    maxWidth: '100%',
    textAlign: 'left',
  },
  fieldEditorDescription: {
    pointerEvents: 'none',
  },
  fieldEditor: {
    gap: Spacing.md,
    paddingBottom: Spacing.xl,
    paddingTop: Spacing.lg,
  },
});
