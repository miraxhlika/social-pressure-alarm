import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import { OptionChip } from '@/components/create/option-chip';
import { AppButton } from '@/components/ui/app-button';
import { FlowListRow, FlowPanel } from '@/components/ui/flow-primitives';
import { CircleOutcomeChoices } from '@/components/ui/outcome-preview';
import { SkeletonTextStack } from '@/components/ui/skeleton';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateSharing } from '@/hooks/use-create-sharing';

export function AccountabilityEditor({
  onOpenAccount,
  onOpenCircles,
  sharing,
}: {
  onOpenAccount: () => void;
  onOpenCircles: () => void;
  sharing: CreateSharing;
}) {
  const colors = getAppColors(useColorScheme());
  const {
    changeMode: onSocialModeChange,
    chooseCircle: onSelectedCircleChange,
    circleId: selectedCircleId,
    circles,
    error,
    mode: socialMode,
    session: sessionState,
    shareMisses,
    shareSuccesses,
    toggleMisses: onShareMissesToggle,
    toggleSuccesses: onShareSuccessesToggle,
  } = sharing;
  const hasCircles = circles.length > 0;
  const canSelectCircle = sessionState.configured && sessionState.signedIn && sessionState.isProfileComplete && hasCircles;

  return (
    <View style={styles.accountabilityEditor}>
      <View style={styles.optionGrid}>
        <OptionChip
          description="Only you can see outcomes"
          onPress={() => onSocialModeChange('private')}
          selected={socialMode === 'private'}
          title="Private"
        />
        <OptionChip
          description={canSelectCircle ? 'Share selected outcomes' : 'Requires a circle'}
          onPress={() => {
            if (canSelectCircle) {
              onSocialModeChange('circle');
            }
          }}
          selected={socialMode === 'circle'}
          title="Circle"
        />
      </View>

      {!sessionState.configured ? (
        <FlowPanel tone="muted">
          <Text style={[TextPresets.label, { color: colors.text }]}>Circles unavailable</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Private checkpoints still work. Add backend configuration before sharing outcomes.
          </Text>
        </FlowPanel>
      ) : sessionState.isLoading ? (
        <FlowPanel tone="muted">
          <SkeletonTextStack lines={2} widths={['64%', '42%']} />
        </FlowPanel>
      ) : !sessionState.signedIn ? (
        <FlowPanel tone="muted">
          <Text style={[TextPresets.label, { color: colors.text }]}>Sign in to share</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Private checkpoint creation is always available.
          </Text>
          <AppButton label="Go to account" onPress={onOpenAccount} size="compact" variant="secondary" />
        </FlowPanel>
      ) : sessionState.isProfileUnavailable ? (
        <FlowPanel tone="warning">
          <Text style={[TextPresets.label, { color: colors.text }]}>Can’t reach your circles</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Check your connection. Private checkpoints still save normally.
          </Text>
          <AppButton label="Retry" onPress={sessionState.onRetryProfile} size="compact" variant="secondary" />
        </FlowPanel>
      ) : !sessionState.isProfileComplete ? (
        <FlowPanel tone="muted">
          <Text style={[TextPresets.label, { color: colors.text }]}>Finish your profile</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Save a display name before sharing checkpoint outcomes.
          </Text>
          <AppButton label="Complete profile" onPress={onOpenAccount} size="compact" variant="secondary" />
        </FlowPanel>
      ) : error ? (
        <FlowPanel tone="warning">
          <Text style={[TextPresets.label, { color: colors.text }]}>Circles did not load</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            {error} Private checkpoints still save normally.
          </Text>
        </FlowPanel>
      ) : !hasCircles ? (
        <FlowPanel tone="muted">
          <Text style={[TextPresets.label, { color: colors.text }]}>No circles yet</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Create or join a circle, then come back to share checkpoint outcomes.
          </Text>
          <AppButton label="Create or join" onPress={onOpenCircles} size="compact" variant="secondary" />
        </FlowPanel>
      ) : null}

      {canSelectCircle && socialMode === 'circle' ? (
        <>
          <View style={styles.circlePickerList}>
            {circles.map((circle) => (
              <FlowListRow
                grouped
                key={circle.id}
                description={`${circle.memberCount} member${circle.memberCount === 1 ? '' : 's'}`}
                leading={
                  <Ionicons
                    color={selectedCircleId === circle.id ? colors.success : colors.primary}
                    name={selectedCircleId === circle.id ? 'checkmark-circle' : 'people-outline'}
                    size={20}
                  />
                }
                onPress={() => onSelectedCircleChange(circle.id)}
                statusLabel={selectedCircleId === circle.id ? 'Selected' : undefined}
                statusTone="success"
                title={circle.name}
              />
            ))}
          </View>

          {selectedCircleId && circles.some(circle => circle.id === selectedCircleId) ? (
            <CircleOutcomeChoices
              key={selectedCircleId}
              circleId={selectedCircleId}
              colors={colors}
              misses={shareMisses}
              clears={shareSuccesses}>
              <View style={styles.optionGrid}>
                <OptionChip
                  description="Tell the circle when this is missed"
                  onPress={onShareMissesToggle}
                  selected={shareMisses}
                  title="Share misses"
                />
                <OptionChip
                  description="Tell the circle when this is cleared"
                  onPress={onShareSuccessesToggle}
                  selected={shareSuccesses}
                  title="Share clears"
                />
              </View>
            </CircleOutcomeChoices>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  optionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  accountabilityEditor: {
    gap: Spacing.md,
  },
  circlePickerList: {
    gap: Spacing.sm,
  },
  smallBody: {
    fontSize: 15,
    lineHeight: 21,
  },
});
