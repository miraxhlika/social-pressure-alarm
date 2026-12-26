import { type Href, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { normalizeReturnTo } from '@/lib/create-route-plan';

export type CreateParams = {
  alarmId?: string;
  mode?: string;
  onboardingMode?: string;
  recoveryFocus?: string;
  prefillUseCaseType?: string;
  prefillLabel?: string;
  prefillRepeatSchedule?: string;
  prefillRepeatDays?: string;
  prefillTime?: string;
  prefillGracePeriodSeconds?: string;
  prefillCircleId?: string;
  prefillAttention?: string;
  returnTo?: string;
};

/** Why the form was opened, and where it goes back to. */
export function useCreateParams() {
  const params = useLocalSearchParams<CreateParams>();
  const returnTo = useMemo(() => normalizeReturnTo(params.returnTo) as Href, [params.returnTo]);

  return {
    params,
    isEditMode: params.mode === 'edit' && typeof params.alarmId === 'string',
    isReuseMode: params.mode === 'reuse' && typeof params.alarmId === 'string',
    // Opened from the first setup screen, which waits underneath in case someone goes back.
    isFromSetup: params.onboardingMode === 'first_setup',
    returnTo,
  };
}
