import { GlassSurface } from '@/components/ui/glass-surface';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useCameraPermissions } from 'expo-camera';
import type { User } from '@supabase/supabase-js';
import { type Href, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { AccessibilityInfo, AppState, I18nManager, Keyboard, Linking, Platform, Pressable, Share, StyleSheet, Switch, Text, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { DisclosureContent } from '@/components/create/disclosure';
import { AppButton } from '@/components/ui/app-button';
import { AppCard } from '@/components/ui/app-card';
import { AppInput } from '@/components/ui/app-input';
import { AppScreen } from '@/components/ui/app-screen';
import { FlowTopBar } from '@/components/ui/flow-primitives';
import { getReminderSummary } from '@/lib/notification-preferences-plan';
import { SoundscapePicker } from '@/components/soundscape-picker';
import { LoadingBlock } from '@/components/ui/loading-block';
import { StateCard } from '@/components/ui/state-card';
import { StatusPill } from '@/components/ui/status-pill';
import { WeekRecord } from '@/components/week-record';
import { Spinner, SpinnerText } from '@/components/ui/spinner';
import { disclosureTiming } from '@/constants/motion';
import { Fonts, Radius, Spacing, TextPresets, getAppColors, Gutter } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useAutoSave } from '@/hooks/use-auto-save';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useReminderPreferences } from '@/hooks/use-reminder-preferences';
import { forgetAlarmSound, isAlarmSoundChoiceOn, readAlarmSound } from '@/lib/alarm-sound';
import { getSoundLabel } from '@/lib/alarm-sound-plan';
import { clearAlarmTestResult, readAlarmTestResult } from '@/lib/alarm-test';
import { type AlarmTestResult, getAlarmTestSummary } from '@/lib/alarm-test-plan';
import { formatAlarmTime, hydrateAlarmRuntimeForCurrentUser, readAlarmStore, readLocalAlarmStore, resetAlarmStore } from '@/lib/alarms';
import { readUsageSharingPreference, saveUsageSharingPreference } from '@/lib/analytics';
import type { AlarmAccess } from '@/lib/attention-plan';
import { BEDTIME_HOUR } from '@/lib/bedtime-check-plan';
import { syncCrashReports } from '@/lib/crash-reports';
import { legalLinks, openLegalLink } from '@/lib/legal-links';
import { clearDayOffRecords } from '@/lib/day-off';
import {
  ExactAlarmAccessState,
  getExactAlarmAccessState,
  openExactAlarmSettingsAsync,
} from '@/lib/exact-alarm-access';
import { haptics } from '@/lib/haptics';
import {
  LiveActivityAvailability,
  getLiveActivityAvailability,
  readLiveActivityPreference,
  saveLiveActivityPreference,
  syncCheckpointLiveActivity,
} from '@/lib/live-activity';
import { clearMissReasons } from '@/lib/miss-reasons';
import {
  type NotificationPreferences,
  NotificationPermissionState,
  cancelAllCheckpointNotificationsAsync,
  ensureNotificationPermissionsAsync,
  getNotificationPermissionState,
  isNotificationPermissionEnabled,
  openNotificationSettingsAsync,
  readNotificationPreferences,
  syncWeeklyReviewReminderAsync,
} from '@/lib/notifications';
import { clearRingRecord, readRings } from '@/lib/ring-record';
import { isRingTestAvailable } from '@/lib/ring-test-access';
import { usesAppleSignIn } from '@/lib/social/account-deletion-plan';
import { clearMyRemoteCheckpointData } from '@/lib/social/alarms';
import { deleteMyAccount } from '@/lib/social/delete-account';
import {
  createSuggestedDisplayName,
  createSuggestedHandle,
  getMetadataString,
  normalizeHandle,
} from '@/lib/social/profile-defaults';
import { isHandleConflictError } from '@/lib/social/profile';
import { registerSignedInDevicePushToken } from '@/lib/social/push';
import type { UpsertSocialProfileInput } from '@/lib/social/types';
import { resetSocialSyncState } from '@/lib/social/queue';
import { GUEST_STORAGE_SCOPE, getActiveStorageScope } from '@/lib/storage';
import { type WeekRecord as WeekRecordDays, getWeekRecord } from '@/lib/week-marks';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { useSocialSession } from '@/providers/social-session-provider';

type FormFeedbackTone = 'success' | 'danger' | 'warning';
type ProfileFieldErrors = {
  displayName?: string;
  handle?: string;
};
type FormFeedback = {
  tone: FormFeedbackTone;
  message: string;
};
type SettingsPanel = 'account' | 'notifications' | 'alarms' | 'camera' | 'reminders' | null;
type ReminderName = keyof NotificationPreferences;
const DEFAULT_CIRCLE_ALERTS = { allowCircleNotifications: true, allowMissedAlarmAlerts: true };
const DEFAULT_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

function getProviderLabel(user: User | null | undefined) {
  const provider = typeof user?.app_metadata?.provider === 'string' ? user.app_metadata.provider : null;

  if (provider === 'apple') {
    return 'Apple';
  }

  if (provider === 'google') {
    return 'Google';
  }

  return null;
}

function getAccountLabel(user: User | null) {
  return user?.email ?? getMetadataString(user, 'email') ?? `${getProviderLabel(user) ?? 'Connected'} account`;
}

function getProfileErrors({
  displayName,
  handle,
}: {
  displayName: string;
  handle: string;
}): ProfileFieldErrors {
  const trimmedDisplayName = displayName.trim();
  const normalizedHandle = normalizeHandle(handle);
  const errors: ProfileFieldErrors = {};

  if (!trimmedDisplayName) {
    errors.displayName = 'Add the name your circle will recognize.';
  }

  if (!normalizedHandle) {
    errors.handle = 'Choose a handle for circles and the activity feed.';
  } else if (normalizedHandle.length < 3) {
    errors.handle = 'Use at least 3 letters or numbers.';
  }

  return errors;
}

function getFriendlyProfileError(error: unknown) {
  return isHandleConflictError(error)
    ? 'That handle is already taken. Try another one.'
    : 'Your profile couldn’t be saved. Check your connection and try again.';
}

function hasErrors(errors: Record<string, string | undefined>) {
  return Object.values(errors).some(Boolean);
}

function getFeedbackColors(tone: FormFeedbackTone, colors: ReturnType<typeof getAppColors>) {
  if (tone === 'danger') {
    return {
      backgroundColor: colors.dangerSurface,
      borderColor: colors.danger,
      textColor: colors.danger,
    };
  }

  if (tone === 'warning') {
    return {
      backgroundColor: colors.warningSurface,
      borderColor: colors.warning,
      textColor: colors.warning,
    };
  }

  return {
    backgroundColor: colors.successSurface,
    borderColor: colors.success,
    textColor: colors.success,
  };
}

/** Nothing until the phone has answered, so a row never says "Not set" by mistake. */
function getNotificationPermissionLabel(state: NotificationPermissionState | null) {
  switch (state) {
    case null:
      return undefined;
    case 'granted':
      return 'Allowed';
    case 'provisional':
      return 'Quietly allowed';
    case 'denied':
      return 'Blocked';
    default:
      return 'Not asked yet';
  }
}

function getNotificationPermissionTone(state: NotificationPermissionState) {
  switch (state) {
    case 'granted':
      return 'success' as const;
    case 'provisional':
      return 'primary' as const;
    case 'denied':
      return 'danger' as const;
    default:
      return 'warning' as const;
  }
}

const ALARM_ACCESS_COPY: Record<
  Exclude<AlarmAccess, 'unsupported'>,
  { label: string; tone: 'success' | 'warning' | 'danger'; description: string }
> = {
  granted: { label: 'On', tone: 'success', description: 'Alarms can ring even on silent or in Focus.' },
  denied: { label: 'Off', tone: 'danger', description: 'Turn on alarms to ring through silent mode. Reminders need notifications.' },
  undetermined: {
    label: 'Not asked yet',
    tone: 'warning',
    description: 'Allow alarms so checkpoints can ring even on silent.',
  },
};

function formatTestDate(ms: number) {
  return new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function getCameraPermissionLabel(permission: ReturnType<typeof useCameraPermissions>[0]) {
  if (!permission) {
    return undefined;
  }

  if (permission.granted) {
    return 'Allowed';
  }

  if (permission.canAskAgain === false) {
    return 'Blocked';
  }

  return 'Not asked yet';
}

export default function AccountScreen() {
  const router = useRouter();
  const { alert, confirm } = useAppDialog();
  const colors = getAppColors(useColorScheme());
  const {
    configured,
    isLoading,
    isProfileLoading,
    profile,
    profileError,
    refreshProfile,
    saveProfile,
    signOut,
    user,
  } = useSocialSession();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const { access: alarmAccess, request: requestAlarmAccess } = useAlarmAttention();
  const alarmAccessCopy = alarmAccess !== 'unsupported' ? ALARM_ACCESS_COPY[alarmAccess] : null;
  const [alarmTestResult, setAlarmTestResult] = useState<AlarmTestResult | null>(null);
  const [week, setWeek] = useState<WeekRecordDays | null>(null);
  const [alarmSoundLabel, setAlarmSoundLabel] = useState<string>();
  /** What the form was last filled with, to tell what someone has typed since. */
  const hydratedFormRef = useRef<{ displayName: string; handle: string; key: string; userId?: string } | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [isProfileSubmitting, setIsProfileSubmitting] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [hasAttemptedProfileSubmit, setHasAttemptedProfileSubmit] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<FormFeedback | null>(null);
  const [notificationPermissionState, setNotificationPermissionState] =
    useState<NotificationPermissionState | null>(null);
  const [exactAlarmAccessState, setExactAlarmAccessState] = useState<ExactAlarmAccessState>('unsupported');
  const [liveActivityAvailability, setLiveActivityAvailability] =
    useState<LiveActivityAvailability>('unsupported');
  const [liveActivitiesEnabled, setLiveActivitiesEnabled] = useState(true);
  const [sharesUsage, setSharesUsage] = useState(true);
  const [isReminderPreferencesLoading, setIsReminderPreferencesLoading] = useState(true);
  const reminderScopeRef = useRef<string | null>(null);
  const [reminderFeedback, setReminderFeedback] = useState<FormFeedback | null>(null);
  const [lastChangedReminder, setLastChangedReminder] = useState<ReminderName | null>(null);
  const [circleAlertFeedback, setCircleAlertFeedback] = useState<FormFeedback | null>(null);
  const [dataFeedback, setDataFeedback] = useState<FormFeedback | null>(null);
  const [isExportingData, setIsExportingData] = useState(false);
  const [isDeletingData, setIsDeletingData] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const isDataActionRunningRef = useRef(false);
  const isDataBusy = isExportingData || isDeletingData || isDeletingAccount;
  const [deviceFeedback, setDeviceFeedback] = useState<FormFeedback | null>(null);
  const [activeSettingsPanel, setActiveSettingsPanel] = useState<SettingsPanel>(null);
  const { panel } = useLocalSearchParams<{ panel?: string }>();

  const [linkedPanel, setLinkedPanel] = useState<string>();

  // The bedtime check links to the camera switch.
  if (panel !== linkedPanel) {
    setLinkedPanel(panel);
    if (panel === 'camera') setActiveSettingsPanel('camera');
  }

  // Cleared, so the same link works again later.
  useEffect(() => {
    if (panel) router.setParams({ panel: undefined });
  }, [panel, router]);

  const suggestedDisplayName = createSuggestedDisplayName(user);
  const suggestedHandle = createSuggestedHandle(user);
  const signedInAccountLabel = getAccountLabel(user);

  const latestProfileRef = useRef(profile);
  const profileSavesRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    latestProfileRef.current = profile;
  }, [profile]);

  /**
   * The server always gets the whole profile, so saves run one by one and each starts from the last.
   * A switch never takes a half-typed name with it.
   */
  const saveProfilePart = (part: Partial<UpsertSocialProfileInput>) => {
    const save = async () => {
      const current = latestProfileRef.current;
      latestProfileRef.current = await saveProfile({
        displayName: current?.displayName.trim() || suggestedDisplayName,
        handle: current?.handle || suggestedHandle,
        avatarUrl: current?.avatarUrl,
        timezone: current?.timezone.trim() || DEFAULT_TIMEZONE,
        allowCircleNotifications: current?.allowCircleNotifications ?? true,
        allowMissedAlarmAlerts: current?.allowMissedAlarmAlerts ?? true,
        ...part,
      });
    };
    const result = profileSavesRef.current.then(save);
    profileSavesRef.current = result.catch(() => null);
    return result;
  };

  const {
    beginLoad: beginLoadingCircleAlerts,
    change: changeCircleAlerts,
    value: circleAlerts,
  } = useAutoSave({
    initial: DEFAULT_CIRCLE_ALERTS,
    save: saveProfilePart,
    onFail: () => {
      const message = 'That couldn’t be saved, so it’s back to how it was. Check your connection and try again.';
      haptics.error();
      setCircleAlertFeedback({ tone: 'danger', message });
      AccessibilityInfo.announceForAccessibility(message);
    },
  });

  useEffect(() => {
    const key = `${user?.id ?? 'signed-out'}:${profile?.updatedAt ?? 'no-profile'}`;
    const previous = hydratedFormRef.current;

    if (previous?.key === key) {
      return;
    }

    const isSomeoneElse = !previous || previous.userId !== user?.id;
    const next = {
      displayName: profile?.displayName ?? suggestedDisplayName,
      handle: profile?.handle ?? suggestedHandle,
    };
    hydratedFormRef.current = { ...next, key, userId: user?.id };

    // A switch that saves updates the profile too, and must not wipe what is being typed.
    const keepTyped = (stored: string, before?: string) => (typed: string) =>
      isSomeoneElse || typed === before ? stored : typed;
    setDisplayName(keepTyped(next.displayName, previous?.displayName));
    setHandle(keepTyped(next.handle, previous?.handle));
    beginLoadingCircleAlerts()(
      {
        allowCircleNotifications: profile?.allowCircleNotifications ?? true,
        allowMissedAlarmAlerts: profile?.allowMissedAlarmAlerts ?? true,
      },
      { isSomeoneElse }
    );

    if (isSomeoneElse) {
      setProfileFeedback(null);
      setCircleAlertFeedback(null);
      setHasAttemptedProfileSubmit(false);
    }
  }, [beginLoadingCircleAlerts, profile, suggestedDisplayName, suggestedHandle, user?.id]);

  const profileErrors = getProfileErrors({
    displayName,
    handle,
  });
  const normalizedHandle = normalizeHandle(handle);
  const isProfileChanged =
    !profile || displayName.trim() !== profile.displayName.trim() || normalizedHandle !== profile.handle;
  const circleAlertFeedbackColors = circleAlertFeedback ? getFeedbackColors(circleAlertFeedback.tone, colors) : null;
  const profileFeedbackColors = profileFeedback ? getFeedbackColors(profileFeedback.tone, colors) : null;
  const reminderFeedbackColors = reminderFeedback ? getFeedbackColors(reminderFeedback.tone, colors) : null;
  const dataFeedbackColors = dataFeedback ? getFeedbackColors(dataFeedback.tone, colors) : null;
  const deviceFeedbackColors = deviceFeedback ? getFeedbackColors(deviceFeedback.tone, colors) : null;

  useEffect(() => {
    if (!dataFeedback || dataFeedback.tone !== 'success') {
      return;
    }

    const timeoutId = setTimeout(() => {
      setDataFeedback(null);
    }, 4500);

    return () => {
      clearTimeout(timeoutId);
    };
  }, [dataFeedback]);

  const handleHelper =
    normalizedHandle.length >= 3
      ? `Circle members will see @${normalizedHandle}.`
      : 'Unique @name for circles and activity. Lowercase letters, numbers, and underscores.';
  const notificationPermissionLabel = getNotificationPermissionLabel(notificationPermissionState);
  const cameraPermissionLabel = getCameraPermissionLabel(cameraPermission);

  const refreshPermissionStates = useCallback(async () => {
    const [permissionState, exactAlarmState] = await Promise.all([
      getNotificationPermissionState(),
      getExactAlarmAccessState(),
    ]);

    setNotificationPermissionState(permissionState);
    setExactAlarmAccessState(exactAlarmState);
    setLiveActivityAvailability(getLiveActivityAvailability());

    // The only warnings say that notifications are blocked.
    if (isNotificationPermissionEnabled(permissionState)) {
      setReminderFeedback((current) => (current?.tone === 'warning' ? null : current));
    }
    // The setters never change. Without them here, React Compiler skips this screen.
  }, [setExactAlarmAccessState, setLiveActivityAvailability, setNotificationPermissionState, setReminderFeedback]);

  const {
    beginLoad: beginLoadingReminders,
    change: changeReminderPreferences,
    value: reminderPreferences,
  } = useReminderPreferences({
    onPermissionState: setNotificationPermissionState,
    onProblem: (tone, message) => {
      if (tone === 'danger') haptics.error();
      else haptics.warning();
      setReminderFeedback({ tone, message });
      AccessibilityInfo.announceForAccessibility(message);
    },
  });

  const changeReminder = <Name extends ReminderName>(name: Name, value: NotificationPreferences[Name]) => {
    setReminderFeedback(null);
    setLastChangedReminder(name);
    void changeReminderPreferences({ [name]: value } as Pick<NotificationPreferences, Name>);
  };

  // The panel is taller than the screen, so a problem shows right under what was tapped.
  const renderReminderFeedback = (name: ReminderName) =>
    lastChangedReminder === name && reminderFeedback && reminderFeedbackColors ? (
      <View style={styles.reminderFeedback}>
        <FeedbackMessage colors={reminderFeedbackColors} message={reminderFeedback.message} />
        {reminderFeedback.tone === 'warning' ? (
          <AppButton
            label="Open Settings"
            onPress={() => void openNotificationSettingsAsync().catch(() => null)}
            size="compact"
            style={styles.feedbackAction}
            variant="secondary"
          />
        ) : null}
      </View>
    ) : null;

  const loadReminderSettings = useCallback(async () => {
    const showReminderPreferences = beginLoadingReminders();

    try {
      const [storedPreferences, scope, liveActivityPreference, usagePreference, testResult, store, alarmSound] = await Promise.all([
        readNotificationPreferences(),
        getActiveStorageScope(),
        readLiveActivityPreference(),
        readUsageSharingPreference(),
        readAlarmTestResult(),
        readLocalAlarmStore().catch(() => null),
        readAlarmSound().catch(() => null),
        refreshPermissionStates(),
      ]);

      setAlarmTestResult(testResult);
      setWeek(store && getWeekRecord(store, new Date()));
      setAlarmSoundLabel(alarmSound ? getSoundLabel(alarmSound) : undefined);

      setLiveActivitiesEnabled(liveActivityPreference);
      setSharesUsage(usagePreference);

      const isSomeoneElse = reminderScopeRef.current !== scope;
      reminderScopeRef.current = scope;
      showReminderPreferences(storedPreferences, { isSomeoneElse });
      setReminderFeedback(null);
    } finally {
      setIsReminderPreferencesLoading(false);
    }
  }, [beginLoadingReminders, refreshPermissionStates]);

  // Another screen can turn on the last call or change who is signed in.
  useFocusEffect(
    useCallback(() => {
      void loadReminderSettings();
    }, [loadReminderSettings])
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        // A permission prompt also ends here, in the middle of saving.
        void refreshPermissionStates();
      }
    });

    return () => subscription.remove();
  }, [refreshPermissionStates]);

  const handleSaveProfile = async () => {
    setHasAttemptedProfileSubmit(true);

    if (hasErrors(profileErrors)) {
      haptics.error();
      setProfileFeedback(null);
      return;
    }

    const trimmedDisplayName = displayName.trim();

    setIsProfileSubmitting(true);
    setProfileFeedback(null);

    try {
      await saveProfilePart({ displayName: trimmedDisplayName, handle: normalizedHandle });
      setDisplayName((typed) => (typed.trim() === trimmedDisplayName ? trimmedDisplayName : typed));
      setHasAttemptedProfileSubmit(false);
      Keyboard.dismiss();
      haptics.success();
      // The button leaves once everything is saved, which VoiceOver can't tell.
      AccessibilityInfo.announceForAccessibility('Profile saved.');
    } catch (error) {
      haptics.error();
      setProfileFeedback({
        tone: 'danger',
        message: getFriendlyProfileError(error),
      });
    } finally {
      setIsProfileSubmitting(false);
    }
  };

  const signOutAccount = async () => {
    setIsSigningOut(true);
    setProfileFeedback(null);

    try {
      await cancelAllCheckpointNotificationsAsync();
      await signOut();
      await forgetAlarmSound().catch(() => null);
      void loadReminderSettings().catch(() => null);
      await syncWeeklyReviewReminderAsync(undefined, { requestPermissions: false }).catch(() => null);
      setActiveSettingsPanel(null);
    } catch (error) {
      haptics.error();
      setProfileFeedback({
        tone: 'danger',
        message: error instanceof Error ? error.message : 'Sign out could not be completed right now.',
      });
    } finally {
      setIsSigningOut(false);
    }
  };

  const handleSignOut = async () => {
    const shouldSignOut = await confirm({
      confirmLabel: 'Sign out',
      description: 'Sync and circles will disconnect on this device. Your local checkpoints will stay here.',
      icon: 'log-out-outline',
      title: 'Sign out?',
      tone: 'warning',
    });

    if (shouldSignOut) {
      haptics.warning();
      await signOutAccount();
    }
  };

  const handleRequestCameraAccess = async () => {
    setDeviceFeedback(null);

    if (cameraPermission?.canAskAgain === false) {
      await Linking.openSettings();
      return;
    }

    const nextPermission = await requestCameraPermission();

    if (nextPermission.granted) {
      haptics.success();
    } else {
      haptics.warning();
    }

    setDeviceFeedback({
      tone: nextPermission.granted ? 'success' : 'warning',
      message: nextPermission.granted
        ? 'Camera access is ready for proof-code scanning.'
        : 'Camera access is still unavailable. Enable it in device settings before linking or clearing a checkpoint.',
    });
  };

  const handleRequestAlarmAccess = async () => {
    if (alarmAccess === 'denied') {
      await Linking.openSettings();
      return;
    }

    try {
      const answer = await requestAlarmAccess();
      if (answer === 'granted') {
        haptics.success();
      } else if (answer === 'undetermined') {
        await Linking.openSettings();
      } else {
        haptics.warning();
      }
    } catch {
      haptics.error();
    }
  };

  const handleToggleLiveActivities = async (enabled: boolean) => {
    if (enabled && getLiveActivityAvailability() === 'disabled-by-system') {
      // iOS owns this switch; send the user to Checkpoint Alarm's settings page.
      void Linking.openSettings();
      return;
    }

    setLiveActivitiesEnabled(enabled);

    try {
      await saveLiveActivityPreference(enabled);

      if (enabled) {
        const store = await readLocalAlarmStore();
        await syncCheckpointLiveActivity(store.alarms);
      }
    } catch {
      setLiveActivitiesEnabled(!enabled);
      haptics.error();
    }
  };

  const handleToggleUsageSharing = async (enabled: boolean) => {
    setSharesUsage(enabled);

    try {
      await saveUsageSharingPreference(enabled);
      await syncCrashReports();
    } catch {
      setSharesUsage(!enabled);
      haptics.error();
    }
  };

  const handleRequestNotificationAccess = async () => {
    setReminderFeedback(null);
    setActiveSettingsPanel('notifications');

    try {
      if (notificationPermissionState === 'denied' || notificationPermissionState === 'provisional') {
        await Linking.openSettings();
        return;
      }

      const granted = await ensureNotificationPermissionsAsync();
      const nextPermissionState = await getNotificationPermissionState();
      setNotificationPermissionState(nextPermissionState);
      if (granted) {
        haptics.success();
        void hydrateAlarmRuntimeForCurrentUser({ force: true }).catch(() => null);
        void registerSignedInDevicePushToken().catch(() => null);
      } else {
        haptics.warning();
      }
      setReminderFeedback({
        tone: granted ? 'success' : 'warning',
        message: granted
          ? 'Notifications are ready for checkpoint reminders and optional alerts.'
          : 'Notifications are still blocked. You can re-enable them from device settings.',
      });
    } catch (error) {
      haptics.error();
      setReminderFeedback({
        tone: 'danger',
        message: error instanceof Error ? error.message : 'Notification access could not be updated right now.',
      });
    }
  };

  /** Keeps a second tap from starting again, also while a question is still open. */
  const runDataAction = async (action: () => Promise<void>) => {
    if (isDataActionRunningRef.current) {
      return;
    }

    isDataActionRunningRef.current = true;

    try {
      await action();
    } finally {
      isDataActionRunningRef.current = false;
    }
  };

  const handleExportData = async () => {
    setIsExportingData(true);
    setDataFeedback(null);

    try {
      const [store, notificationPreferences, storageScope, ringRecord, alarmTest] = await Promise.all([
        readAlarmStore(),
        readNotificationPreferences(),
        getActiveStorageScope(),
        readRings(),
        readAlarmTestResult(),
      ]);
      const exportedData = {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        storageScope,
        sync: {
          configured,
          signedIn: Boolean(user),
          account: user ? getAccountLabel(user) : null,
          profile: profile
            ? {
                displayName: profile.displayName,
                handle: profile.handle,
                timezone: profile.timezone,
                allowCircleNotifications: profile.allowCircleNotifications,
                allowMissedAlarmAlerts: profile.allowMissedAlarmAlerts,
              }
            : null,
        },
        notificationPreferences,
        store,
        ringRecord,
        alarmTest,
      };
      const serializedData = JSON.stringify(exportedData, null, 2);

      const shareResult = await Share.share({
        title: 'Checkpoint Alarm export',
        message: serializedData,
      });

      // Closing the share sheet resolves too; don't report an export that never left the device.
      if (shareResult.action === Share.dismissedAction) {
        return;
      }

      haptics.success();
      setDataFeedback({
        tone: 'success',
        message: 'Data export prepared. It was not copied to the clipboard.',
      });
    } catch (error) {
      haptics.error();
      setDataFeedback({
        tone: 'danger',
        message: error instanceof Error ? error.message : 'Data export could not be prepared right now.',
      });
    } finally {
      setIsExportingData(false);
    }
  };

  const deleteCheckpointData = async () => {
    setIsDeletingData(true);
    setDataFeedback(null);

    try {
      if (user) {
        await clearMyRemoteCheckpointData();
      } else if ((await getActiveStorageScope()) !== GUEST_STORAGE_SCOPE) {
        // Signed in, but the session can't be renewed offline. The account's copy would come back later.
        throw new Error('Your account can’t be reached, so nothing was deleted. Check your connection and try again.');
      }
      await Promise.all([
        resetAlarmStore(),
        resetSocialSyncState(),
        clearDayOffRecords(),
        clearMissReasons(),
        clearAlarmTestResult(),
      ]);
      await forgetAlarmSound();
      // Last, because removing the checkpoints still adds to it.
      await clearRingRecord();
      await loadReminderSettings();
      haptics.success();
      setDataFeedback({
        tone: 'success',
        message: user
          ? 'Checkpoint data was deleted for this account and device.'
          : 'Local checkpoint data was deleted from this device.',
      });
    } catch (error) {
      haptics.error();
      setDataFeedback({
        tone: 'danger',
        message: error instanceof Error ? error.message : 'Data could not be deleted right now.',
      });
    } finally {
      setIsDeletingData(false);
    }
  };

  const handleDeleteData = async () => {
    const shouldDelete = await confirm({
      confirmLabel: 'Delete checkpoint data',
      description: user
        ? 'Permanently clear checkpoints, history, sync state, and notifications from this device and account. Your profile and circle memberships will remain.'
        : 'Permanently clear checkpoints, check-in history, sync state, and notifications from this device.',
      icon: 'trash-outline',
      title: 'Delete checkpoint data?',
      tone: 'danger',
    });

    if (shouldDelete) {
      haptics.warning();
      await deleteCheckpointData();
    }
  };

  const deleteAccount = async () => {
    setIsDeletingAccount(true);
    setDataFeedback(null);

    try {
      const accountScope = user?.id;
      let result = await deleteMyAccount();

      if (result.status === 'apple_failed') {
        const shouldContinue = await confirm({
          confirmLabel: 'Delete anyway',
          description: `${
            result.wrongAccount
              ? 'That isn’t the Apple Account you signed in with, so nothing was deleted.'
              : 'Apple couldn’t confirm it’s you, so nothing was deleted.'
          } You can delete your account anyway, then remove Checkpoint Alarm from Sign in with Apple in your iPhone’s Settings.`,
          icon: 'person-remove-outline',
          title: 'Delete without Apple?',
          tone: 'danger',
        });

        if (!shouldContinue) {
          return;
        }

        result = await deleteMyAccount({ keepAppleLink: true });
      }

      if (result.status !== 'deleted') {
        return;
      }

      // Again, because removing the checkpoints may have added to it, and the phone's log is not per account.
      await clearRingRecord(accountScope ? [accountScope, GUEST_STORAGE_SCOPE] : [GUEST_STORAGE_SCOPE]).catch(() => null);
      await syncWeeklyReviewReminderAsync(undefined, { requestPermissions: false }).catch(() => null);
      setActiveSettingsPanel(null);
      await loadReminderSettings();
      haptics.success();
      await alert({
        description: result.appleLinkKept
          ? 'Your account and its data are gone. To finish, open Settings on your iPhone, tap your name, then Sign in with Apple, and remove Checkpoint Alarm.'
          : 'Your account and its data are gone. You can keep using Checkpoint Alarm without one.',
        icon: 'checkmark-circle-outline',
        title: 'Account deleted',
      });
    } catch (error) {
      haptics.error();
      setDataFeedback({
        tone: 'danger',
        message: error instanceof Error ? error.message : 'Your account couldn’t be deleted right now.',
      });
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const handleDeleteAccount = async () => {
    const shouldDelete = await confirm({
      confirmLabel: 'Delete account',
      description: `This permanently deletes your account, profile, checkpoints and history, here and on our server. Circles you own go to another member. You can’t undo this.${
        usesAppleSignIn(user) && Platform.OS === 'ios' ? ' Apple will ask you to confirm.' : ''
      }`,
      icon: 'person-remove-outline',
      title: 'Delete your account?',
      tone: 'danger',
    });

    if (shouldDelete) {
      haptics.warning();
      await deleteAccount();
    }
  };

  const handleOpenHelp = async (address: string) => {
    try {
      await openLegalLink(address);
    } catch {
      void alert({
        title: 'Couldn’t open that',
        description: `You can find it at ${address}`,
        tone: 'warning',
      });
    }
  };

  // Store builds leave out what isn't set. Test builds show what is still missing.
  const helpRows = [
    { address: legalLinks.privacyUrl, subtitle: 'What is kept, and who can see it', title: 'Privacy policy' },
    { address: legalLinks.termsUrl, subtitle: 'The rules for using the app and circles', title: 'Terms of use' },
    { address: legalLinks.supportEmail, subtitle: legalLinks.supportEmail ?? 'By email', title: 'Contact us' },
  ].filter(({ address }) => address || isRingTestAvailable);

  // Blank while the session loads, so nobody signed in is told their checkpoints are only here.
  const personLine = user
    ? profile?.handle
      ? `@${profile.handle}`
      : signedInAccountLabel
    : isLoading
      ? undefined
      : 'Your checkpoints stay on this phone.';

  return (
    <AppScreen hasDock contentStyle={styles.flowContent} keyboardAware>
      <FlowTopBar subtitle={personLine} title={profile?.displayName.trim() || 'You'} />

      {/* The week is the way to History too, so the row only stands in while there is nothing to count. */}
      {week && week.countedDays > 0 ? (
        <WeekRecord isFirst onPress={() => router.push('/history')} record={week} />
      ) : (
        <GlassSurface style={[styles.settingsList, styles.firstList]}>
          <SettingsRow
            subtitle="Check-ins, misses and how each week went"
            title="Your history"
            onPress={() => router.push('/history')}
          />
        </GlassSurface>
      )}

      <SettingsSectionLabel>Account</SettingsSectionLabel>
      <GlassSurface style={styles.settingsList}>
        <SettingsRow
          isExpanded={user ? activeSettingsPanel === 'account' : undefined}
          subtitle={user ? signedInAccountLabel : 'Optional · backup, sync, and circles'}
          title={user ? 'Signed in' : 'Sync & account'}
          value={user ? 'Manage' : configured ? undefined : 'Unavailable'}
          onPress={() => {
            if (user) {
              setActiveSettingsPanel(activeSettingsPanel === 'account' ? null : 'account');
              return;
            }

            router.push('/sync');
          }}
        />
        {activeSettingsPanel === 'account' ? (
          <View style={styles.settingsDetailSlot}>
            <AppCard tone="transparent" variant="inline" style={styles.settingsDetailCard}>
              {configured && isLoading ? (
                <LoadingBlock description="Checking your profile." layout="compact" title="Loading account" />
              ) : !configured || !user ? (
                <SettingsPanelHeader
                  title="Your checkpoints stay on your device"
                  description="Sync and circles are optional."
                />
              ) : isProfileLoading && !profile ? (
                <LoadingBlock description="Loading profile details." layout="compact" title="Loading profile" />
              ) : profileError && !profile ? (
                <StateCard
                  actionLabel="Try again"
                  description={profileError}
                  onAction={() => {
                    void refreshProfile();
                  }}
                  title="Your profile didn’t load"
                  tone="danger"
                />
              ) : (
                <>
                  <AccountSettingsGroup
                    description="How people in your circles see you."
                    title="Profile">
                    <AppInput
                      autoCapitalize="words"
                      containerStyle={styles.profileField}
                      error={hasAttemptedProfileSubmit ? profileErrors.displayName : undefined}
                      label="Display name"
                      onChangeText={(value) => {
                        setDisplayName(value);
                        setProfileFeedback(null);
                      }}
                      placeholder="Early Riser"
                      value={displayName}
                    />
                    <View>
                      <AppInput
                        autoCapitalize="none"
                        autoCorrect={false}
                        containerStyle={styles.profileField}
                        error={hasAttemptedProfileSubmit ? profileErrors.handle : undefined}
                        helper={hasAttemptedProfileSubmit && profileErrors.handle ? undefined : handleHelper}
                        label="Handle"
                        onChangeText={(value) => {
                          setHandle(normalizeHandle(value));
                          setProfileFeedback(null);
                        }}
                        placeholder="early_riser"
                        value={handle}
                      />
                      {/* Other people see these, and a handle can be taken, so they wait for a tap. */}
                      <DisclosureContent expanded={isProfileChanged}>
                        <AppButton
                          busy={isProfileSubmitting}
                          busyLabel="Saving"
                          label="Save"
                          onPress={handleSaveProfile}
                          style={styles.profileSave}
                        />
                      </DisclosureContent>
                    </View>
                    {profileFeedback && profileFeedbackColors ? (
                      <FeedbackMessage colors={profileFeedbackColors} message={profileFeedback.message} />
                    ) : null}
                  </AccountSettingsGroup>

                  <AccountSettingsGroup
                    description="What you hear about on this device."
                    title="Circle alerts">
                    <PreferenceSwitch
                      label="Circle activity"
                      description="Invites, check-ins and messages."
                      value={circleAlerts.allowCircleNotifications}
                      onValueChange={(value) => {
                        setCircleAlertFeedback(null);
                        void changeCircleAlerts({ allowCircleNotifications: value });
                      }}
                    />
                    <PreferenceSwitch
                      label="Missed checkpoints"
                      description="When someone in a circle misses one they share."
                      value={circleAlerts.allowMissedAlarmAlerts}
                      onValueChange={(value) => {
                        setCircleAlertFeedback(null);
                        void changeCircleAlerts({ allowMissedAlarmAlerts: value });
                      }}
                    />
                  </AccountSettingsGroup>
                  {circleAlertFeedback && circleAlertFeedbackColors ? (
                    <FeedbackMessage colors={circleAlertFeedbackColors} message={circleAlertFeedback.message} />
                  ) : null}
                  {profileError ? <Text style={[TextPresets.body, { color: colors.danger }]}>{profileError}</Text> : null}
                  <Pressable
                    accessibilityLabel={isSigningOut ? 'Signing out' : 'Sign out'}
                    accessibilityRole="button"
                    accessibilityState={{ busy: isSigningOut, disabled: isSigningOut }}
                    disabled={isSigningOut}
                    onPress={handleSignOut}
                    style={({ pressed }) => [
                      styles.signOutAction,
                      { borderTopColor: colors.line, opacity: pressed ? 0.6 : 1 },
                    ]}>
                    <View style={styles.signOutHeading}>
                      <Text style={[styles.signOutTitle, { color: colors.danger }]}>Sign out</Text>
                      {isSigningOut ? <Spinner color={colors.danger} size={18} /> : null}
                    </View>
                    <Text style={[styles.signOutDescription, { color: colors.textSoft }]}>
                      Sync and circles stop on this device.
                    </Text>
                  </Pressable>
                </>
              )}
            </AppCard>
          </View>
        ) : null}
        {user ? (
          <SettingsRow
            subtitle="People you don’t see or hear from"
            title="Blocked people"
            onPress={() => router.push('/blocked')}
          />
        ) : null}
      </GlassSurface>

      <SettingsSectionLabel>{alarmAccessCopy ? 'Alarms and reminders' : 'Reminders'}</SettingsSectionLabel>
      <GlassSurface style={styles.settingsList}>
        {alarmAccessCopy && isAlarmSoundChoiceOn() ? (
          <SettingsRow
            hidesSubtitle
            subtitle="What every alarm on this phone plays"
            title="Alarm sound"
            value={alarmSoundLabel}
            onPress={() => router.push('/alarm-sound' as Href)}
          />
        ) : null}
        {alarmAccessCopy ? (
          <SettingsRow
            subtitle={getAlarmTestSummary(alarmTestResult, formatTestDate) ?? "Try an alarm in 10 seconds"}
            title="Test my alarm"
            onPress={() => router.push('/test-alarm' as Href)}
          />
        ) : null}
        <SettingsRow
          isExpanded={activeSettingsPanel === 'reminders'}
          subtitle={isReminderPreferencesLoading ? 'Sound and extra reminders' : getReminderSummary(reminderPreferences)}
          title="Reminders"
          onPress={() => setActiveSettingsPanel(activeSettingsPanel === 'reminders' ? null : 'reminders')}
        />
        {activeSettingsPanel === 'reminders' ? (
          <View style={styles.settingsDetailSlot}>
            <AppCard tone="transparent" variant="inline" style={styles.settingsDetailCard}>
              {isReminderPreferencesLoading ? (
                <SpinnerText label="Loading your reminders" textStyle={styles.helperCaption} />
              ) : (
                <>
                  <PreferenceSwitch
                    isFirst
                    label="Last call"
                    description="A second reminder before the window closes."
                    value={reminderPreferences.urgencyRemindersEnabled}
                    onValueChange={(value) => changeReminder('urgencyRemindersEnabled', value)}
                  />
                  {renderReminderFeedback('urgencyRemindersEnabled')}
                  <PreferenceSwitch
                    label="Evening prep"
                    description="A quiet reminder the night before."
                    value={reminderPreferences.eveningReadinessRemindersEnabled}
                    onValueChange={(value) => changeReminder('eveningReadinessRemindersEnabled', value)}
                  />
                  {renderReminderFeedback('eveningReadinessRemindersEnabled')}
                  <PreferenceSwitch
                    label="Bedtime check"
                    description={`At ${formatAlarmTime(BEDTIME_HOUR, 0)}, only if the next morning had a problem when you last opened the app.`}
                    value={reminderPreferences.bedtimeCheckEnabled}
                    onValueChange={(value) => changeReminder('bedtimeCheckEnabled', value)}
                  />
                  {renderReminderFeedback('bedtimeCheckEnabled')}
                  <PreferenceSwitch
                    label="Weekly review"
                    description="How the week went, on Sunday."
                    value={reminderPreferences.weeklyReviewRemindersEnabled}
                    onValueChange={(value) => changeReminder('weeklyReviewRemindersEnabled', value)}
                  />
                  {renderReminderFeedback('weeklyReviewRemindersEnabled')}
                  <View style={styles.soundscapeSection}>
                    <View style={styles.preferenceCopy}>
                      <Text style={[styles.preferenceLabel, { color: colors.text }]}>Sound</Text>
                      <Text style={[styles.preferenceDescription, { color: colors.textSoft }]}>
                        For reminders and other notifications, not for alarms.
                      </Text>
                    </View>
                    <SoundscapePicker
                      showUrgencyHint={reminderPreferences.urgencyRemindersEnabled}
                      value={reminderPreferences.soundId ?? 'default'}
                      onChange={(soundId) => changeReminder('soundId', soundId ?? 'default')}
                    />
                  </View>
                  {renderReminderFeedback('soundId')}
                </>
              )}
            </AppCard>
          </View>
        ) : null}
      </GlassSurface>

      <SettingsSectionLabel>Permissions</SettingsSectionLabel>
      <GlassSurface style={styles.settingsList}>
        <SettingsRow
          isExpanded={activeSettingsPanel === 'notifications'}
          hidesSubtitle
          subtitle="Checkpoint reminders and circle alerts"
          title="Notifications"
          value={exactAlarmAccessState === 'inexact' ? 'Check timing' : notificationPermissionLabel}
          onPress={() => {
            if (activeSettingsPanel === 'notifications') {
              setActiveSettingsPanel(null);
              return;
            }

            setActiveSettingsPanel('notifications');
          }}
        />
        {activeSettingsPanel === 'notifications' ? (
          <View style={styles.settingsDetailSlot}>
            <AppCard tone="transparent" variant="inline" style={styles.settingsDetailCard}>
              <SettingsPanelHeader
                action={
                  notificationPermissionState && notificationPermissionLabel ? (
                    <StatusPill label={notificationPermissionLabel} tone={getNotificationPermissionTone(notificationPermissionState)} />
                  ) : undefined
                }
                title="Notifications"
                description={
                  notificationPermissionState === 'granted' || notificationPermissionState === 'provisional'
                    ? notificationPermissionState === 'provisional'
                      ? 'Notifications arrive quietly. Allow alerts in device settings for sound.'
                      : 'Alerts are allowed. Tap a reminder to check in.'
                    : 'Without notifications, checkpoints can’t remind you.'
                }
              />
              {notificationPermissionState && notificationPermissionState !== 'granted' ? (
                <AppButton
                  label={notificationPermissionState === 'undetermined' ? 'Turn on notifications' : 'Open Settings'}
                  onPress={handleRequestNotificationAccess}
                  variant="secondary"
                />
              ) : null}
              {Platform.OS === 'android' && exactAlarmAccessState !== 'unsupported' ? (
                <SettingsPanelHeader
                  title="Exact timing"
                  action={<StatusPill label={exactAlarmAccessState === 'inexact' ? 'Off' : 'Allowed'} tone={exactAlarmAccessState === 'inexact' ? 'warning' : 'success'} />}
                  description={exactAlarmAccessState === 'inexact' ? 'Reminders may arrive late.' : 'Android allows precise reminder timing.'}
                />
              ) : null}
              {Platform.OS === 'android' && exactAlarmAccessState === 'inexact' ? (
                <AppButton
                  label="Allow exact timing"
                  onPress={() => {
                    void openExactAlarmSettingsAsync();
                  }}
                  variant="secondary"
                />
              ) : null}
              {Platform.OS === 'ios' && liveActivityAvailability !== 'unsupported' ? (
                <PreferenceSwitch
                  description={
                    liveActivityAvailability === 'disabled-by-system'
                      ? 'Turned off in iOS Settings. Allow Live Activities for Checkpoint Alarm to see the countdown.'
                      : 'Shows the countdown on the Lock Screen and in the Dynamic Island.'
                  }
                  label="Live Activities"
                  onValueChange={(value) => {
                    void handleToggleLiveActivities(value);
                  }}
                  value={liveActivitiesEnabled && liveActivityAvailability === 'available'}
                />
              ) : null}
              {reminderFeedback && reminderFeedbackColors ? (
                <FeedbackMessage colors={reminderFeedbackColors} message={reminderFeedback.message} />
              ) : null}
            </AppCard>
          </View>
        ) : null}
        {alarmAccessCopy ? (
          <SettingsRow
            isExpanded={activeSettingsPanel === 'alarms'}
            hidesSubtitle
            subtitle="Checkpoints that ring even on silent"
            title="Alarms"
            value={alarmAccessCopy.label}
            onPress={() => setActiveSettingsPanel(activeSettingsPanel === 'alarms' ? null : 'alarms')}
          />
        ) : null}
        {alarmAccessCopy && activeSettingsPanel === 'alarms' ? (
          <View style={styles.settingsDetailSlot}>
            <AppCard tone="transparent" variant="inline" style={styles.settingsDetailCard}>
              <SettingsPanelHeader
                action={<StatusPill label={alarmAccessCopy.label} tone={alarmAccessCopy.tone} />}
                title="Alarms"
                description={alarmAccessCopy.description}
              />
              {alarmAccess !== 'granted' ? (
                <AppButton
                  label={alarmAccess === 'denied' ? 'Open Settings' : 'Allow alarms'}
                  onPress={handleRequestAlarmAccess}
                  variant="secondary"
                />
              ) : null}
            </AppCard>
          </View>
        ) : null}
        <SettingsRow
          isExpanded={activeSettingsPanel === 'camera'}
          hidesSubtitle
          subtitle="Scan QR and barcode proof"
          title="Camera"
          value={cameraPermissionLabel}
          onPress={() => {
            if (activeSettingsPanel === 'camera') {
              setActiveSettingsPanel(null);
              return;
            }

            setActiveSettingsPanel('camera');
          }}
        />
        {activeSettingsPanel === 'camera' ? (
          <View style={styles.settingsDetailSlot}>
            <AppCard tone="transparent" variant="inline" style={styles.settingsDetailCard}>
              <SettingsPanelHeader
                action={
                  cameraPermissionLabel ? (
                    <StatusPill label={cameraPermissionLabel} tone={cameraPermission?.granted ? 'success' : 'warning'} />
                  ) : undefined
                }
                title="Camera"
                description={
                  cameraPermission?.granted
                    ? 'Ready to scan.'
                    : 'Needed only for checkpoints you finish by scanning a code.'
                }
              />
              {!cameraPermission?.granted ? (
                <AppButton
                  label={cameraPermission?.canAskAgain === false ? 'Open Settings' : 'Allow camera'}
                  onPress={handleRequestCameraAccess}
                  variant="secondary"
                />
              ) : null}
              {deviceFeedback && deviceFeedbackColors ? (
                <FeedbackMessage colors={deviceFeedbackColors} message={deviceFeedback.message} />
              ) : null}
            </AppCard>
          </View>
        ) : null}
      </GlassSurface>

      {helpRows.length > 0 ? (
        <>
          <SettingsSectionLabel>Help and privacy</SettingsSectionLabel>
          <GlassSurface style={styles.settingsList}>
            {helpRows.map(({ address, subtitle, title }) => (
              <SettingsRow
                key={title}
                subtitle={subtitle}
                title={title}
                value={address ? undefined : 'Not set yet'}
                onPress={() => {
                  if (address) {
                    void handleOpenHelp(address);
                  }
                }}
              />
            ))}
          </GlassSurface>
        </>
      ) : null}

      <SettingsSectionLabel>Your data</SettingsSectionLabel>
      <GlassSurface style={styles.settingsList}>
        <View style={styles.settingsSwitchSlot}>
          <PreferenceSwitch
            description="Anonymous counts and crash reports that show us what to fix. Never names, notes or codes."
            isFirst
            label="Share usage"
            onValueChange={(value) => {
              void handleToggleUsageSharing(value);
            }}
            value={sharesUsage}
          />
        </View>
        <SettingsRow
          disabled={isDataBusy}
          hidesSubtitle
          subtitle="Save or transfer your data"
          title="Export data"
          busy={isExportingData}
          onPress={() => void runDataAction(handleExportData)}
        />
        <SettingsRow
          destructive
          disabled={isDataBusy}
          subtitle={user ? 'Checkpoints and history. Your account stays.' : 'Permanently delete your data'}
          title="Delete data"
          busy={isDeletingData}
          onPress={() => void runDataAction(handleDeleteData)}
        />
        {user ? (
          <SettingsRow
            destructive
            disabled={isDataBusy}
            subtitle="Your account and everything in it"
            title="Delete account"
            busy={isDeletingAccount}
            onPress={() => void runDataAction(handleDeleteAccount)}
          />
        ) : null}
      </GlassSurface>

      {dataFeedback && dataFeedbackColors ? (
        <FeedbackMessage colors={dataFeedbackColors} message={dataFeedback.message} />
      ) : null}
      {user ? (
        <Text style={[styles.localFooter, { color: colors.textSoft }]}>
          Checkpoints are kept on this device and in your account.
        </Text>
      ) : null}

      {isRingTestAvailable ? (
        <>
          <SettingsSectionLabel>Test build</SettingsSectionLabel>
          <GlassSurface style={styles.settingsList}>
            <SettingsRow
              subtitle="Check that a real alarm rings"
              title="Ring test"
              onPress={() => router.push('/ring-test')}
            />
          </GlassSurface>
        </>
      ) : null}
    </AppScreen>
  );
}

function SettingsSectionLabel({ children }: { children: ReactNode }) {
  const colors = getAppColors(useColorScheme());

  return (
    <Text accessibilityRole="header" style={[styles.sectionLabel, { color: colors.textSoft }]}>
      {children}
    </Text>
  );
}

function SettingsPanelHeader({
  action,
  description,
  title,
}: {
  action?: ReactNode;
  description: string;
  title: string;
}) {
  const colors = getAppColors(useColorScheme());

  const { width, fontScale } = useWindowDimensions();
  const isStacked = width / fontScale < 355;
  return (
    <View style={[styles.settingsPanelHeader, isStacked && styles.settingsPanelStacked]}>
      <View style={[styles.settingsPanelCopy, isStacked && styles.settingsPanelCopyStacked]}>
        <Text style={[styles.settingsPanelTitle, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.settingsPanelDescription, { color: colors.textSoft }]}>{description}</Text>
      </View>
      {action ? <View style={styles.settingsPanelAction}>{action}</View> : null}
    </View>
  );
}

function SettingsRow({
  busy = false,
  destructive = false,
  disabled = false,
  hidesSubtitle = false,
  isExpanded,
  onPress,
  subtitle,
  title,
  value,
}: {
  /** Its action is under way. A spinner stands in for the arrow. */
  busy?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  /** Keeps the explanation for screen readers when the title says enough on its own. */
  hidesSubtitle?: boolean;
  isExpanded?: boolean;
  onPress: () => void;
  subtitle: string;
  title: string;
  value?: string;
}) {
  const colors = getAppColors(useColorScheme());
  const { width, fontScale } = useWindowDimensions();
  const isStacked = fontScale >= 1.4 || width / fontScale < 355;
  const valueText = value ? (
    <Text maxFontSizeMultiplier={2.4} style={[styles.settingsValue, isStacked && styles.settingsValueStacked, { color: colors.textSoft }]}>
      {value}
    </Text>
  ) : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${subtitle}${value ? `. ${value}` : ''}${busy ? '. Working' : ''}`}
      accessibilityState={{ busy, disabled, expanded: isExpanded }}
      disabled={disabled}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.settingsRow,
        { borderTopColor: colors.line },
        pressed ? styles.rowPressed : null,
        disabled && !busy && styles.rowDisabled,
      ]}>
      <View style={styles.settingsCopy}>
        <Text maxFontSizeMultiplier={2.4} style={[styles.settingsTitle, { color: destructive ? colors.danger : colors.text }]}>{title}</Text>
        {hidesSubtitle ? null : (
          <Text style={[styles.settingsSubtitle, { color: colors.textSoft }]}>{subtitle}</Text>
        )}
        {isStacked ? valueText : null}
      </View>
      {isStacked ? null : valueText}
      {busy ? (
        <Spinner size={18} />
      ) : typeof isExpanded === 'boolean' ? (
        <SettingsDisclosureChevron color={colors.muted} expanded={isExpanded} size={17} />
      ) : (
        <Ionicons color={colors.muted} name="chevron-forward" size={17} />
      )}
    </Pressable>
  );
}

function SettingsDisclosureChevron({
  color,
  expanded,
  size,
}: {
  color: string;
  expanded: boolean;
  size: number;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const closedRotation = I18nManager.isRTL ? 90 : -90;
  const targetRotation = expanded ? 0 : closedRotation;
  const rotation = useSharedValue(targetRotation);

  useLayoutEffect(() => {
    rotation.set(reduceMotion ? targetRotation : withTiming(targetRotation, disclosureTiming));
  }, [reduceMotion, rotation, targetRotation]);

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.get()}deg` }],
  }));

  return (
    <Animated.View style={chevronStyle}>
      <Ionicons color={color} name="chevron-down" size={size} />
    </Animated.View>
  );
}

function AccountSettingsGroup({
  children,
  description,
  title,
}: {
  children: ReactNode;
  description: string;
  title: string;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={styles.accountSettingsGroup}>
      <View style={styles.accountSettingsGroupHeader}>
        <View style={styles.accountSettingsGroupCopy}>
          <Text style={[styles.accountSettingsGroupTitle, { color: colors.text }]}>{title}</Text>
          <Text style={[styles.accountSettingsGroupDescription, { color: colors.textSoft }]}>{description}</Text>
        </View>
      </View>
      <View style={styles.accountSettingsGroupBody}>{children}</View>
    </View>
  );
}

function PreferenceSwitch({
  description,
  isFirst = false,
  label,
  onValueChange,
  value,
}: {
  description: string;
  isFirst?: boolean;
  label: string;
  onValueChange: (value: boolean) => void;
  value: boolean;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View
      style={[
        styles.preferenceRow,
        { borderColor: colors.border },
        // The disclosure row above already draws the divider.
        isFirst && styles.preferenceRowFirst,
      ]}>
      <View style={styles.preferenceCopy}>
        <Text style={[styles.preferenceLabel, { color: colors.text }]}>{label}</Text>
        <Text style={[styles.preferenceDescription, { color: colors.textSoft }]}>{description}</Text>
      </View>
      <Switch
        accessibilityHint={`Turns ${label.toLowerCase()} on or off.`}
        accessibilityLabel={label}
        onValueChange={(nextValue) => {
          haptics.selection();
          onValueChange(nextValue);
        }}
        style={styles.preferenceSwitch}
        trackColor={{ false: colors.track, true: colors.switchOn }}
        value={value}
      />
    </View>
  );
}

function FeedbackMessage({
  colors,
  message,
}: {
  colors: {
    backgroundColor: string;
    borderColor: string;
    textColor: string;
  };
  message: string;
}) {
  return (
    <View
      style={[
        styles.feedbackCard,
        { backgroundColor: colors.backgroundColor },
      ]}>
      <Text style={[TextPresets.body, { color: colors.textColor }]}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flowContent: {
    gap: Spacing.sm,
    paddingHorizontal: Gutter,
    paddingBottom: Spacing.lg,
    paddingTop: Spacing.xs,
  },
  sectionLabel: {
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '500',
    lineHeight: 20,
    marginTop: Spacing.lg,
    paddingHorizontal: Spacing.lg,
  },
  settingsList: {
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    overflow: 'hidden',
  },
  firstList: {
    marginTop: Spacing.lg,
  },
  settingsValueStacked: {
    maxWidth: undefined,
    textAlign: 'left',
  },
  settingsSwitchSlot: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  settingsDetailSlot: {
    paddingBottom: Spacing.lg,
    paddingHorizontal: Spacing.lg,
  },
  settingsDetailCard: {
    backgroundColor: 'transparent',
    borderColor: 'transparent',
    borderWidth: 0,
    gap: Spacing.lg,
    padding: 0,
  },
  accountSettingsGroup: {
    gap: Spacing.lg,
  },
  accountSettingsGroupHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  accountSettingsGroupCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  accountSettingsGroupTitle: {
    ...TextPresets.label,
    fontSize: 17,
    lineHeight: 22,
  },
  accountSettingsGroupDescription: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
  accountSettingsGroupBody: {
    gap: Spacing.md,
  },
  profileField: {
    gap: 6,
  },
  profileSave: {
    marginTop: Spacing.md,
  },
  feedbackAction: {
    alignSelf: 'flex-start',
  },
  reminderFeedback: {
    gap: Spacing.sm,
    paddingBottom: Spacing.md,
  },
  signOutAction: {
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 1,
    justifyContent: 'center',
    minHeight: 60,
    paddingTop: Spacing.lg,
  },
  signOutHeading: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  signOutTitle: {
    ...TextPresets.label,
    fontSize: 17,
    fontWeight: '500',
    lineHeight: 22,
  },
  signOutDescription: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
  settingsPanelHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
  },
  settingsPanelCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  settingsPanelStacked: {
    flexDirection: 'column',
  },
  settingsPanelCopyStacked: {
    flex: 0,
    alignSelf: 'stretch',
  },
  settingsPanelTitle: {
    ...TextPresets.label,
    fontSize: 17,
    lineHeight: 23,
  },
  settingsPanelDescription: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  settingsPanelAction: {
    alignSelf: 'flex-start',
  },
  settingsRow: {
    alignItems: 'center',
    // Pulled under the group's edge, so the first row shows no line.
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    marginHorizontal: Spacing.lg,
    marginTop: -StyleSheet.hairlineWidth,
    minHeight: 56,
    paddingVertical: Spacing.md,
  },
  rowDisabled: {
    opacity: 0.5,
  },
  rowPressed: {
    opacity: 0.88,
  },
  settingsCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  settingsTitle: {
    fontFamily: Fonts.sans,
    fontSize: 17,
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  settingsSubtitle: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  settingsValue: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 17,
    lineHeight: 23,
    maxWidth: 140,
    textAlign: 'right',
  },
  localFooter: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    marginTop: Spacing.sm,
    paddingHorizontal: Spacing.lg,
  },
  helperCaption: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  feedbackCard: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    padding: Spacing.md,
  },
  preferenceRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 62,
    paddingTop: Spacing.lg,
  },
  preferenceRowFirst: {
    borderTopWidth: 0,
    paddingTop: 0,
  },
  preferenceCopy: {
    flex: 1,
    gap: 2,
  },
  preferenceLabel: {
    fontFamily: Fonts.sans,
    fontSize: 17,
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  preferenceDescription: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  soundscapeSection: {
    gap: Spacing.sm,
    paddingTop: Spacing.xs,
  },
  preferenceSwitch: {
    marginRight: 0,
  },
});
