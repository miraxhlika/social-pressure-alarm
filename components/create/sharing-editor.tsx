import { type ReactNode, useContext, useRef } from 'react';
import { StyleSheet, Text, View, type ViewInstance } from 'react-native';

import { DisclosureReport } from '@/components/create/disclosure';
import { OptionChip } from '@/components/create/option-chip';
import { AppButton } from '@/components/ui/app-button';
import { CircleOutcomeChoices } from '@/components/ui/outcome-preview';
import { SkeletonTextStack } from '@/components/ui/skeleton';
import { Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CreateSharing } from '@/hooks/use-create-sharing';

/** Only you, or one circle and what it hears about. Without a circle it says how to get one. */
export function SharingEditor({
  onOpenAccount,
  onOpenCircles,
  sharing,
}: {
  onOpenAccount: () => void;
  onOpenCircles: () => void;
  sharing: CreateSharing;
}) {
  const colors = getAppColors(useColorScheme());
  const { choose, circleId, circles, error, session, shareMisses, shareSuccesses, toggleMisses, toggleSuccesses } =
    sharing;
  const isListed = circles.some((circle) => circle.id === circleId);
  const report = useContext(DisclosureReport);
  const outcomes = useRef<ViewInstance>(null);
  const justPicked = useRef(false);

  return (
    <View style={styles.editor}>
      <View style={styles.optionGrid}>
        <OptionChip onPress={() => choose(null)} selected={!circleId} style={styles.choice} title="Only you" />
        {circles.map((circle) => (
          <OptionChip
            description={`${circle.memberCount} member${circle.memberCount === 1 ? '' : 's'}`}
            key={circle.id}
            onPress={() => {
              justPicked.current = true;
              choose(circle.id);
            }}
            selected={circleId === circle.id}
            style={styles.choice}
            title={circle.name}
          />
        ))}
        {/* Saved with a circle that can't be shown now. It stays picked until someone changes it. */}
        {circleId && !isListed ? (
          <OptionChip onPress={() => choose(circleId)} selected style={styles.choice} title="Your circle" />
        ) : null}
      </View>

      {!session.configured ? (
        <WayIn text="Circles aren’t available here." />
      ) : session.isLoading && circles.length === 0 ? (
        <SkeletonTextStack lines={2} widths={['64%', '42%']} />
      ) : !session.signedIn ? (
        <WayIn text="Sign in to let people you trust see how it went.">
          <AppButton label="Sign in" onPress={onOpenAccount} size="compact" variant="secondary" />
        </WayIn>
      ) : session.isProfileUnavailable ? (
        <WayIn text="Can’t reach your circles. Check your connection. You can still save.">
          <AppButton label="Try again" onPress={session.onRetryProfile} size="compact" variant="secondary" />
        </WayIn>
      ) : !session.isProfileComplete ? (
        <WayIn text="Add your name first, so your circle knows who you are.">
          <AppButton label="Finish your profile" onPress={onOpenAccount} size="compact" variant="secondary" />
        </WayIn>
      ) : error ? (
        <WayIn text={`${error} You can still save.`} />
      ) : circles.length === 0 ? (
        <WayIn text="A circle is a few people you trust. Start one, or join with an invite.">
          <AppButton label="Create or join" onPress={onOpenCircles} size="compact" variant="secondary" />
        </WayIn>
      ) : null}

      {circleId && isListed ? (
        <View
          collapsable={false}
          // What to share is the next choice, and on a small phone it would load behind the save button.
          onLayout={() => {
            if (justPicked.current && outcomes.current) {
              report({ compensate: false, delta: 0, isLate: true, node: outcomes.current, reveal: true });
            }
          }}
          ref={outcomes}
          style={styles.outcomes}>
          <CircleOutcomeChoices
            key={circleId}
            circleId={circleId}
            colors={colors}
            misses={shareMisses}
            clears={shareSuccesses}>
            <View style={styles.optionGrid}>
              <OptionChip
                description="Tell them when you miss it"
                onPress={() => {
                  justPicked.current = false;
                  toggleMisses();
                }}
                selected={shareMisses}
                title="Share misses"
              />
              <OptionChip
                description="Tell them when you clear it"
                onPress={() => {
                  justPicked.current = false;
                  toggleSuccesses();
                }}
                selected={shareSuccesses}
                title="Share clears"
              />
            </View>
          </CircleOutcomeChoices>
        </View>
      ) : null}
    </View>
  );
}

function WayIn({ children, text }: { children?: ReactNode; text: string }) {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={styles.wayIn}>
      <Text style={[styles.wayInText, { color: colors.textSoft }]}>{text}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  editor: {
    gap: Spacing.md,
  },
  optionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  outcomes: {
    gap: Spacing.md,
  },
  choice: {
    // Two in a row, also with long circle names.
    flexBasis: '40%',
  },
  wayIn: {
    alignItems: 'flex-start',
    gap: Spacing.md,
  },
  wayInText: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 21,
  },
});
