import { MaterialPreferencesProvider, useMaterialPreferences } from '@/providers/material-preferences';
import { useEffect, useState } from 'react';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments } from 'expo-router';
import * as Linking from 'expo-linking';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import 'react-native-reanimated';

import { SplashCover } from '@/components/splash-cover';
import { splashDialFadeDuration } from '@/constants/motion';
import { Numerals, getAppColors } from '@/constants/theme';
import { useAlarmRuntime } from '@/hooks/use-alarm-runtime';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useSocialRuntime } from '@/hooks/use-social-runtime';
import { readLocalAlarmStore } from '@/lib/alarms';
import { getOnboardingGate } from '@/lib/first-setup-plan';
import { markNewUserSince } from '@/lib/new-user-since';
import { markOnboardingCompleted, readOnboardingState } from '@/lib/onboarding';
import { syncCrashReports } from '@/lib/crash-reports';
import { readCircleInviteUrl } from '@/lib/social/invite-link';
import { savePendingCircleInvite } from '@/lib/social/pending-invite';
import { AppDialogProvider } from '@/providers/app-dialog-provider';
import { SocialSessionProvider } from '@/providers/social-session-provider';

void syncCrashReports();
void SplashScreen.preventAutoHideAsync().catch(() => null);
SplashScreen.setOptions({ duration: splashDialFadeDuration, fade: true });

// Onboarding replaces the opened link on a first launch, so keep its invite for afterwards.
const pendingInviteSaved = Linking.getInitialURL()
  .then((url) => {
    const invite = readCircleInviteUrl(url);
    return invite ? savePendingCircleInvite(invite) : undefined;
  })
  .catch(() => undefined);

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <MaterialPreferencesProvider>
        <AppNavigation />
      </MaterialPreferencesProvider>
    </GestureHandlerRootView>
  );
}

function AppNavigation() {
  const { reduceMotion } = useMaterialPreferences();
  const router = useRouter();
  const segments = useSegments();
  const rootSegment = segments[0];
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const [isOnboardingGateReady, setIsOnboardingGateReady] = useState(false);
  const [hasNumerals, numeralsError] = useFonts({
    [Numerals.light]: require('../assets/fonts/CheckpointNumerals-Light.ttf'),
    [Numerals.medium]: require('../assets/fonts/CheckpointNumerals-Medium.ttf'),
  });
  // If the numerals fail to load, the system font still shows every time.
  const isReady = isOnboardingGateReady && (hasNumerals || Boolean(numeralsError));
  const navigationTheme = {
    ...(colorScheme === 'dark' ? DarkTheme : DefaultTheme),
    colors: {
      ...(colorScheme === 'dark' ? DarkTheme.colors : DefaultTheme.colors),
      background: colors.canvas,
      card: colors.card,
      border: colors.border,
      notification: colors.primary,
      primary: colors.primary,
      text: colors.text,
    },
  };

  useAlarmRuntime();
  useSocialRuntime();

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.canvas);
  }, [colors.canvas]);

  useEffect(() => {
    if (isReady) {
      void SplashScreen.hideAsync().catch(() => null);
    }
  }, [isReady]);

  useEffect(() => {
    let isMounted = true;

    const syncOnboardingGate = async () => {
      try {
        await pendingInviteSaved;
        const [onboardingState, store] = await Promise.all([readOnboardingState(), readLocalAlarmStore()]);
        const hasExistingUsage =
          store.alarms.length > 0 ||
          store.lifetimeAlarmCreations > 0 ||
          store.successHistory.length > 0 ||
          store.failureHistory.length > 0;

        const gate = getOnboardingGate({ hasExistingUsage, rootSegment, status: onboardingState.status });

        // Reminders start with a last call for people who are new here.
        if ((onboardingState.status === 'pending' || onboardingState.status === 'active') && !hasExistingUsage) {
          await markNewUserSince().catch(() => null);
        }

        if (gate === 'complete') {
          await markOnboardingCompleted();
        } else if (gate === 'open') {
          router.replace('/onboarding');
        }
      } finally {
        if (isMounted) {
          setIsOnboardingGateReady(true);
        }
      }
    };

    void syncOnboardingGate();

    return () => {
      isMounted = false;
    };
  }, [rootSegment, router]);

  if (!isReady) {
    return null;
  }

  return (
    <SocialSessionProvider>
      <ThemeProvider value={navigationTheme}>
        <AppDialogProvider>
          <Stack
            screenOptions={{
              animation: reduceMotion ? 'none' : 'slide_from_right',
              headerBackButtonMenuEnabled: false,
              headerShown: false,
              contentStyle: {
                backgroundColor: colors.canvas,
              },
            }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen
              name="alarms"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
                // Swiping a checkpoint sideways shows its actions, so only the edge of the screen goes back.
                fullScreenGestureEnabled: false,
              }}
            />
            <Stack.Screen
              name="create"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_bottom',
                presentation: 'modal',
              }}
            />
            <Stack.Screen
              name="ringing"
              options={{
                animation: 'none',
                gestureEnabled: false,
              }}
            />
            <Stack.Screen
              name="success"
              options={{
                // The medal owns this transition. Overlapping two text-heavy screens obscures the receipt.
                animation: 'none',
              }}
            />
            <Stack.Screen
              name="missed"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="checkpoint/[id]"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="circle/[id]"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="blocked"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="history"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="today-activity"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="onboarding"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="ring-test"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="test-alarm"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="alarm-sound"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="own-sound"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
            <Stack.Screen
              name="sync"
              options={{
                animation: reduceMotion ? 'none' : 'slide_from_right',
              }}
            />
          </Stack>
          <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
          <SplashCover color={colors.canvas} />
        </AppDialogProvider>
      </ThemeProvider>
    </SocialSessionProvider>
  );
}
