import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  GestureResponderEvent,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
  type TextInstance,
} from 'react-native';
import Animated, {
  FadeIn,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { AppButton } from '@/components/ui/app-button';
import { AppInput } from '@/components/ui/app-input';
import { GlassMaterial } from '@/components/ui/glass-surface';
import { dialogExitTiming, dockSpring, homeRevealTiming } from '@/constants/motion';
import { Fonts, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useKeyboardVisible } from '@/hooks/use-keyboard-visible';
import { haptics } from '@/lib/haptics';
import { removeCircleMember } from '@/lib/social/circles';
import { blockPerson, reportPerson } from '@/lib/social/safety';
import {
  CircleRunner,
  PersonOutcome,
  REPORT_DETAILS_MAX_LENGTH,
  REPORT_REASONS,
  ReportReason,
  describePersonOutcome,
  getBlockCircleEffect,
  getServerMessage,
} from '@/lib/social/safety-plan';
import { useModalAccessibility } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';

export type PersonSheetTarget = {
  id: string;
  displayName: string;
  handle: string;
  circleId: string;
  circleName: string;
  circleRunner: CircleRunner;
  /** The check-in the sheet was opened from, so a report can point at it. */
  alarmEventId?: string;
};

export type PersonSheetOpener = GestureResponderEvent['currentTarget'];

type Step = 'menu' | 'report' | 'reported' | 'block' | 'remove';

const stepIn = FadeIn.duration(180);
/** The counter only matters near the end. */
const DETAILS_COUNTER_FROM = REPORT_DETAILS_MAX_LENGTH - 100;

/**
 * Report, block or remove someone. Every question is a step in this one sheet, because iOS is
 * unreliable at showing a dialog over a sheet.
 */
export function PersonSheet({
  onClose,
  onDone,
  openerRef,
  target,
}: {
  onClose: () => void;
  /** Called once the server has done it and the sheet is gone. */
  onDone: (outcome: PersonOutcome, person: PersonSheetTarget) => void;
  openerRef: React.RefObject<PersonSheetOpener | null>;
  /** Null closes the sheet. */
  target: PersonSheetTarget | null;
}) {
  const colors = getAppColors(useColorScheme());
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { reduceMotion } = useMaterialPreferences();
  const isKeyboardVisible = useKeyboardVisible();
  // Kept while the sheet closes, so its words don't disappear before it does.
  const [person, setPerson] = useState(target);
  const [isMounted, setIsMounted] = useState(false);
  useModalAccessibility(isMounted);
  const [step, setStep] = useState<Step>('menu');
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [reportId, setReportId] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');
  const progress = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const headingRef = useRef<TextInstance>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const detailsTopRef = useRef(0);
  const isEditingDetailsRef = useRef(false);
  const outcomeRef = useRef<PersonOutcome | null>(null);
  const finishRef = useRef<() => void>(() => {});
  const isVisible = target !== null;

  if (target && target !== person) {
    setPerson(target);
  }

  if (isVisible && !isMounted) {
    setIsMounted(true);
    setStep('menu');
    setReason(null);
    setDetails('');
    setError('');
    setIsBusy(false);
  }

  useEffect(() => {
    finishRef.current = () => {
      setIsMounted(false);
      contentHeight.set(0);

      if (outcomeRef.current && person) {
        onDone(outcomeRef.current, person);
      }
    };
  });

  const finish = useCallback(() => finishRef.current(), []);

  useEffect(() => {
    if (!isMounted) {
      return;
    }

    if (isVisible) {
      outcomeRef.current = null;
      progress.set(reduceMotion ? 1 : withSpring(1, dockSpring));
      return;
    }

    if (reduceMotion) {
      progress.set(0);
      finish();
      return;
    }

    progress.set(
      withTiming(0, dialogExitTiming, (finished) => {
        if (finished) {
          scheduleOnRN(finish);
        }
      })
    );
  }, [finish, isMounted, isVisible, progress, reduceMotion]);

  const focusHeading = () => {
    if (headingRef.current) {
      AccessibilityInfo.sendAccessibilityEvent(headingRef.current, 'focus');
    }
  };

  useEffect(() => {
    if (step === 'menu') {
      return;
    }

    // The new heading has to be on screen before VoiceOver can move to it.
    const timeout = setTimeout(focusHeading, 100);
    return () => clearTimeout(timeout);
  }, [step]);

  const showDetails = useCallback(() => {
    if (isEditingDetailsRef.current) {
      scrollRef.current?.scrollTo({ animated: !reduceMotion, y: detailsTopRef.current });
    }
  }, [reduceMotion]);

  useEffect(() => {
    // While the keyboard is still rising the sheet can't scroll far enough, so this finishes the job.
    const shown = Keyboard.addListener('keyboardDidShow', showDetails);
    return () => shown.remove();
  }, [showDetails]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: interpolate(progress.get(), [0, 1], [height, 0]) }],
  }));
  // The sheet grows and shrinks to fit each step instead of jumping. Until it is measured it fits by itself.
  const bodyStyle = useAnimatedStyle(() => (contentHeight.get() > 0 ? { height: contentHeight.get() } : {}));

  const handleContentSizeChange = (_width: number, nextHeight: number) => {
    const isFirst = contentHeight.get() === 0;
    contentHeight.set(isFirst || reduceMotion ? nextHeight : withTiming(nextHeight, homeRevealTiming));
  };

  const goTo = (nextStep: Step) => {
    haptics.selection();
    setError('');
    setStep(nextStep);
    if (nextStep === 'report') {
      setReportId(randomUUID());
    }
    scrollRef.current?.scrollTo({ animated: false, y: 0 });
  };

  // Closing halfway would leave them not knowing whether it worked.
  const close = () => {
    if (!isBusy) {
      Keyboard.dismiss();
      onClose();
    }
  };

  /**
   * Keeps the sheet open with everything in it unless the server says it is done. It stays busy
   * after that, so a second tap does nothing while the sheet closes.
   */
  const run = async (action: () => Promise<void>, failure: string) => {
    setIsBusy(true);
    setError('');
    Keyboard.dismiss();

    try {
      await action();
      haptics.success();
      return true;
    } catch (caught) {
      const message = getServerMessage(caught) ?? failure;
      haptics.error();
      setError(message);
      setIsBusy(false);
      if (Platform.OS === 'ios') {
        AccessibilityInfo.announceForAccessibility(message);
      }
      return false;
    }
  };

  if (!person) {
    return null;
  }

  const name = person.displayName;

  const handleReport = async () => {
    if (!reason) {
      return;
    }

    const isSent = await run(
      () =>
        reportPerson({
          alarmEventId: person.alarmEventId,
          circleId: person.circleId,
          details,
          personId: person.id,
          reason,
          reportId,
        }),
      'Your report wasn’t sent. Check your connection and try again.'
    );

    if (isSent) {
      setIsBusy(false);
      setStep('reported');
      scrollRef.current?.scrollTo({ animated: false, y: 0 });
    }
  };

  const handleBlock = async () => {
    if (await run(() => blockPerson(person.id), `${name} isn’t blocked yet. Check your connection and try again.`)) {
      outcomeRef.current = 'blocked';
      onClose();
    }
  };

  const handleRemove = async () => {
    const isRemoved = await run(
      () => removeCircleMember(person.circleId, person.id),
      `${name} wasn’t removed. Check your connection and try again.`
    );

    if (isRemoved) {
      outcomeRef.current = 'removed';
      onClose();
    }
  };

  const heading = (title: string) => (
    <Text accessibilityRole="header" ref={headingRef} style={[styles.title, { color: colors.text }]}>
      {title}
    </Text>
  );
  const body = (text: string) => <Text style={[styles.text, { color: colors.textSoft }]}>{text}</Text>;
  const errorMessage = error ? (
    <Text accessibilityLiveRegion="polite" style={[styles.text, { color: colors.danger }]}>
      {error}
    </Text>
  ) : null;
  // A wash of ink, as in dialogs, so it still shows on the raised dark sheet.
  const cancelButton = (
    <AppButton
      disabled={isBusy}
      label="Cancel"
      onPress={close}
      style={{ backgroundColor: colors.ring }}
      variant="secondary"
    />
  );

  const steps: Record<Step, ReactNode> = {
    menu: (
      <>
        <View style={styles.header}>
          {heading(name)}
          {body([person.handle ? `@${person.handle}` : null, person.circleName].filter(Boolean).join(' · '))}
        </View>
        <View style={[styles.list, { borderBottomColor: colors.line }]}>
          <MenuRow
            icon="flag-outline"
            label={person.alarmEventId ? 'Report this check-in' : `Report ${name}`}
            onPress={() => goTo('report')}
          />
          <MenuRow destructive icon="ban-outline" label={`Block ${name}`} onPress={() => goTo('block')} />
          {person.circleRunner === 'me' ? (
            <MenuRow
              destructive
              icon="person-remove-outline"
              label="Remove from circle"
              onPress={() => goTo('remove')}
            />
          ) : null}
        </View>
        {cancelButton}
      </>
    ),
    report: (
      <>
        <View style={styles.header}>
          {heading(`Report ${name}`)}
          {body(`This goes to the people who make Checkpoint Alarm. ${name} isn’t told.`)}
        </View>
        <View
          accessibilityLabel="What is wrong"
          accessibilityRole="radiogroup"
          style={[styles.list, { borderBottomColor: colors.line }]}>
          {REPORT_REASONS.map((option) => {
            const isSelected = option.key === reason;

            return (
              <Pressable
                accessibilityLabel={option.label}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected, disabled: isBusy }}
                disabled={isBusy}
                key={option.key}
                onPress={() => {
                  haptics.selection();
                  setReason(option.key);
                }}
                style={({ pressed }) => [styles.row, { borderTopColor: colors.line }, pressed && styles.pressed]}>
                <Ionicons
                  color={isSelected ? colors.accent : colors.borderStrong}
                  name={isSelected ? 'radio-button-on' : 'radio-button-off'}
                  size={22}
                />
                <Text style={[styles.rowLabel, { color: colors.text }]}>{option.label}</Text>
              </Pressable>
            );
          })}
        </View>
        {reason === 'safety' ? (
          <Text accessibilityLiveRegion="polite" style={[styles.text, { color: colors.text }]}>
            If someone is in danger now, call your local emergency number.
          </Text>
        ) : null}
        <View
          onLayout={(event) => {
            detailsTopRef.current = event.nativeEvent.layout.y;
          }}>
          <AppInput
            editable={!isBusy}
            helper={
              details.length >= DETAILS_COUNTER_FROM ? `${details.length} of ${REPORT_DETAILS_MAX_LENGTH}` : undefined
            }
            inputStyle={styles.details}
            label="Anything else we should know? (optional)"
            maxLength={REPORT_DETAILS_MAX_LENGTH}
            multiline
            onBlur={() => {
              isEditingDetailsRef.current = false;
            }}
            onChangeText={setDetails}
            onFocus={() => {
              isEditingDetailsRef.current = true;
            }}
            value={details}
          />
        </View>
        {errorMessage}
        <View style={styles.actions}>
          <AppButton
            disabled={!reason || isBusy}
            label={isBusy ? 'Sending…' : 'Send report'}
            onPress={() => {
              void handleReport();
            }}
          />
          {cancelButton}
        </View>
      </>
    ),
    reported: (
      <>
        <View style={styles.header}>
          {heading('Report sent')}
          {body('Thank you. We read every report.')}
        </View>
        <View style={styles.actions}>
          <AppButton label={`Block ${name} too`} onPress={() => goTo('block')} variant="danger" />
          <AppButton
            label="Done"
            onPress={close}
            style={{ backgroundColor: colors.ring }}
            variant="secondary"
          />
        </View>
      </>
    ),
    block: (
      <>
        <View style={styles.header}>
          {heading(`Block ${name}?`)}
          {body('You won’t see or hear from each other: no check-ins, cheers, nudges or alerts.')}
          {body(getBlockCircleEffect(name, person.circleName, person.circleRunner))}
          {body(`The same goes for any other circles you share. ${name} isn’t told, but may notice.`)}
        </View>
        {errorMessage}
        <View style={styles.actions}>
          <AppButton
            accessibilityLabel={isBusy ? `Blocking ${name}` : `Block ${name}`}
            disabled={isBusy}
            label={isBusy ? 'Blocking…' : 'Block'}
            onPress={() => {
              void handleBlock();
            }}
            variant="danger"
          />
          {cancelButton}
        </View>
      </>
    ),
    remove: (
      <>
        <View style={styles.header}>
          {heading(`Remove ${name}?`)}
          {body(
            'They stop seeing this circle and it stops seeing their check-ins. The invite code changes, so invites you already sent stop working.'
          )}
        </View>
        {errorMessage}
        <View style={styles.actions}>
          <AppButton
            accessibilityLabel={isBusy ? `Removing ${name}` : `Remove ${name}`}
            disabled={isBusy}
            label={isBusy ? 'Removing…' : 'Remove'}
            onPress={() => {
              void handleRemove();
            }}
            variant="danger"
          />
          {cancelButton}
        </View>
      </>
    ),
  };

  return (
    <Modal
      animationType="none"
      onDismiss={() => {
        const opener = openerRef.current;
        openerRef.current = null;

        if (outcomeRef.current) {
          // Their row is gone, so there is nothing to go back to.
          if (Platform.OS === 'ios') {
            AccessibilityInfo.announceForAccessibility(describePersonOutcome(name, outcomeRef.current));
          }
        } else if (opener && typeof opener !== 'number') {
          AccessibilityInfo.sendAccessibilityEvent(opener, 'focus');
        }
      }}
      onRequestClose={close}
      onShow={focusHeading}
      statusBarTranslucent
      transparent
      visible={isMounted}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.overlay}>
        <Animated.View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }, backdropStyle]}>
          <Pressable
            accessibilityLabel="Close"
            accessibilityRole="button"
            onPress={() => {
              // The first tap outside only puts the keyboard away, so typed words aren't lost.
              if (isKeyboardVisible) {
                Keyboard.dismiss();
              } else {
                close();
              }
            }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          onAccessibilityEscape={close}
          style={[
            styles.sheet,
            {
              marginBottom: isKeyboardVisible ? Spacing.sm : Math.max(Spacing.sm, insets.bottom),
              marginTop: insets.top + Spacing.sm,
            },
            sheetStyle,
          ]}>
          <GlassMaterial material="sheet" radius={Radius.xl} />
          <Animated.View style={[styles.body, bodyStyle]}>
            <ScrollView
              bounces={false}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={handleContentSizeChange}
              // The keyboard just took its space, so bring the field back into view.
              onLayout={showDetails}
              ref={scrollRef}>
              <Animated.View
                entering={reduceMotion || step === 'menu' ? undefined : stepIn}
                key={step}
                style={styles.content}>
                {steps[step]}
              </Animated.View>
            </ScrollView>
          </Animated.View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function MenuRow({
  destructive = false,
  icon,
  label,
  onPress,
}: {
  destructive?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  const colors = getAppColors(useColorScheme());
  const color = destructive ? colors.danger : colors.text;

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderTopColor: colors.line }, pressed && styles.pressed]}>
      <Ionicons color={color} name={icon} size={22} />
      <Text style={[styles.rowLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    alignSelf: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.xl,
    flexShrink: 1,
    marginHorizontal: Spacing.sm,
    maxWidth: 584,
    overflow: 'hidden',
    width: '96%',
  },
  body: {
    flexShrink: 1,
  },
  content: {
    gap: Spacing.lg,
    padding: Spacing.lg + 4,
  },
  header: {
    gap: Spacing.sm,
  },
  title: {
    fontFamily: Fonts.sans,
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.35,
    lineHeight: 27,
  },
  text: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 21,
  },
  list: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  row: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 52,
    paddingVertical: Spacing.md,
  },
  rowLabel: {
    ...TextPresets.label,
    flex: 1,
    fontSize: 17,
    lineHeight: 22,
  },
  // Long text scrolls inside the field, so the line being typed never ends up under the keyboard.
  details: {
    maxHeight: 160,
  },
  actions: {
    gap: Spacing.sm,
  },
  pressed: {
    opacity: 0.6,
  },
});
