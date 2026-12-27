import DateTimePicker from '@react-native-community/datetimepicker';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { useModalAccessibility } from '@/providers/app-dialog-provider';
import {
  AccessibilityInfo,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { AppButton } from '@/components/ui/app-button';
import { DialTimePicker } from '@/components/ui/dial-time-picker';
import { GlassMaterial } from '@/components/ui/glass-surface';
import { dialogExitTiming, dockSpring } from '@/constants/motion';
import { Fonts, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useMaterialPreferences } from '@/providers/material-preferences';

type DateTimeSheetProps = {
  confirmLabel: string;
  description?: string | ((value: Date) => string);
  maximumDate?: Date;
  minimumDate?: Date;
  mode: 'date' | 'time';
  onClose: () => void;
  returnFocusRef?: React.RefObject<ViewInstance | null>;
  /** Only called by the confirm button, so closing the sheet any other way changes nothing. */
  onConfirm: (value: Date) => void;
  /** Common answers, above the picker. */
  shortcuts?: ReactNode;
  title: string;
  value: Date;
  visible: boolean;
};

/**
 * The time or the date, set away from the form. Inside a scrolling form a wheel catches the scroll
 * and changes the time by accident. The dial sets the time roughly, the native wheel to the minute.
 */
export function DateTimeSheet({
  confirmLabel,
  description,
  maximumDate,
  minimumDate,
  mode,
  onClose,
  returnFocusRef,
  onConfirm,
  shortcuts,
  title,
  value,
  visible,
}: DateTimeSheetProps) {
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const insets = useSafeAreaInsets();
  const { reduceMotion } = useMaterialPreferences();
  const [isMounted, setIsMounted] = useState(visible);
  useModalAccessibility(isMounted);
  const [draft, setDraft] = useState(value);
  const [wasVisible, setWasVisible] = useState(visible);
  const progress = useSharedValue(0);
  const { fontScale, height, width } = useWindowDimensions();
  // On a short screen or at large text the wheel alone is the better tool.
  const dialSize = Math.min(300, width - 72, height - (shortcuts ? 526 : 470));
  const showDial = mode === 'time' && fontScale < 1.4 && dialSize >= 220;

  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setDraft(value);
      setIsMounted(true);
    }
  }

  const unmount = useCallback(() => setIsMounted(false), []);

  useEffect(() => {
    if (!isMounted) {
      return;
    }

    if (visible) {
      progress.set(reduceMotion ? 1 : withSpring(1, dockSpring));
      return;
    }

    if (reduceMotion) {
      progress.set(0);
      unmount();
      return;
    }

    progress.set(
      withTiming(0, dialogExitTiming, (finished) => {
        if (finished) {
          scheduleOnRN(unmount);
        }
      })
    );
  }, [isMounted, progress, reduceMotion, unmount, visible]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: interpolate(progress.get(), [0, 1], [mode === 'date' || showDial ? 760 : 420, 0]) }],
  }));

  return (
    <Modal
      animationType="none"
      onDismiss={() => {
        if (returnFocusRef?.current) AccessibilityInfo.sendAccessibilityEvent(returnFocusRef.current, 'focus');
      }}
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={isMounted}>
      <GestureHandlerRootView style={styles.overlay}>
        <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }, backdropStyle]}>
          <Pressable
            accessibilityLabel="Close without changing anything"
            accessibilityRole="button"
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={[
            styles.sheet,
            { marginBottom: Math.max(Spacing.sm, insets.bottom) },
            sheetStyle,
          ]}>
          <GlassMaterial material="sheet" radius={Radius.xl} />
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            {title}
          </Text>
          {description ? (
            <Text style={[styles.description, { color: colors.textSoft }]}>
              {typeof description === 'function' ? description(draft) : description}
            </Text>
          ) : null}
          {shortcuts}
          {showDial ? <DialTimePicker onChange={setDraft} size={dialSize} value={draft} /> : null}
          <DateTimePicker
            accentColor={colors.primary}
            display={mode === 'time' ? 'spinner' : 'inline'}
            maximumDate={maximumDate}
            minimumDate={minimumDate}
            mode={mode}
            onChange={(event, selectedTime) => {
              if (event.type === 'set' && selectedTime) {
                setDraft(selectedTime);
              }
            }}
            style={mode === 'date' ? styles.calendar : showDial ? styles.shortWheel : styles.wheel}
            themeVariant={colorScheme === 'dark' ? 'dark' : 'light'}
            value={draft}
          />
          <View style={styles.actions}>
            {/* A wash of ink, as in dialogs, so it still shows on the raised dark sheet. */}
            <AppButton label="Cancel" onPress={onClose} style={[styles.action, { backgroundColor: colors.ring }]} variant="secondary" />
            <AppButton label={confirmLabel} onPress={() => onConfirm(draft)} style={styles.action} />
          </View>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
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
    gap: Spacing.md,
    marginHorizontal: Spacing.sm,
    maxWidth: 584,
    overflow: 'hidden',
    padding: Spacing.lg + 4,
    width: '96%',
  },
  title: {
    fontFamily: Fonts.sans,
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.35,
    lineHeight: 27,
  },
  // The native wheel is always 320 wide and sticks to the left of anything wider.
  wheel: {
    alignSelf: 'center',
    height: 216,
    width: 320,
  },
  shortWheel: {
    alignSelf: 'center',
    height: 132,
    width: 320,
  },
  calendar: {
    alignSelf: 'center',
    height: 340,
    width: 320,
  },
  description: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 21,
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  action: {
    flex: 1,
  },
});
