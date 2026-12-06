import { GlassMaterial, GlassSurface } from '@/components/ui/glass-surface';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/ui/app-screen';
import { Fonts, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { hydrateAlarmRuntimeForCurrentUser } from '@/lib/alarms';
import { haptics } from '@/lib/haptics';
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
  const nextRoute =
    params.next === 'first-checkpoint'
      ? ({ pathname: '/create', params: { onboardingMode: 'convert_demo' } } as const)
      : ('/circles' as const);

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
      await hydrateAlarmRuntimeForCurrentUser();
      router.replace(nextRoute);
    } catch (error) {
      await alert({
        description: error instanceof Error ? error.message : 'Sync could not be enabled right now.',
        icon: 'cloud-offline-outline',
        title: 'Unable to enable sync',
        tone: 'warning',
      });
    }
  };

  const handleKeepLocalOnly = async () => {
    await writeScopedStorageValue(SYNC_CHOICE_STORAGE_KEY, 'local-only');

    if (params.next === 'first-checkpoint') {
      router.replace({ pathname: '/create', params: { onboardingMode: 'convert_demo' } });
      return;
    }

    // Opened from Settings or Circles: return there rather than jumping to Today.
    goBack();
  };

  return (
    <AppScreen contentStyle={styles.content}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>Optional Sync{'\n'}You’re in control.</Text>
        <Text style={[styles.subtitle, { color: colors.textSoft }]}>
          The app is local-first by default. Sync is optional for backup and cross-device use.
        </Text>
        <View style={[styles.rule, { backgroundColor: colors.primary }]} />
      </View>

      <View style={styles.artWrap}>
        <GlassSurface tone="primary" style={styles.landscape}>
          <View style={styles.landscapeStage}>
            <View style={[styles.cloud, styles.cloudBack, { borderColor: colors.border }]} />
            <View style={[styles.cloud, { borderColor: colors.border }]}>
              <Ionicons color={colors.text} name="sync-outline" size={34} />
            </View>
            <View style={[styles.dashArc, { borderColor: colors.muted }]} />
            <View style={[styles.pedestal, { backgroundColor: colors.elevated, borderColor: colors.line }]}>
              <View style={[styles.shield, { backgroundColor: colors.accent }]}>
                <Ionicons color="#FFFFFF" name="checkmark" size={44} />
              </View>
            </View>
          </View>
        </GlassSurface>
      </View>

      <GlassSurface material="sheet" style={styles.card}>
        <Text style={[styles.cardTitle, { color: colors.text }]}>Benefits of Sync</Text>
        <BenefitRow icon="shield-checkmark-outline" text="Secure backup of your data" />
        <BenefitRow icon="cloud-outline" text="Access your data on other devices" />
        <BenefitRow icon="swap-horizontal-outline" text="Seamless experience when you switch" />
      </GlassSurface>

      <View style={styles.actions}>
        {supportsAppleSignIn ? (
          <Pressable
            accessibilityRole="button"
            disabled={isSyncing}
            onPress={() => {
              haptics.tap();
              void handleEnableSync('apple');
            }}
            style={({ pressed }) => [
              styles.providerButton,
              { borderColor: colors.border },
              isSyncing ? styles.disabled : null,
              pressed ? styles.pressed : null,
            ]}>
            <GlassMaterial material="control" radius={Radius.md} />
            <View style={styles.providerIconSlot}>
              <Ionicons color={colors.text} name="logo-apple" size={21} />
            </View>
            <Text style={[styles.providerButtonText, { color: colors.text }]}>
              {authProviderInFlight === 'apple' ? 'Signing in with Apple...' : 'Continue with Apple'}
            </Text>
            <Ionicons color={colors.text} name="chevron-forward" size={18} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={isSyncing}
          onPress={() => {
            haptics.tap();
            void handleEnableSync('google');
          }}
          style={({ pressed }) => [
            styles.providerButton,
            { borderColor: colors.border },
            isSyncing ? styles.disabled : null,
            pressed ? styles.pressed : null,
          ]}>
          <GlassMaterial material="control" radius={Radius.md} />
          <View style={styles.providerIconSlot}>
            <Ionicons color={colors.text} name="logo-google" size={20} />
          </View>
          <Text style={[styles.providerButtonText, { color: colors.text }]}>
            {authProviderInFlight === 'google' ? 'Signing in with Google...' : 'Continue with Google'}
          </Text>
          <Ionicons color={colors.text} name="chevron-forward" size={18} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={isSyncing}
          onPress={() => {
            haptics.selection();
            void handleKeepLocalOnly();
          }}
          style={({ pressed }) => [
            styles.localOnlyButton,
            { borderColor: colors.border },
            isSyncing ? styles.disabled : null,
            pressed ? styles.pressed : null,
          ]}>
          <GlassMaterial material="control" radius={Radius.md} />
          <Text style={[styles.secondaryButtonText, { color: colors.text }]}>Keep Local Only</Text>
        </Pressable>
      </View>
    </AppScreen>
  );
}

function BenefitRow({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={styles.benefitRow}>
      <View style={[styles.benefitIcon, { backgroundColor: colors.panelMuted }]}>
        <Ionicons color={colors.text} name={icon} size={17} />
      </View>
      <Text style={[styles.benefitText, { color: colors.textSoft }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: Spacing.md,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.xl,
  },
  header: {
    alignItems: 'center',
    gap: Spacing.sm,
  },
  title: {
    fontFamily: Fonts.serif,
    fontSize: 28,
    fontWeight: '800',
    lineHeight: 34,
    textAlign: 'center',
  },
  rule: {
    borderRadius: Radius.pill,
    height: 2,
    width: 42,
  },
  subtitle: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 22,
    maxWidth: 270,
    textAlign: 'center',
  },
  artWrap: {
    alignItems: 'center',
    minHeight: 190,
    justifyContent: 'center',
  },
  landscape: {
    alignItems: 'center',
    borderRadius: Radius.xl,
    height: 174,
    justifyContent: 'center',
    overflow: 'hidden',
    width: '100%',
  },
  landscapeStage: {
    height: 174,
    maxWidth: '100%',
    position: 'relative',
    width: 300,
  },
  cloud: {
    alignItems: 'center',
    borderRadius: Radius.xl,
    borderWidth: 1,
    height: 68,
    justifyContent: 'center',
    position: 'absolute',
    right: 26,
    top: 48,
    width: 92,
  },
  cloudBack: {
    opacity: 0.35,
    right: 12,
    top: 38,
  },
  dashArc: {
    borderRadius: Radius.pill,
    borderStyle: 'dashed',
    borderTopWidth: 2,
    height: 52,
    left: 104,
    position: 'absolute',
    top: 34,
    transform: [{ rotate: '15deg' }],
    width: 92,
  },
  pedestal: {
    alignItems: 'center',
    borderRadius: Radius.lg,
    borderWidth: 1,
    bottom: 18,
    height: 54,
    justifyContent: 'center',
    left: 26,
    position: 'absolute',
    width: 112,
  },
  shield: {
    alignItems: 'center',
    borderRadius: Radius.lg,
    height: 82,
    justifyContent: 'center',
    marginTop: -42,
    width: 72,
  },
  card: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    gap: Spacing.sm,
    padding: Spacing.lg,
  },
  cardTitle: {
    ...TextPresets.label,
  },
  benefitRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 34,
  },
  benefitIcon: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },
  benefitText: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  actions: {
    gap: Spacing.sm,
  },
  providerButton: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    minHeight: 52,
    paddingHorizontal: Spacing.lg,
  },
  providerIconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 26,
  },
  providerButtonText: {
    ...TextPresets.label,
    flex: 1,
    fontWeight: '800',
    textAlign: 'center',
  },
  localOnlyButton: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 52,
    paddingHorizontal: Spacing.xl,
  },
  secondaryButtonText: {
    ...TextPresets.label,
    fontWeight: '800',
  },
  disabled: {
    opacity: 0.55,
  },
  pressed: {
    opacity: 0.88,
  },
});
