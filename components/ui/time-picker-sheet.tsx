import DateTimePicker from '@react-native-community/datetimepicker';
import { useCallback, useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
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
import { GlassMaterial } from '@/components/ui/glass-surface';
import { dialogExitTiming, dockSpring } from '@/constants/motion';
import { Fonts, Radius, Spacing, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useMaterialPreferences } from '@/providers/material-preferences';

type TimePickerSheetProps = {
  onClose: () => void;
  /** Only called by "Set time", so closing the sheet any other way keeps the old time. */
  onConfirm: (time: Date) => void;
  title: string;
  value: Date;
  visible: boolean;
};

/**
 * The iOS time wheel, away from the form. Inside a scrolling form the wheel
 * catches the scroll and changes the time by accident.
 */
export function TimePickerSheet({ onClose, onConfirm, title, value, visible }: TimePickerSheetProps) {
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const insets = useSafeAreaInsets();
  const { reduceMotion } = useMaterialPreferences();
  const [isMounted, setIsMounted] = useState(visible);
  const [draft, setDraft] = useState(value);
  const [wasVisible, setWasVisible] = useState(visible);
  const progress = useSharedValue(0);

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
    transform: [{ translateY: interpolate(progress.get(), [0, 1], [420, 0]) }],
  }));

  return (
    <Modal
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={isMounted}>
      <View style={styles.overlay}>
        <Animated.View
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }, backdropStyle]}>
          <Pressable
            accessibilityLabel="Close without changing the time"
            accessibilityRole="button"
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            { borderColor: colors.border, marginBottom: Math.max(Spacing.sm, insets.bottom) },
            sheetStyle,
          ]}>
          <GlassMaterial material="sheet" radius={Radius.xl} />
          <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
            {title}
          </Text>
          <DateTimePicker
            display="spinner"
            mode="time"
            onChange={(event, selectedTime) => {
              if (event.type === 'set' && selectedTime) {
                setDraft(selectedTime);
              }
            }}
            style={styles.wheel}
            themeVariant={colorScheme === 'dark' ? 'dark' : 'light'}
            value={draft}
          />
          <View style={styles.actions}>
            <AppButton label="Cancel" onPress={onClose} style={styles.action} variant="secondary" />
            <AppButton label="Set time" onPress={() => onConfirm(draft)} style={styles.action} />
          </View>
        </Animated.View>
      </View>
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
    borderRadius: Radius.xl,
    borderWidth: 1,
    gap: Spacing.md,
    marginHorizontal: Spacing.sm,
    maxWidth: 584,
    overflow: 'hidden',
    padding: Spacing.lg,
    width: '96%',
  },
  title: {
    fontFamily: Fonts.serif,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.35,
    lineHeight: 27,
  },
  // The native wheel is always 320 wide and sticks to the left of anything wider.
  wheel: {
    alignSelf: 'center',
    height: 216,
    width: 320,
  },
  actions: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  action: {
    flex: 1,
  },
});
