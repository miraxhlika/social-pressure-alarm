import { useEffect } from 'react';
import { AppState } from 'react-native';

import { flushAnalyticsEvents } from '@/lib/analytics';
import { getSupabaseClient } from '@/lib/social/client';
import { registerSignedInDevicePushToken } from '@/lib/social/push';
import { flushAlarmEventQueue } from '@/lib/social/queue';

export function useSocialRuntime() {
  useEffect(() => {
    const syncSocialRuntime = () => {
      void registerSignedInDevicePushToken().catch(() => null);
      void flushAlarmEventQueue();
      void flushAnalyticsEvents();
    };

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
      appStateSubscription.remove();
      authSubscription?.data.subscription.unsubscribe();
    };
  }, []);
}
