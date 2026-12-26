import { useEffect } from 'react';
import { AppState } from 'react-native';

import { flushAnalyticsEvents } from '@/lib/analytics';
import { watchServerCardChanges } from '@/lib/live-activity';
import { getSupabaseClient } from '@/lib/social/client';
import { registerSignedInDevicePushToken } from '@/lib/social/push';
import { flushAlarmEventQueue } from '@/lib/social/queue';
import { noteCardShown, syncServerCard } from '@/lib/social/server-card';

export function useSocialRuntime() {
  useEffect(() => {
    const syncSocialRuntime = () => {
      void registerSignedInDevicePushToken().catch(() => null);
      void syncServerCard().catch(() => null);
      void flushAlarmEventQueue();
      void flushAnalyticsEvents();
    };

    const stopWatchingCards = watchServerCardChanges({
      onChange: () => void syncServerCard().catch(() => null),
      onShown: (card) => void noteCardShown(card).catch(() => null),
    });
    syncSocialRuntime();

    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        syncSocialRuntime();
      } else if (state === 'background') {
        // Someone who gives up on setup may never open the app again.
        void flushAnalyticsEvents();
      }
    });

    const client = getSupabaseClient();
    const authSubscription = client?.auth.onAuthStateChange(() => {
      syncSocialRuntime();
    });

    return () => {
      stopWatchingCards();
      appStateSubscription.remove();
      authSubscription?.data.subscription.unsubscribe();
    };
  }, []);
}
