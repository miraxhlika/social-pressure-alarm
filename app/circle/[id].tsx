import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { PersonSheet, PersonSheetOpener, PersonSheetTarget } from '@/components/person-sheet';
import { AppButton } from '@/components/ui/app-button';
import { AppIconButton } from '@/components/ui/app-icon-button';
import { AppScreen } from '@/components/ui/app-screen';
import { PersonDisc, getInitials } from '@/components/ui/circle-table';
import { FlowListRow, FlowTopBar } from '@/components/ui/flow-primitives';
import { LoadingBlock } from '@/components/ui/loading-block';
import { StateCard } from '@/components/ui/state-card';
import { Spacing, TabularType, TextPresets, getAppColors, Gutter } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useGoBack } from '@/hooks/use-go-back';
import { hydrateAlarmRuntimeForCurrentUser } from '@/lib/alarms';
import { haptics } from '@/lib/haptics';
import {
  leaveSocialCircle,
  listCircleMembers,
  listMySocialCircles,
  setCircleNotificationsEnabled,
} from '@/lib/social/circles';
import { listBlockedPeople } from '@/lib/social/safety';
import { BlockedPerson, PersonOutcome, describePersonOutcome, getServerMessage } from '@/lib/social/safety-plan';
import { CircleMember, SocialCircleSummary } from '@/lib/social/types';
import { useAppDialog } from '@/providers/app-dialog-provider';

function getErrorMessage(error: unknown, fallback: string) {
  return getServerMessage(error) ?? (error instanceof Error ? error.message : fallback);
}

function getLeaveDescription(circle: SocialCircleSummary) {
  const sharing = 'Your checkpoints stop being shared with it and your past check-ins are hidden from it.';

  if (circle.myRole !== 'owner') {
    return `${sharing} You need a new invite to come back.`;
  }

  return circle.memberCount > 1
    ? `${sharing} Whoever joined first becomes the owner.`
    : 'You are the only member, so the circle is deleted.';
}

export default function CircleSettingsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const goBack = useGoBack('/circles');
  const colors = getAppColors(useColorScheme());
  const { alert, confirm } = useAppDialog();
  const [circle, setCircle] = useState<SocialCircleSummary | null>(null);
  const [members, setMembers] = useState<CircleMember[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [blockedHere, setBlockedHere] = useState<BlockedPerson[]>([]);
  const [person, setPerson] = useState<PersonSheetTarget | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>();
  const personOpenerRef = useRef<PersonSheetOpener | null>(null);

  const load = useCallback(async () => {
    setLoadError('');

    try {
      const [circles, nextMembers, blockedPeople] = await Promise.all([
        listMySocialCircles({ force: true }),
        listCircleMembers(id),
        // Only for the note under the list, so the circle opens without it.
        listBlockedPeople().catch(() => []),
      ]);
      setCircle(circles.find((candidate) => candidate.id === id) ?? null);
      setMembers(nextMembers);
      setBlockedHere(blockedPeople.filter((blocked) => blocked.sharedCircleIds.includes(id)));
    } catch (error) {
      setLoadError(getErrorMessage(error, 'This circle could not be loaded.'));
    } finally {
      setIsLoaded(true);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const handleMuteChange = async (enabled: boolean) => {
    if (!circle) {
      return;
    }

    haptics.selection();
    setCircle({ ...circle, notificationsEnabled: enabled });

    try {
      await setCircleNotificationsEnabled(circle.id, enabled);
    } catch (error) {
      setCircle(circle);
      void alert({
        title: 'Couldn’t change alerts',
        description: getErrorMessage(error, 'Try again in a moment.'),
        tone: 'warning',
      });
    }
  };

  const handlePersonDone = (outcome: PersonOutcome, { circleRunner, displayName }: PersonSheetTarget) => {
    // Blocking whoever runs the circle means leaving it.
    if (outcome === 'blocked' && circleRunner === 'them') {
      goBack();
      return;
    }

    setStatusMessage(describePersonOutcome(displayName, outcome));
    void load();
  };

  const handleLeave = async () => {
    if (!circle) {
      return;
    }

    const shouldLeave = await confirm({
      confirmLabel: 'Leave circle',
      description: getLeaveDescription(circle),
      icon: 'exit-outline',
      title: `Leave ${circle.name}?`,
      tone: 'danger',
    });

    if (!shouldLeave) {
      return;
    }

    setIsBusy(true);

    try {
      await leaveSocialCircle(circle.id);
      haptics.success();
      // Picks up the checkpoints the server just made private.
      void hydrateAlarmRuntimeForCurrentUser({ force: true }).catch(() => null);
      goBack();
    } catch (error) {
      haptics.error();
      setIsBusy(false);
      void alert({
        title: 'Couldn’t leave',
        description: getErrorMessage(error, 'Try again in a moment.'),
        tone: 'warning',
      });
    }
  };

  return (
    <AppScreen contentStyle={styles.content}>
      <FlowTopBar
        leftAccessibilityLabel="Back"
        leftIcon="chevron-back"
        onLeftPress={goBack}
        statusMessage={statusMessage}
        title={circle?.name ?? 'Circle'}
      />

      {!isLoaded ? (
        <LoadingBlock description="Getting members and settings." layout="list" title="Loading circle" />
      ) : loadError ? (
        <StateCard
          actionLabel="Retry"
          description={loadError}
          onAction={() => {
            void load();
          }}
          title="Could not load this circle"
          tone="danger"
        />
      ) : !circle ? (
        <StateCard
          actionLabel="Back to Circles"
          description="You may have been removed, or the circle was deleted."
          onAction={goBack}
          title="You’re not in this circle"
        />
      ) : (
        <>
          <View style={[styles.list, { borderBottomColor: colors.line }]}>
            <FlowListRow
              grouped
              description="Misses, cheers and nudges from this circle"
              title="Alerts"
              trailing={
                <Switch
                  accessibilityLabel={`Alerts from ${circle.name}`}
                  onValueChange={(enabled) => {
                    void handleMuteChange(enabled);
                  }}
                  trackColor={{ false: colors.track, true: colors.switchOn }}
                  value={circle.notificationsEnabled}
                />
              }
            />
          </View>

          <View style={styles.members}>
            <Text accessibilityRole="header" style={[styles.sectionTitle, { color: colors.text }]}>
              {members.length} {members.length === 1 ? 'member' : 'members'}
            </Text>
            <View style={[styles.list, { borderBottomColor: colors.line }]}>
              {members.map((member) => (
                <FlowListRow
                  description={
                    [member.handle ? `@${member.handle}` : null, member.role === 'owner' ? 'Owner' : null]
                      .filter(Boolean)
                      .join(' · ') || undefined
                  }
                  grouped
                  key={member.id}
                  leading={<PersonDisc initials={getInitials(member.displayName)} size={44} status="quiet" />}
                  title={member.isMe ? `${member.displayName} (you)` : member.displayName}
                  trailing={
                    member.isMe ? undefined : (
                      <AppIconButton
                        accessibilityLabel={`More options for ${member.displayName}`}
                        icon="ellipsis-horizontal"
                        onPress={(event) => {
                          haptics.selection();
                          personOpenerRef.current = event.currentTarget;
                          setStatusMessage(undefined);
                          setPerson({
                            id: member.id,
                            displayName: member.displayName,
                            handle: member.handle,
                            circleId: circle.id,
                            circleName: circle.name,
                            circleRunner:
                              circle.myRole === 'owner' ? 'me' : member.role === 'owner' ? 'them' : 'other',
                          });
                        }}
                        variant="ghost"
                      />
                    )
                  }
                />
              ))}
            </View>
            {blockedHere.length > 0 ? (
              <View style={styles.blockedNote}>
                <Text style={[styles.blockedText, { color: colors.textSoft }]}>
                  {blockedHere.length === 1
                    ? `${blockedHere[0].displayName} is in this circle too. You blocked them, so you don’t see each other.`
                    : `${blockedHere.length} people you blocked are in this circle too. You don’t see each other.`}
                </Text>
                <AppButton
                  label="Blocked people"
                  onPress={() => router.push('/blocked')}
                  size="compact"
                  style={styles.blockedButton}
                  variant="secondary"
                />
              </View>
            ) : null}
          </View>

          <AppButton
            busy={isBusy}
            busyLabel="Leaving circle"
            label="Leave circle"
            onPress={() => {
              void handleLeave();
            }}
            variant="danger"
          />
        </>
      )}
      <PersonSheet
        onClose={() => setPerson(null)}
        onDone={handlePersonDone}
        openerRef={personOpenerRef}
        target={person}
      />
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
  members: {
    gap: Spacing.md,
  },
  blockedNote: {
    gap: Spacing.sm,
  },
  blockedText: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 21,
  },
  blockedButton: {
    alignSelf: 'flex-start',
  },
  sectionTitle: {
    ...TextPresets.title,
    ...TabularType,
    fontSize: 20,
    lineHeight: 26,
  },
});
