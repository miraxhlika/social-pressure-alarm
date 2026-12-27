import { useCallback, useEffect, useState } from 'react';

import { type SocialMode, buildAlarmSocialSettings, getSocialSettingsMode } from '@/lib/create-sharing-plan';
import { SOCIAL_CIRCLES_CACHE_MAX_AGE_MS, getCachedMySocialCircles, listMySocialCircles } from '@/lib/social/circles';
import type { SocialCircleSummary } from '@/lib/social/types';
import { useSocialSession } from '@/providers/social-session-provider';
import type { AlarmSocialSettings } from '@/types/alarm';

/** Who sees the checkpoint: nobody, or one circle and what it hears about. */
export function useCreateSharing() {
  const {
    configured,
    isLoading: isSessionLoading,
    isProfileComplete,
    isProfileLoading,
    isProfileUnavailable,
    refreshProfile,
    user,
  } = useSocialSession();
  const [mode, setMode] = useState<SocialMode>('private');
  const [circleId, setCircleId] = useState<string | null>(null);
  const [shareSuccesses, setShareSuccesses] = useState(false);
  const [shareMisses, setShareMisses] = useState(false);
  const [circles, setCircles] = useState<SocialCircleSummary[]>([]);
  const [isLoadingCircles, setIsLoadingCircles] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let isMounted = true;

    const loadCircles = async () => {
      if (!configured || !user?.id || !isProfileComplete) {
        setCircles([]);
        setIsLoadingCircles(false);
        setError('');
        return;
      }

      const cachedCircles = getCachedMySocialCircles(user.id);

      if (cachedCircles) {
        setCircles(cachedCircles);
        setIsLoadingCircles(false);
      } else {
        setIsLoadingCircles(true);
      }

      setError('');

      const result = await listMySocialCircles({ maxAgeMs: SOCIAL_CIRCLES_CACHE_MAX_AGE_MS }).then(
        (nextCircles) => ({ nextCircles }),
        (reason: unknown) => ({ reason })
      );

      if (!isMounted) {
        return;
      }

      if ('nextCircles' in result) {
        setCircles(result.nextCircles);
      } else {
        setError(result.reason instanceof Error ? result.reason.message : 'Circles could not be loaded.');
      }
      setIsLoadingCircles(false);
    };

    void loadCircles();

    return () => {
      isMounted = false;
    };
  }, [configured, isProfileComplete, user?.id]);

  const load = useCallback((settings?: AlarmSocialSettings) => {
    const nextMode = getSocialSettingsMode(settings);
    const isShared = nextMode === 'circle';

    setMode(nextMode);
    setCircleId(isShared ? settings?.circleId ?? null : null);
    setShareSuccesses(isShared ? Boolean(settings?.shareSuccesses) : false);
    setShareMisses(isShared ? Boolean(settings?.shareMisses) : false);
  }, []);

  /** Opened from a circle: that one is picked, but nothing is shared until someone says what. */
  const startWithCircle = useCallback(
    (nextCircleId: string | null) => {
      load(undefined);
      if (nextCircleId) {
        setMode('circle');
        setCircleId(nextCircleId);
      }
    },
    [load]
  );

  return {
    /** The circle that was picked. It hears nothing until an outcome is picked too. */
    circleId: mode === 'circle' ? circleId : null,
    circles,
    error,
    session: {
      configured,
      isLoading: isSessionLoading || isLoadingCircles || (isProfileUnavailable && isProfileLoading),
      isProfileComplete,
      isProfileUnavailable,
      onRetryProfile: () => {
        void refreshProfile();
      },
      signedIn: Boolean(user?.id),
    },
    settings: buildAlarmSocialSettings({ selectedCircleId: circleId, shareMisses, shareSuccesses, socialMode: mode }),
    shareMisses,
    shareSuccesses,
    user,
    load,
    startWithCircle,
    /** Null keeps it to yourself. What was shared with one circle never moves on to the next. */
    choose: (nextCircleId: string | null) => {
      if (nextCircleId === circleId && mode === 'circle') {
        return;
      }

      setMode(nextCircleId ? 'circle' : 'private');
      setCircleId(nextCircleId);
      setShareMisses(false);
      setShareSuccesses(false);
    },
    toggleMisses: () => setShareMisses((currentValue) => !currentValue),
    toggleSuccesses: () => setShareSuccesses((currentValue) => !currentValue),
  };
}

export type CreateSharing = ReturnType<typeof useCreateSharing>;
