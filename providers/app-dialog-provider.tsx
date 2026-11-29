import { GlassSurface } from '@/components/ui/glass-surface';
import { Ionicons } from '@expo/vector-icons';
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { dialogExitTiming, dialogSpring } from '@/constants/motion';
import { Fonts, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';
import { useMaterialPreferences } from '@/providers/material-preferences';

type DialogTone = 'primary' | 'danger' | 'warning';

type ConfirmDialogOptions = {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  tone?: DialogTone;
};

type AlertDialogOptions = {
  title: string;
  description: string;
  dismissLabel?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  tone?: DialogTone;
};

type ActiveDialog = ConfirmDialogOptions & {
  mode: 'alert' | 'confirm';
};

type AppDialogContextValue = {
  alert: (options: AlertDialogOptions) => Promise<void>;
  confirm: (options: ConfirmDialogOptions) => Promise<boolean>;
};

const AppDialogContext = createContext<AppDialogContextValue | null>(null);

export function AppDialogProvider({ children }: { children: ReactNode }) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const [dialog, setDialog] = useState<ActiveDialog | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const resolveRef = useRef<((confirmed: boolean) => void) | null>(null);
  const isClosingRef = useRef(false);
  const isVisibleRef = useRef(false);
  const progress = useSharedValue(0);

  const openDialog = useCallback((nextDialog: ActiveDialog) => {
    isClosingRef.current = false;
    isVisibleRef.current = true;
    setDialog(nextDialog);
    setIsVisible(true);
    if (nextDialog.tone === 'danger' || nextDialog.tone === 'warning') {
      haptics.warning();
    } else {
      haptics.tap();
    }
  }, []);

  const confirm = useCallback((options: ConfirmDialogOptions) => {
    resolveRef.current?.(false);
    resolveRef.current = null;
    openDialog({ ...options, mode: 'confirm' });

    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
    });
  }, [openDialog]);

  const alert = useCallback((options: AlertDialogOptions) => {
    resolveRef.current?.(false);
    resolveRef.current = null;
    openDialog({
      ...options,
      confirmLabel: options.dismissLabel ?? 'Got it',
      mode: 'alert',
    });

    return new Promise<void>((resolve) => {
      resolveRef.current = () => resolve();
    });
  }, [openDialog]);

  const finishClose = useCallback(() => {
    if (!isVisibleRef.current) {
      setDialog(null);
    }
  }, []);

  const dismiss = useCallback((confirmed: boolean) => {
    if (isClosingRef.current) {
      return;
    }

    isClosingRef.current = true;
    isVisibleRef.current = false;
    if (confirmed) {
      haptics.tap();
    } else {
      haptics.selection();
    }
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setIsVisible(false);
    if (reduceMotion) {
      progress.set(0);
      setDialog(null);
    }
    resolve?.(confirmed);
  }, [progress, reduceMotion]);

  useEffect(() => {
    if (!dialog) {
      return;
    }

    if (reduceMotion) {
      progress.set(isVisible ? 1 : 0);
      if (!isVisible) {
        setDialog(null);
      }
      return;
    }

    if (isVisible) {
      progress.set(0);
      progress.set(withSpring(1, dialogSpring));
      return;
    }

    progress.set(withTiming(0, dialogExitTiming, (finished) => {
      if (finished) {
        scheduleOnRN(finishClose);
      }
    }));
  }, [dialog, finishClose, isVisible, progress, reduceMotion]);

  useEffect(() => {
    return () => {
      resolveRef.current?.(false);
    };
  }, []);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
  }));

  const cardStyle = useAnimatedStyle(() => {
    const value = progress.get();
    return {
      opacity: interpolate(value, [0, 0.35, 1], [0, 1, 1]),
      transform: [
        { translateY: reduceMotion ? 0 : interpolate(value, [0, 1], [12, 0]) },
        { scale: reduceMotion ? 1 : interpolate(value, [0, 1], [0.94, 1]) },
      ],
    };
  });

  const tone = dialog?.tone ?? 'primary';
  const toneColor = tone === 'danger' ? colors.danger : tone === 'warning' ? colors.warning : colors.primary;
  const toneSurface =
    tone === 'danger' ? colors.dangerSurface : tone === 'warning' ? colors.warningSurface : colors.primarySurface;
  const confirmTextColor = tone === 'danger' ? colors.dangerText : tone === 'warning' ? colors.warningText : colors.primaryText;

  return (
    <AppDialogContext.Provider value={{ alert, confirm }}>
      {children}
      <Modal
        animationType="none"
        onRequestClose={() => dismiss(false)}
        statusBarTranslucent
        transparent
        visible={Boolean(dialog)}>
        <View style={styles.modalRoot}>
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: colors.overlay,
              },
              backdropStyle,
            ]}>
            <Pressable
              accessibilityLabel="Dismiss dialog"
              accessibilityRole="button"
              onPress={() => dismiss(false)}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>

          {dialog ? (
            <Animated.View style={[styles.dialogWrap, cardStyle]}>
              <GlassSurface accessibilityViewIsModal material="sheet" style={styles.dialog}>
                <View style={[styles.iconBadge, { backgroundColor: toneSurface }]}>
                  <Ionicons
                    color={toneColor}
                    name={dialog.icon ?? (tone === 'danger' ? 'alert-circle-outline' : 'sparkles-outline')}
                    size={26}
                  />
                </View>

                <View style={styles.copy}>
                  <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
                    {dialog.title}
                  </Text>
                  <Text style={[styles.description, { color: colors.textSoft }]}>{dialog.description}</Text>
                </View>

                <View style={styles.actions}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => dismiss(true)}
                    style={({ pressed }) => [
                      styles.actionButton,
                      {
                        backgroundColor: toneColor,
                        borderColor: toneColor,
                      },
                      pressed && styles.pressed,
                    ]}>
                    <Text style={[styles.confirmLabel, { color: confirmTextColor }]}>{dialog.confirmLabel}</Text>
                  </Pressable>
                  {dialog.mode === 'confirm' ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => dismiss(false)}
                      style={({ pressed }) => [
                        styles.actionButton,
                        {
                          backgroundColor: colors.panelMuted,
                          borderColor: colors.line,
                        },
                        pressed && styles.pressed,
                      ]}>
                      <Text style={[styles.cancelLabel, { color: colors.text }]}>{dialog.cancelLabel ?? 'Cancel'}</Text>
                    </Pressable>
                  ) : null}
                </View>
              </GlassSurface>
            </Animated.View>
          ) : null}
        </View>
      </Modal>
    </AppDialogContext.Provider>
  );
}

export function useAppDialog() {
  const context = useContext(AppDialogContext);

  if (!context) {
    throw new Error('useAppDialog must be used within AppDialogProvider');
  }

  return context;
}

const styles = StyleSheet.create({
  modalRoot: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.xl,
  },
  dialogWrap: {
    maxWidth: 390,
    width: '100%',
  },
  dialog: {
    alignItems: 'center',
    borderRadius: Radius.xl,
    gap: Spacing.xl,
    padding: Spacing.xl,
    width: '100%',
  },
  iconBadge: {
    alignItems: 'center',
    borderRadius: Radius.lg,
    height: 56,
    justifyContent: 'center',
    width: 56,
  },
  copy: {
    alignItems: 'center',
    gap: Spacing.sm,
  },
  title: {
    fontFamily: Fonts.serif,
    fontSize: 23,
    fontWeight: '800',
    letterSpacing: -0.4,
    lineHeight: 28,
    textAlign: 'center',
  },
  description: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 21,
    maxWidth: 310,
    textAlign: 'center',
  },
  actions: {
    gap: Spacing.sm,
    width: '100%',
  },
  actionButton: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: Spacing.lg,
  },
  confirmLabel: {
    ...TextPresets.label,
    fontSize: 14,
    fontWeight: '800',
  },
  cancelLabel: {
    ...TextPresets.label,
    fontSize: 14,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.86,
    transform: [{ scale: 0.99 }],
  },
});
