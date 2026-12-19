import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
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
  removeCircleMember,
  setCircleNotificationsEnabled,
} from '@/lib/social/circles';
import { CircleMember, SocialCircleSummary } from '@/lib/social/types';
import { useAppDialog } from '@/providers/app-dialog-provider';

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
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
  const goBack = useGoBack('/circles');
  const colors = getAppColors(useColorScheme());
  const { alert, confirm } = useAppDialog();
  const [circle, setCircle] = useState<SocialCircleSummary | null>(null);
  const [members, setMembers] = useState<CircleMember[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadError('');

    try {
      const [circles, nextMembers] = await Promise.all([
        listMySocialCircles({ force: true }),
        listCircleMembers(id),
      ]);
      setCircle(circles.find((candidate) => candidate.id === id) ?? null);
      setMembers(nextMembers);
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

  const handleRemove = async (member: CircleMember) => {
    const shouldRemove = await confirm({
      confirmLabel: 'Remove',
      description:
        'They stop seeing this circle and it stops seeing their check-ins. The invite code changes, so invites you already sent stop working.',
      icon: 'person-remove-outline',
      title: `Remove ${member.displayName}?`,
      tone: 'danger',
    });

    if (!shouldRemove) {
      return;
    }

    setIsBusy(true);

    try {
      await removeCircleMember(id, member.id);
      haptics.success();
      await load();
    } catch (error) {
      haptics.error();
      void alert({
        title: 'Couldn’t remove them',
        description: getErrorMessage(error, 'Try again in a moment.'),
        tone: 'warning',
      });
    } finally {
      setIsBusy(false);
    }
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
                    circle.myRole === 'owner' && !member.isMe ? (
                      <AppButton
                        accessibilityLabel={`Remove ${member.displayName}`}
                        disabled={isBusy}
                        label="Remove"
                        onPress={() => {
                          void handleRemove(member);
                        }}
                        size="compact"
                        variant="ghost"
                      />
                    ) : undefined
                  }
                />
              ))}
            </View>
          </View>

          <AppButton
            disabled={isBusy}
            label="Leave circle"
            onPress={() => {
              void handleLeave();
            }}
            variant="danger"
          />
        </>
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
  members: {
    gap: Spacing.md,
  },
  sectionTitle: {
    ...TextPresets.title,
    ...TabularType,
    fontSize: 20,
    lineHeight: 26,
  },
});
