import { requestRecordingPermissionsAsync } from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, View } from 'react-native';

import { SoundRange } from '@/components/sound-range';
import { SoundRecorder } from '@/components/sound-recorder';
import { AppButton } from '@/components/ui/app-button';
import { AppInput } from '@/components/ui/app-input';
import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import { FlowListRow, FlowTopBar } from '@/components/ui/flow-primitives';
import { SpinnerText } from '@/components/ui/spinner';
import { Gutter, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useGoBack } from '@/hooks/use-go-back';
import { discardDraft, readAlarmSound, renameOwnSound, saveOwnSound } from '@/lib/alarm-sound';
import {
  DEFAULT_OWN_NAME,
  LONGEST_NAME,
  LONGEST_SOUND_SECONDS,
  describeSoundProblem,
  getLatestStart,
  getNameFromFile,
} from '@/lib/alarm-sound-plan';
import { inspectSound } from '@/lib/checkpoint-alarm';
import { haptics } from '@/lib/haptics';
import { playSoundFile, stopNotificationSoundPreview } from '@/lib/sound-preview';

const MARK_COUNT = 56;

type Source = 'file' | 'recording';
type Draft = { source: Source; uri: string; seconds: number; levels: number[] };
type Step =
  | { kind: 'start'; problem?: string }
  | { kind: 'recording' }
  | { kind: 'no-microphone' }
  | { kind: 'reading' }
  | { kind: 'review'; draft: Draft; problem?: string };

function getCode(error: unknown) {
  return (error as { code?: unknown } | null)?.code;
}

/** Records or picks a sound, then lets the person choose the part that rings. Or only renames the one there is. */
export default function OwnSoundScreen() {
  const { rename } = useLocalSearchParams<{ rename?: string }>();
  return rename ? <RenameSound /> : <MakeSound />;
}

function MakeSound() {
  const goBack = useGoBack('/alarm-sound');
  const colors = getAppColors(useColorScheme());
  const [step, setStep] = useState<Step>({ kind: 'start' });
  const [name, setName] = useState('');
  const [startSeconds, setStartSeconds] = useState(0);
  const [playedSeconds, setPlayedSeconds] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  /** The temporary copy, which goes when it is no longer needed. */
  const draftUri = useRef<string | null>(null);
  const isGone = useRef(false);

  const stop = useCallback(() => {
    stopNotificationSoundPreview();
    setPlayedSeconds(null);
  }, []);

  const keepDraft = useCallback((uri: string | null) => {
    if (draftUri.current && draftUri.current !== uri) {
      void discardDraft(draftUri.current);
    }
    draftUri.current = uri;
    if (isGone.current && uri) {
      draftUri.current = null;
      void discardDraft(uri);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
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

  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
      keepDraft(null);
    };
  }, [keepDraft]);

  const open = async (source: Source, uri: string, suggestedName: string) => {
    keepDraft(uri);
    setStep({ kind: 'reading' });

    try {
      const { seconds, levels } = await inspectSound(uri, MARK_COUNT);
      setName(suggestedName);
      setStartSeconds(0);
      setStep({ kind: 'review', draft: { source, uri, seconds, levels } });
    } catch (error) {
      haptics.error();
      keepDraft(null);
      setStep({ kind: 'start', problem: describeSoundProblem(getCode(error), source) });
    }
  };

  const record = async () => {
    stop();

    try {
      // iOS asks only here, after Record was tapped.
      const { granted } = await requestRecordingPermissionsAsync();
      if (!isGone.current) {
        setStep({ kind: granted ? 'recording' : 'no-microphone' });
      }
    } catch {
      setStep({ kind: 'start', problem: describeSoundProblem(null, 'recording') });
    }
  };

  const chooseFile = async () => {
    stop();

    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: 'audio/*' });
      if (!result.canceled) {
        await open('file', result.assets[0].uri, getNameFromFile(result.assets[0].name));
      }
    } catch {
      setStep({ kind: 'start', problem: describeSoundProblem(null, 'file') });
    }
  };

  const save = async (draft: Draft) => {
    stop();
    setIsSaving(true);

    try {
      await saveOwnSound({ uri: draft.uri, startSeconds, name });
      haptics.success();
      goBack();
    } catch (error) {
      haptics.error();
      setStep({ kind: 'review', draft, problem: describeSoundProblem(getCode(error), draft.source) });
    } finally {
      setIsSaving(false);
    }
  };

  const togglePlay = async (draft: Draft) => {
    if (playedSeconds !== null) {
      stop();
      return;
    }

    setPlayedSeconds(startSeconds);
    const hasStarted = await playSoundFile(draft.uri, {
      startSeconds,
      endSeconds: startSeconds + LONGEST_SOUND_SECONDS,
      onEnd: () => setPlayedSeconds(null),
      onProgress: (seconds) => setPlayedSeconds(Math.max(startSeconds, seconds)),
    });
    if (!hasStarted) {
      setPlayedSeconds(null);
    }
  };

  const topBar = (
    <FlowTopBar leftAccessibilityLabel="Go back" leftIcon="chevron-back" onLeftPress={goBack} title="Your own sound" />
  );

  if (step.kind === 'recording') {
    return (
      <AppScreen contentStyle={styles.content}>
        {topBar}
        <SoundRecorder
          onDone={(uri) => void open('recording', uri, DEFAULT_OWN_NAME)}
          onFail={(uri) => {
            if (uri) {
              void discardDraft(uri);
            }
            setStep({ kind: 'start', problem: describeSoundProblem(null, 'recording') });
          }}
        />
      </AppScreen>
    );
  }

  if (step.kind === 'no-microphone') {
    return (
      <AppScreen contentStyle={styles.content}>
        {topBar}
        <EmptyState
          actionLabel="Choose a file"
          description="That’s fine. You can choose a file, or allow the microphone in iPhone Settings and come back to record."
          fill
          icon="mic-off-outline"
          onAction={() => void chooseFile()}
          title="No microphone">
          <AppButton label="Open Settings" onPress={() => void Linking.openSettings()} variant="ghost" />
        </EmptyState>
      </AppScreen>
    );
  }

  if (step.kind === 'review') {
    const { draft, problem } = step;
    const isLong = getLatestStart(draft.seconds) > 0;

    return (
      <AppScreen
        contentStyle={styles.content}
        footer={
          <View style={styles.footer}>
            <AppButton
              busy={isSaving}
              busyLabel="Saving your sound"
              haptic={false}
              label="Use this sound"
              maxFontSizeMultiplier={2}
              onPress={() => void save(draft)}
            />
            <AppButton
              disabled={isSaving}
              label={draft.source === 'file' ? 'Choose another file' : 'Record again'}
              maxFontSizeMultiplier={2}
              onPress={() => void (draft.source === 'file' ? chooseFile() : record())}
              variant="ghost"
            />
          </View>
        }
        keyboardAware>
        {topBar}
        <View style={styles.sound}>
          <SoundRange
            levels={draft.levels}
            onChange={(seconds) => {
              stop();
              setStartSeconds(seconds);
            }}
            playedSeconds={playedSeconds}
            seconds={draft.seconds}
            startSeconds={startSeconds}
          />
          <AppButton
            icon={playedSeconds === null ? 'play' : 'stop'}
            label={playedSeconds === null ? 'Play' : 'Stop'}
            onPress={() => void togglePlay(draft)}
            size="compact"
            style={styles.play}
            variant="secondary"
          />
          <Text style={[styles.note, { color: colors.textSoft }]}>
            {isLong
              ? `An alarm sound can last ${LONGEST_SOUND_SECONDS} seconds, then it starts over. Drag to choose the part.`
              : 'It repeats until you stop the alarm. If it’s quiet, it’s made louder.'}
          </Text>
        </View>
        {problem ? (
          <Text accessibilityLiveRegion="polite" style={[styles.note, { color: colors.danger }]}>
            {problem}
          </Text>
        ) : null}
        <AppInput
          autoCapitalize="sentences"
          label="Name"
          maxLength={LONGEST_NAME}
          onChangeText={setName}
          placeholder={DEFAULT_OWN_NAME}
          returnKeyType="done"
          value={name}
        />
      </AppScreen>
    );
  }

  return (
    <AppScreen contentStyle={styles.content}>
      {topBar}
      {step.kind === 'reading' ? (
        <SpinnerText label="Opening your sound" />
      ) : (
        <>
          <View style={[styles.list, { borderBottomColor: colors.line }]}>
            <FlowListRow
              description={`Your voice, a dog, a song you hum. Up to ${LONGEST_SOUND_SECONDS} seconds.`}
              grouped
              onPress={() => void record()}
              title="Record"
            />
            <FlowListRow
              description="An MP3, M4A or WAV file. If it’s long, you choose the part."
              grouped
              onPress={() => void chooseFile()}
              title="Choose a file"
            />
          </View>
          {step.problem ? (
            <Text accessibilityLiveRegion="polite" style={[styles.note, { color: colors.danger }]}>
              {step.problem}
            </Text>
          ) : null}
          <Text style={[styles.note, { color: colors.textSoft }]}>
            It stays on this phone. It’s never uploaded or backed up, and it goes when you sign out.
          </Text>
        </>
      )}
    </AppScreen>
  );
}

function RenameSound() {
  const goBack = useGoBack('/alarm-sound');
  const colors = getAppColors(useColorScheme());
  const [name, setName] = useState<string | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    void readAlarmSound()
      .then(({ own }) => setName(own?.name ?? DEFAULT_OWN_NAME))
      .catch(() => setName(DEFAULT_OWN_NAME));
  }, []);

  const save = async () => {
    setIsSaving(true);
    setHasFailed(false);

    try {
      await renameOwnSound(name ?? '');
      haptics.success();
      goBack();
    } catch {
      haptics.error();
      setHasFailed(true);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AppScreen
      contentStyle={styles.content}
      footer={
        <AppButton
          busy={isSaving}
          busyLabel="Saving the name"
          disabled={!name?.trim()}
          haptic={false}
          label="Save"
          maxFontSizeMultiplier={2}
          onPress={() => void save()}
        />
      }
      keyboardAware>
      <FlowTopBar leftAccessibilityLabel="Go back" leftIcon="chevron-back" onLeftPress={goBack} title="Rename sound" />
      {name === null ? null : (
        <AppInput
          autoCapitalize="sentences"
          autoFocus
          label="Name"
          maxLength={LONGEST_NAME}
          onChangeText={setName}
          onSubmitEditing={() => (name.trim() ? void save() : undefined)}
          returnKeyType="done"
          value={name}
        />
      )}
      {hasFailed ? (
        <Text accessibilityLiveRegion="polite" style={[styles.note, { color: colors.danger }]}>
          The name couldn’t be saved. Try again.
        </Text>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: Spacing.xl,
    paddingBottom: Spacing.xl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  list: { borderBottomWidth: StyleSheet.hairlineWidth },
  sound: { gap: Spacing.lg },
  play: { alignSelf: 'center' },
  note: { ...TextPresets.body, fontSize: 15, lineHeight: 21 },
  footer: { gap: Spacing.sm },
});
