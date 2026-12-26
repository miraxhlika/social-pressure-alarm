import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import { FlowListRow, FlowTopBar } from '@/components/ui/flow-primitives';
import { LoadingBlock } from '@/components/ui/loading-block';
import { StateCard } from '@/components/ui/state-card';
import { Gutter, Spacing, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useGoBack } from '@/hooks/use-go-back';
import { haptics } from '@/lib/haptics';
import { listBlockedPeople, unblockPerson } from '@/lib/social/safety';
import { BlockedPerson, getServerMessage } from '@/lib/social/safety-plan';
import { useAppDialog } from '@/providers/app-dialog-provider';

function formatBlockedDate(timestamp: string) {
  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime())) {
    return 'Blocked';
  }

  const isThisYear = date.getFullYear() === new Date().getFullYear();
  return `Blocked ${date.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    year: isThisYear ? undefined : 'numeric',
  })}`;
}

export default function BlockedPeopleScreen() {
  const goBack = useGoBack('/account');
  const colors = getAppColors(useColorScheme());
  const { alert, confirm } = useAppDialog();
  const isLargeText = useWindowDimensions().fontScale >= 1.4;
  /** Null until the list has loaded once. */
  const [people, setPeople] = useState<BlockedPerson[] | null>(null);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>();

  const load = useCallback(async () => {
    setHasLoadError(false);

    try {
      setPeople(await listBlockedPeople());
    } catch {
      setHasLoadError(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const handleUnblock = async (person: BlockedPerson) => {
    const shouldUnblock = await confirm({
      confirmLabel: 'Unblock',
      description:
        'If you’re in a circle together, you may see each other’s check-ins again, including past ones. Circles that ended when you blocked them don’t come back.',
      title: `Unblock ${person.displayName}?`,
    });

    if (!shouldUnblock) {
      return;
    }

    setUnblockingId(person.id);

    try {
      await unblockPerson(person.id);
      haptics.success();
      setPeople((current) => current?.filter((candidate) => candidate.id !== person.id) ?? null);
      setStatusMessage(`${person.displayName} is unblocked`);
    } catch (error) {
      haptics.error();
      void alert({
        title: 'Couldn’t unblock them',
        description: getServerMessage(error) ?? 'Check your connection and try again.',
        tone: 'warning',
      });
    } finally {
      setUnblockingId(null);
    }
  };

  return (
    <AppScreen contentStyle={styles.content}>
      <FlowTopBar
        leftAccessibilityLabel="Back"
        leftIcon="chevron-back"
        onLeftPress={goBack}
        statusMessage={statusMessage}
        title="Blocked people"
      />

      {hasLoadError ? (
        <StateCard
          actionLabel="Retry"
          description="Check your connection and try again."
          onAction={() => {
            void load();
          }}
          title="Couldn’t load this list"
          tone="danger"
        />
      ) : !people ? (
        <LoadingBlock description="Getting the people you blocked." layout="list" title="Loading blocked people" />
      ) : people.length === 0 ? (
        <EmptyState
          description="To block someone, open a circle and tap the three dots next to their name."
          fill
          icon="people-outline"
          title="Nobody blocked"
        />
      ) : (
        <View style={[styles.list, { borderBottomColor: colors.line }]}>
          {people.map((person) => {
            const unblockButton = (
              <AppButton
                accessibilityLabel={`${unblockingId === person.id ? 'Unblocking' : 'Unblock'} ${person.displayName}`}
                busy={unblockingId === person.id}
                disabled={unblockingId !== null}
                label="Unblock"
                onPress={() => {
                  void handleUnblock(person);
                }}
                size="compact"
                variant="secondary"
              />
            );

            return (
              <View key={person.id}>
                <FlowListRow
                  description={[person.handle ? `@${person.handle}` : null, formatBlockedDate(person.blockedAt)]
                    .filter(Boolean)
                    .join(' · ')}
                  grouped
                  title={person.displayName}
                  trailing={isLargeText ? undefined : unblockButton}
                />
                {isLargeText ? <View style={styles.stackedButton}>{unblockButton}</View> : null}
              </View>
            );
          })}
        </View>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: Spacing.xl,
    paddingHorizontal: Gutter,
  },
  list: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // Beside a name set this large, the button would break the name into pieces.
  stackedButton: {
    alignItems: 'flex-start',
    paddingBottom: Spacing.lg,
  },
});
