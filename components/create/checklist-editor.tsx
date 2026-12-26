import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { AppIconButton } from '@/components/ui/app-icon-button';
import { AppInput } from '@/components/ui/app-input';
import { Plot } from '@/components/ui/plot';
import { Fonts, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { MAX_CHECKLIST_ITEMS, MAX_CHECKLIST_ITEM_LENGTH, type ChecklistItem } from '@/types/alarm';

export function ChecklistEditor({
  items,
  onAdd,
  onMoveUp,
  onRemove,
  suggestions,
}: {
  items: ChecklistItem[];
  onAdd: (label: string) => boolean;
  onMoveUp: (itemId: string) => void;
  onRemove: (itemId: string) => void;
  suggestions: string[];
}) {
  const colors = getAppColors(useColorScheme());
  const [draft, setDraft] = useState('');
  const isFull = items.length >= MAX_CHECKLIST_ITEMS;
  const existingLabels = new Set(items.map((item) => item.label.toLocaleLowerCase()));
  const availableSuggestions = suggestions.filter(
    (suggestion) => !existingLabels.has(suggestion.toLocaleLowerCase())
  );

  const submitDraft = (label: string) => {
    if (onAdd(label)) {
      setDraft('');
    }
  };

  return (
    <View style={styles.checklistEditor}>
      <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
        When it’s time, you tick each item separately before you can finish.
      </Text>

      {items.length > 0 ? (
        <View style={styles.checklistEditorList}>
          {items.map((item, index) => (
            <View
              key={item.id}
              style={[styles.checklistEditorRow, { borderBottomColor: colors.line }]}>
              <Plot size={14} status="upcoming" />
              <Text numberOfLines={1} style={[styles.checklistEditorLabel, { color: colors.text }]}>
                {item.label}
              </Text>
              {index > 0 ? (
                <AppIconButton
                  accessibilityLabel={`Move ${item.label} up`}
                  icon="arrow-up"
                  onPress={() => onMoveUp(item.id)}
                  size="compact"
                  variant="ghost"
                />
              ) : null}
              <AppIconButton
                accessibilityLabel={`Remove ${item.label}`}
                icon="close"
                onPress={() => onRemove(item.id)}
                size="compact"
                variant="ghost"
              />
            </View>
          ))}
        </View>
      ) : null}

      {!isFull && availableSuggestions.length > 0 ? (
        <>
          <Text style={[styles.editorLabel, { color: colors.textSoft }]}>Suggestions</Text>
          <View style={styles.checklistSuggestionRow}>
            {availableSuggestions.map((suggestion) => (
              <Pressable
                accessibilityLabel={`Add ${suggestion}`}
                accessibilityRole="button"
                key={suggestion}
                onPress={() => {
                  onAdd(suggestion);
                }}
                style={({ pressed }) => [
                  styles.checklistSuggestion,
                  { backgroundColor: colors.card },
                  pressed && styles.pressed,
                ]}>
                <Ionicons color={colors.accent} name="add" size={16} />
                <Text style={[styles.checklistSuggestionText, { color: colors.text }]}>{suggestion}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

      {isFull ? (
        <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
          {MAX_CHECKLIST_ITEMS} items is the limit. Short lists are easier to take seriously.
        </Text>
      ) : (
        <View style={styles.checklistAddRow}>
          <AppInput
            containerStyle={styles.checklistAddInput}
            label="Add item"
            maxLength={MAX_CHECKLIST_ITEM_LENGTH}
            onChangeText={setDraft}
            // The last letter or an autocorrection can arrive together with Return.
            onSubmitEditing={(event) => submitDraft(event.nativeEvent.text)}
            placeholder="Keys in pocket"
            returnKeyType="done"
            value={draft}
          />
          <AppButton
            disabled={!draft.trim()}
            label="Add"
            onPress={() => submitDraft(draft)}
            size="compact"
            variant="secondary"
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  editorLabel: {
    ...TextPresets.eyebrow,
    fontSize: 14,
    lineHeight: 19,
  },
  checklistEditor: {
    gap: Spacing.sm,
  },
  checklistEditorList: {
    gap: Spacing.xs,
  },
  checklistEditorRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 52,
  },
  checklistEditorLabel: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
  },
  checklistSuggestionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
  },
  checklistSuggestion: {
    alignItems: 'center',
    borderRadius: Radius.md,
    flexDirection: 'row',
    gap: 4,
    minHeight: 44,
    paddingHorizontal: 14,
  },
  checklistSuggestionText: {
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '500',
  },
  checklistAddRow: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  checklistAddInput: {
    flex: 1,
  },
  smallBody: {
    fontSize: 15,
    lineHeight: 21,
  },
  pressed: {
    opacity: 0.6,
  },
});
