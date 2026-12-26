import * as Clipboard from 'expo-clipboard';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { AppScreen } from '@/components/ui/app-screen';
import { FlowTopBar } from '@/components/ui/flow-primitives';
import { StateCard } from '@/components/ui/state-card';
import { Gutter, Radius, Spacing, TabularType, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useGoBack } from '@/hooks/use-go-back';
import {
  cancelSystemAlarm,
  clearRingLog,
  getSystemAlarmAccess,
  listSystemAlarms,
  readRingLog,
  requestSystemAlarmAccess,
  scheduleSystemAlarm,
} from '@/lib/checkpoint-alarm';
import { haptics } from '@/lib/haptics';
import { ensureNotificationPermissionsAsync } from '@/lib/notifications';
import {
  STEP_STAND_INS,
  TAG_STAND_INS,
  readStepStandIn,
  readTagStandIn,
  saveStandIn,
} from '@/lib/proof-stand-in';
import { isRingTestAvailable } from '@/lib/ring-test-access';
import {
  RING_TEST_DELAYS,
  RING_TEST_REPEAT_SECONDS,
  RING_TEST_SITUATIONS,
  buildRingTests,
  describeRingStatus,
  formatRingTests,
  getPendingRingId,
  normalizeRingEvents,
  type Ring,
  type RingTest,
} from '@/lib/ring-test-plan';
import { RING_PUSH_DELAY_SECONDS } from '@/lib/ring-push-plan';
import { getExpoPushToken } from '@/lib/social/push';

const REFRESH_MS = 1000;

function readState() {
  return {
    access: getSystemAlarmAccess(),
    tests: buildRingTests(normalizeRingEvents(readRingLog()), listSystemAlarms(), Date.now()),
  };
}

function formatRingTime(ms: number) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatRingDateTime(ms: number) {
  return `${new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' })} ${formatRingTime(ms)}`;
}

/** Test builds only: proves that a real alarm rings, then rings again after Stop. */
export default function RingTestRoute() {
  return isRingTestAvailable ? <RingTestScreen /> : <Redirect href="/" />;
}

function RingTestScreen() {
  const goBack = useGoBack();
  const colors = getAppColors(useColorScheme());
  const [{ access, tests }, setState] = useState(readState);
  const [situation, setSituation] = useState<string>(RING_TEST_SITUATIONS[0]);
  const [delayId, setDelayId] = useState<string>(RING_TEST_DELAYS[0].id);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pushCode, setPushCode] = useState<string | null>(null);
  const delay = useMemo(() => RING_TEST_DELAYS.find((option) => option.id === delayId) ?? RING_TEST_DELAYS[0], [delayId]);

  // The log and the alarms change outside JavaScript, so read them again every second.
  useEffect(() => {
    const interval = setInterval(() => setState(readState()), REFRESH_MS);
    return () => clearInterval(interval);
  }, []);

  const run = useCallback(async (task: () => unknown) => {
    setIsWorking(true);
    setError(null);
    try {
      await task();
    } catch (caught) {
      haptics.error();
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setState(readState());
      setIsWorking(false);
    }
  }, []);

  const handleStart = () =>
    run(async () => {
      if ((await requestSystemAlarmAccess()) !== 'granted') {
        return;
      }
      await scheduleSystemAlarm({
        title: 'Ring test',
        time: { firesAtMs: Date.now() + delay.ms },
        repeatAfterStopSeconds: RING_TEST_REPEAT_SECONDS,
        detail: situation,
      });
    });

  const handleCopyPushCode = () =>
    run(async () => {
      if ((await requestSystemAlarmAccess()) !== 'granted') {
        return;
      }
      if (!(await ensureNotificationPermissionsAsync())) {
        throw new Error('Allow notifications for Checkpoint Alarm in iOS Settings, then try again.');
      }
      const code = await getExpoPushToken();
      await Clipboard.setStringAsync(code);
      haptics.success();
      setPushCode(code);
    });

  return (
    <AppScreen contentStyle={styles.content}>
      <FlowTopBar leftAccessibilityLabel="Go back" leftIcon="chevron-back" onLeftPress={goBack} title="Ring test" />

      {access === 'unsupported' ? (
        <StateCard
          description="Real alarms need an iPhone with iOS 26 or later."
          title="Can’t ring on this device"
        />
      ) : access === 'denied' ? (
        <StateCard
          actionLabel="Open Settings"
          description="Allow alarms for Checkpoint Alarm in iOS Settings, then come back."
          onAction={() => void Linking.openSettings()}
          title="Alarms are turned off"
        />
      ) : (
        <View style={styles.section}>
          <Text style={[styles.body, { color: colors.textSoft }]}>
            The alarm rings at the time you pick, then again a minute after you stop it.
          </Text>
          <ChoiceRow
            label="Situation"
            onChange={setSituation}
            options={RING_TEST_SITUATIONS.map((value) => ({ id: value, label: value }))}
            value={situation}
          />
          <ChoiceRow label="Ring in" onChange={setDelayId} options={RING_TEST_DELAYS} value={delayId} />
          <AppButton disabled={isWorking} label={`Ring in ${delay.label}`} onPress={handleStart} />

          <View style={[styles.push, { borderTopColor: colors.line }]}>
            <Text accessibilityRole="header" style={[styles.label, { color: colors.text }]}>
              Ring by push
            </Text>
            <Text style={[styles.body, { color: colors.textSoft }]}>
              {`Checks that a message from a server can ring this phone while it’s locked. Copy this phone’s push code, run the command below on your Mac, then lock the phone. It rings ${RING_PUSH_DELAY_SECONDS} seconds after the push arrives.`}
            </Text>
            <AppButton
              disabled={isWorking}
              label={pushCode ? 'Copied. Copy again' : 'Copy push code'}
              onPress={handleCopyPushCode}
              variant="secondary"
            />
            {pushCode ? (
              <Text selectable style={[styles.command, { color: colors.text }]}>
                {`npm run ring-push -- '${pushCode}'`}
              </Text>
            ) : null}
          </View>
        </View>
      )}

      <ProofStandIns />

      {error ? (
        <Text accessibilityLiveRegion="polite" style={[styles.body, { color: colors.danger }]}>
          {error}
        </Text>
      ) : null}

      {tests.length > 0 ? (
        <View>
          <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>
            Results
          </Text>
          {tests.map((test) => (
            <ResultRow
              key={test.id}
              onCancel={(alarmId) => void run(() => cancelSystemAlarm(alarmId))}
              test={test}
            />
          ))}
          <View style={styles.actions}>
            <AppButton
              label="Share results"
              onPress={() => void run(() => Share.share({ message: formatRingTests(tests, formatRingDateTime) }))}
              variant="secondary"
            />
            <AppButton
              disabled={tests.some((test) => getPendingRingId(test))}
              label="Clear results"
              onPress={() => void run(clearRingLog)}
              variant="ghost"
            />
          </View>
        </View>
      ) : null}
    </AppScreen>
  );
}

/** Lets a phone without a step counter or a tag reader, such as the simulator, show every state. */
function ProofStandIns() {
  const colors = getAppColors(useColorScheme());
  const [steps, setSteps] = useState<string>(() => readStepStandIn() ?? 'off');
  const [tag, setTag] = useState<string>(() => readTagStandIn() ?? 'off');

  return (
    <View style={[styles.push, { borderTopColor: colors.line }]}>
      <Text accessibilityRole="header" style={[styles.label, { color: colors.text }]}>
        Pretend to walk or tap
      </Text>
      <Text style={[styles.body, { color: colors.textSoft }]}>
        Stands in for the step counter and the tag reader until you turn it off. Only in test builds.
      </Text>
      <ChoiceRow
        label="Steps"
        onChange={(id) => {
          saveStandIn('steps', id);
          setSteps(id);
        }}
        options={STEP_STAND_INS}
        value={steps}
      />
      <ChoiceRow
        label="Tag"
        onChange={(id) => {
          saveStandIn('tag', id);
          setTag(id);
        }}
        options={TAG_STAND_INS}
        value={tag}
      />
    </View>
  );
}

function ChoiceRow({
  label,
  onChange,
  options,
  value,
}: {
  label: string;
  onChange: (id: string) => void;
  options: readonly { id: string; label: string }[];
  value: string;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={styles.choiceGroup}>
      <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
      <View accessibilityLabel={label} accessibilityRole="radiogroup" style={styles.choices}>
        {options.map((option) => {
          const isSelected = option.id === value;
          return (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked: isSelected }}
              key={option.id}
              onPress={() => {
                haptics.selection();
                onChange(option.id);
              }}
              style={[styles.choice, { backgroundColor: isSelected ? colors.primary : colors.primarySurface }]}>
              <Text style={[styles.choiceText, { color: isSelected ? colors.primaryText : colors.text }]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function ResultRow({ onCancel, test }: { onCancel: (alarmId: string) => void; test: RingTest }) {
  const colors = getAppColors(useColorScheme());
  const pendingId = getPendingRingId(test);

  return (
    <View style={[styles.result, { borderTopColor: colors.line }]}>
      <Text style={[styles.label, { color: colors.text }]}>{test.situation}</Text>
      <RingLine name="First ring" ring={test.first} />
      {test.second ? <RingLine name="Second ring" ring={test.second} /> : null}
      {pendingId ? (
        <AppButton
          accessibilityLabel={`Cancel the ${test.situation} test`}
          label="Cancel"
          onPress={() => onCancel(pendingId)}
          size="compact"
          style={styles.cancel}
          variant="secondary"
        />
      ) : null}
    </View>
  );
}

function RingLine({ name, ring }: { name: string; ring: Ring }) {
  const colors = getAppColors(useColorScheme());
  const isProblem = ring.status.kind === 'unconfirmed' || ring.status.kind === 'not-set';

  return (
    <Text style={[styles.ring, { color: isProblem ? colors.danger : colors.textSoft }]}>
      {name}
      {ring.dueAtMs === undefined ? '' : `, ${formatRingTime(ring.dueAtMs)}`}
      {`. ${describeRingStatus(ring.status)}`}
    </Text>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: Spacing.xl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  section: { gap: Spacing.xl },
  push: { borderTopWidth: StyleSheet.hairlineWidth, gap: Spacing.md, paddingTop: Spacing.xl },
  command: { ...TabularType, fontSize: 13, lineHeight: 19 },
  body: { ...TextPresets.body, fontSize: 17, lineHeight: 24 },
  heading: { ...TextPresets.title, fontSize: 22, lineHeight: 28, marginBottom: Spacing.md },
  label: { ...TextPresets.label, fontSize: 17, lineHeight: 23 },
  choiceGroup: { gap: Spacing.sm },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  choice: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
  },
  choiceText: { ...TextPresets.label, fontSize: 15, lineHeight: 20 },
  result: { borderTopWidth: StyleSheet.hairlineWidth, gap: 2, paddingVertical: Spacing.lg },
  ring: { ...TabularType, fontSize: 15, lineHeight: 21 },
  cancel: { alignSelf: 'flex-start', marginTop: Spacing.sm },
  actions: { gap: Spacing.sm, marginTop: Spacing.md },
});
