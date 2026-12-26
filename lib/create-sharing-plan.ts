import type { AlarmSocialSettings } from '../types/alarm';

/** Who sees a checkpoint made in the form. No React Native imports so Deno can test it. */

export type SocialMode = 'private' | 'circle';

export function getSocialSettingsMode(settings?: AlarmSocialSettings): SocialMode {
  return settings?.circleId && (settings.shareMisses || settings.shareSuccesses) ? 'circle' : 'private';
}

export function buildAlarmSocialSettings({
  selectedCircleId,
  shareMisses,
  shareSuccesses,
  socialMode,
}: {
  selectedCircleId: string | null;
  shareMisses: boolean;
  shareSuccesses: boolean;
  socialMode: SocialMode;
}): AlarmSocialSettings | undefined {
  if (socialMode !== 'circle' || !selectedCircleId || (!shareMisses && !shareSuccesses)) {
    return undefined;
  }

  return {
    circleId: selectedCircleId,
    shareMisses,
    shareSuccesses,
  };
}
