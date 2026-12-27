import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { SoundRow } from '@/components/sound-row';
import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import { FlowListRow, FlowTopBar } from '@/components/ui/flow-primitives';
import { Gutter, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useAlarmAttention } from '@/hooks/use-alarm-attention';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useGoBack } from '@/hooks/use-go-back';
import { chooseAlarmSound, deleteOwnSound, isAlarmSoundChoiceOn, readAlarmSound } from '@/lib/alarm-sound';
import {
  ALARM_TONES,
  type AlarmSoundChoice,
  type SavedAlarmSound,
  createAlarmSound,
  describeSoundTime,
  getSoundFileName,
} from '@/lib/alarm-sound-plan';
import { getAlarmSoundUri } from '@/lib/checkpoint-alarm';
import { haptics } from '@/lib/haptics';
import { playSoundFile, stopNotificationSoundPreview } from '@/lib/sound-preview';
import { GUEST_STORAGE_SCOPE } from '@/lib/storage';
import { useAppDialog } from '@/providers/app-dialog-provider';

/** What every real alarm on this phone plays. Each preview is the very file the alarm would play. */
export default function AlarmSoundScreen() {
  const goBack = useGoBack('/account');
  const router = useRouter();
  const colors = getAppColors(useColorScheme());
  const { alert, confirm } = useAppDialog();
  const { access } = useAlarmAttention();
  /** Null until it has loaded, so no other sound looks chosen for a moment. */
  const [saved, setSaved] = useState<SavedAlarmSound | null>(null);
  const [playing, setPlaying] = useState<AlarmSoundChoice | null>(null);

  const stop = useCallback(() => {
    stopNotificationSoundPreview();
    setPlaying(null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void readAlarmSound()
        .catch(() => createAlarmSound(GUEST_STORAGE_SCOPE))
        .then(setSaved);
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'background') {
          stop();
        }
      });

      return () => {
        subscription.remove();
        stop();
      };
    }, [stop])
  );

  const own = saved?.own ?? null;
  const isOwnPlayable = own !== null && getAlarmSoundUri(own.fileName) !== null;

  const play = async (choice: AlarmSoundChoice) => {
    const uri = getAlarmSoundUri(getSoundFileName({ choice, own }));
    const hasStarted =
      uri !== null &&
      (await playSoundFile(uri, { onEnd: () => setPlaying((current) => (current === choice ? null : current)) }));
    setPlaying((current) => (hasStarted ? choice : current === choice ? null : current));
  };

  const choose = async (choice: AlarmSoundChoice) => {
    const before = saved;
    setSaved((current) => current && { ...current, choice });
    void play(choice);

    try {
      setSaved(await chooseAlarmSound(choice));
    } catch {
      haptics.error();
      stop();
      setSaved(before);
      void alert({
        title: 'Couldn’t change the sound',
        description: 'Your alarms keep the one they had. Try again.',
        tone: 'warning',
      });
    }
  };

  const remove = async () => {
    stop();
    const shouldDelete =
      own !== null &&
      (await confirm({
        confirmLabel: 'Delete',
        description:
          saved?.choice === 'own'
            ? 'It’s removed from this phone. Your alarms go back to Crisp Beacon.'
            : 'It’s removed from this phone.',
        icon: 'trash-outline',
        title: `Delete ${own.name}?`,
        tone: 'danger',
      }));

    if (!shouldDelete) {
      return;
    }

    haptics.warning();
    try {
      setSaved(await deleteOwnSound());
    } catch {
      haptics.error();
      void alert({ title: 'Couldn’t delete it', description: 'Try again.', tone: 'warning' });
    }
  };

  const topBar = (
    <FlowTopBar leftAccessibilityLabel="Go back" leftIcon="chevron-back" onLeftPress={goBack} title="Alarm sound" />
  );

  if (access === 'unsupported' || !isAlarmSoundChoiceOn()) {
    return (
      <AppScreen contentStyle={styles.content}>
        {topBar}
        <EmptyState
          description={
            access === 'unsupported'
              ? 'Alarms are unavailable here. Reminders have their own sound in the You tab.'
              : 'Your alarms use Crisp Beacon for now.'
          }
          fill
          icon="musical-note-outline"
          title="No other sounds right now"
        />
      </AppScreen>
    );
  }

  const togglePreview = (choice: AlarmSoundChoice) => {
    if (playing === choice) {
      stop();
    } else {
      void play(choice);
    }
  };

  return (
    <AppScreen
      contentStyle={styles.content}
      footer={
        <AppButton
          label="Test my alarm"
          maxFontSizeMultiplier={2}
          onPress={() => router.push('/test-alarm' as Href)}
        />
      }>
      {topBar}
      <Text style={[styles.note, { color: colors.textSoft }]}>
        Every alarm on this phone plays this sound. Previews use your media volume, so test it once at alarm volume.
      </Text>

      <View accessibilityRole="radiogroup" style={[styles.list, { borderBottomColor: colors.line }]}>
        {ALARM_TONES.map((tone) => (
          <SoundRow
            description={tone.description}
            isPlaying={playing === tone.id}
            isSelected={saved?.choice === tone.id || (saved?.choice === 'own' && !isOwnPlayable && tone.id === 'crisp-beacon')}
            key={tone.id}
            label={tone.label}
            onPreview={() => togglePreview(tone.id)}
            onSelect={() => void choose(tone.id)}
          />
        ))}
        {own && isOwnPlayable ? (
          <SoundRow
            description={`Your sound, ${describeSoundTime(own.seconds)}`}
            isPlaying={playing === 'own'}
            isSelected={saved?.choice === 'own'}
            label={own.name}
            onPreview={() => togglePreview('own')}
            onSelect={() => void choose('own')}
          />
        ) : null}
        {saved && !own ? (
          <FlowListRow
            description="Record one or choose a file"
            grouped
            onPress={() => router.push('/own-sound' as Href)}
            title="Add your own"
          />
        ) : null}
      </View>

      {own && !isOwnPlayable ? (
        <Text style={[styles.note, { color: colors.warning }]}>
          {`${own.name} can’t be played any more, so your alarms use Crisp Beacon. Replace it or delete it.`}
        </Text>
      ) : null}
      {own ? (
        <View style={styles.actions}>
          {isOwnPlayable ? (
            <AppButton
              accessibilityLabel={`Rename ${own.name}`}
              label="Rename"
              onPress={() => router.push('/own-sound?rename=1' as Href)}
              size="compact"
              variant="secondary"
            />
          ) : null}
          <AppButton
            accessibilityLabel={`Replace ${own.name}`}
            label="Replace"
            onPress={() => router.push('/own-sound' as Href)}
            size="compact"
            variant="secondary"
          />
          <AppButton
            accessibilityLabel={`Delete ${own.name}`}
            label="Delete"
            onPress={() => void remove()}
            size="compact"
            variant="danger"
          />
        </View>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: Spacing.lg,
    paddingBottom: Spacing.xl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  note: { ...TextPresets.body, fontSize: 15, lineHeight: 21 },
  list: { borderBottomWidth: StyleSheet.hairlineWidth },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
