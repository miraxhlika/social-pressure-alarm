import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { DayDial } from '@/components/ui/day-dial';
import { FlowTopBar } from '@/components/ui/flow-primitives';
import { Spacing, TextPresets, getAppColors, Gutter } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { hydrateAlarmRuntimeForCurrentUser } from '@/lib/alarms';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { legalLinks, openLegalLink } from '@/lib/legal-links';
import { finishOnboarding, leaveSetup, markOnboardingActive } from '@/lib/onboarding';
import { readPendingCircleInvite } from '@/lib/social/pending-invite';
import { writeScopedStorageValue } from '@/lib/storage';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useSocialSession } from '@/providers/social-session-provider';
import { useGoBack } from '@/hooks/use-go-back';

const SYNC_CHOICE_STORAGE_KEY = 'social-pressure-alarm/sync-choice';

export default function SyncScreen() {
  const router = useRouter();
  const { alert } = useAppDialog();
  const params = useLocalSearchParams<{ next?: string }>();
  const goBack = useGoBack();
  const colors = getAppColors(useColorScheme());
  const { authProviderInFlight, configured, continueWithApple, continueWithGoogle } = useSocialSession();
  const supportsAppleSignIn = Platform.OS === 'ios';
  const isSyncing = Boolean(authProviderInFlight);
  const isSettingUp = params.next === 'first-checkpoint';

  useEffect(() => {
    if (isSettingUp) {
      void trackAnalyticsEvent('setup_step_viewed', { step: 'account' });
    }
  }, [isSettingUp]);

  const openFirstCheckpoint = async () => {
    await markOnboardingActive('setup');
    leaveSetup(router, '/onboarding');
  };

  const handleEnableSync = async (provider: 'apple' | 'google') => {
    if (!configured) {
      await alert({
        description: 'Local checkpoints still work, but account sync is unavailable in this build.',
        icon: 'cloud-offline-outline',
        title: 'Sync is unavailable',
        tone: 'warning',
      });
      return;
    }

    try {
      if (provider === 'apple') {
        await continueWithApple();
      } else {
        await continueWithGoogle();
      }
      const store = await hydrateAlarmRuntimeForCurrentUser();

      if (!isSettingUp) {
        router.replace('/circles');
      } else if (store.alarms.length > 0) {
        await finishOnboarding({ isSignedIn: true });
        leaveSetup(router, (await readPendingCircleInvite()) ? '/circles' : '/');
      } else {
        await openFirstCheckpoint();
      }
    } catch (error) {
      await alert({
        description: error instanceof Error ? error.message : 'Sync could not be enabled right now.',
        icon: 'cloud-offline-outline',
        title: 'Couldn’t enable sync',
        tone: 'warning',
      });
    }
  };

  const handleKeepLocalOnly = async () => {
    await writeScopedStorageValue(SYNC_CHOICE_STORAGE_KEY, 'local-only');

    if (isSettingUp) {
      await openFirstCheckpoint();
      return;
    }

    // Opened from Settings or Circles: return there rather than jumping to Today.
    goBack();
  };

  const handleOpenLink = async (address: string) => {
    try {
      await openLegalLink(address);
    } catch {
      await alert({ title: 'Couldn’t open that', description: `You can find it at ${address}`, tone: 'warning' });
    }
  };

  return (
    <AppScreen contentStyle={styles.content}>
      <FlowTopBar
        leftAccessibilityLabel="Go back"
        leftIcon="chevron-back"
        onLeftPress={isSyncing ? undefined : goBack}
        title="Sync"
      />
      <DayDial size={176} style={styles.dial} />
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Keep a copy</Text>
        <Text style={[styles.subtitle, { color: colors.textSoft }]}>
          Sign in to back up your checkpoints, use them on another phone and join circles. Everything else
          works without an account.
        </Text>
      </View>

      <View style={styles.actions}>
        {supportsAppleSignIn ? (
          <AppButton
            busy={authProviderInFlight === 'apple'}
            busyLabel="Signing in with Apple"
            disabled={isSyncing}
            icon="logo-apple"
            label="Continue with Apple"
            onPress={() => void handleEnableSync('apple')}
          />
        ) : null}
        <AppButton
          busy={authProviderInFlight === 'google'}
          busyLabel="Signing in with Google"
          disabled={isSyncing}
          icon="logo-google"
          label="Continue with Google"
          onPress={() => void handleEnableSync('google')}
          variant={supportsAppleSignIn ? 'secondary' : 'primary'}
        />
        <AppButton
          disabled={isSyncing}
          label="Keep it on this device"
          onPress={() => void handleKeepLocalOnly()}
          variant="ghost"
        />
        {legalLinks.termsUrl && legalLinks.privacyUrl ? (
          <Text style={[styles.legal, { color: colors.textSoft }]}>
            By continuing you agree to the{' '}
            <LegalLink address={legalLinks.termsUrl} label="Terms of use" onOpen={handleOpenLink} /> and{' '}
            <LegalLink address={legalLinks.privacyUrl} label="Privacy policy" onOpen={handleOpenLink} />.
          </Text>
        ) : null}
      </View>
    </AppScreen>
  );
}

function LegalLink({
  address,
  label,
  onOpen,
}: {
  address: string;
  label: string;
  onOpen: (address: string) => Promise<void>;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <Text
      accessibilityRole="link"
      onPress={() => {
        void onOpen(address);
      }}
      style={[styles.legalLink, { color: colors.text }]}>
      {label}
    </Text>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: Spacing.xl,
    paddingBottom: Spacing.xxl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  dial: {
    alignSelf: 'center',
    marginTop: Spacing.xl,
  },
  header: {
    gap: Spacing.sm,
  },
  title: {
    ...TextPresets.title,
    fontSize: 32,
    lineHeight: 38,
  },
  subtitle: {
    ...TextPresets.body,
    fontSize: 17,
    lineHeight: 25,
  },
  actions: {
    gap: Spacing.sm,
    marginTop: 'auto',
  },
  // Spaced out, because the links in it have to be tapped.
  legal: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 26,
    textAlign: 'center',
  },
  legalLink: {
    textDecorationLine: 'underline',
  },
});
