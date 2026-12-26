import { GlassSurface } from '@/components/ui/glass-surface';
import { Ionicons } from '@expo/vector-icons';
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  Modal,
  Platform,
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
import { FullWindowOverlay } from 'react-native-screens';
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

// Native modals render outside the navigator. Hide its controls while a sheet
// is mounted, including during its closing animation.
// A native stack can present screens in a separate view hierarchy. Each
// presented screen must also hide its own root while another modal covers it.
const CoveredContext = createContext(false);

export function useScreenCovered() {
  return useContext(CoveredContext);
}

const SheetContext = createContext<(delta: number) => void>(() => {});

export function useModalAccessibility(mounted: boolean) {
  const changeCount = useContext(SheetContext);
  useLayoutEffect(() => {
    if (!mounted) return;
    changeCount(1);
    return () => changeCount(-1);
  }, [changeCount, mounted]);
}

/**
 * iOS refuses a `Modal` from here while a screen is presented as a sheet, such as the checkpoint
 * form. The dialog would never show, and whatever waits for its answer would wait forever.
 */
function DialogLayer({ children, isMounted, onRequestClose }: {
  children: ReactNode;
  isMounted: boolean;
  onRequestClose: () => void;
}) {
  if (Platform.OS === 'ios') {
    return isMounted ? <FullWindowOverlay>{children}</FullWindowOverlay> : null;
  }

  return (
    <Modal animationType="none" onRequestClose={onRequestClose} statusBarTranslucent transparent visible={isMounted}>
      {children}
    </Modal>
  );
}

export function AppDialogProvider({ children }: { children: ReactNode }) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();
  const [sheetCount, setSheetCount] = useState(0);
  const changeCount = useCallback((delta: number) => setSheetCount((count) => count + delta), []);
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
        { scale: reduceMotion ? 1 : interpolate(value, [0, 1], [0.975, 1]) },
      ],
    };
  });

  const tone = dialog?.tone ?? 'primary';
  const toneColor = tone === 'danger' ? colors.danger : tone === 'warning' ? colors.warning : colors.primary;
  const confirmFill = tone === 'danger' ? colors.danger : colors.primary;
  const confirmTextColor = tone === 'danger' ? colors.dangerText : colors.primaryText;

  return (
    <AppDialogContext.Provider value={{ alert, confirm }}>
      <SheetContext.Provider value={changeCount}>
        <View style={{ flex: 1 }} accessibilityElementsHidden={Boolean(dialog) || sheetCount > 0}
          importantForAccessibility={dialog || sheetCount > 0 ? 'no-hide-descendants' : 'auto'}>
          <CoveredContext.Provider value={Boolean(dialog) || sheetCount > 0}>
            {children}
          </CoveredContext.Provider>
        </View>
      </SheetContext.Provider>
      <DialogLayer isMounted={Boolean(dialog)} onRequestClose={() => dismiss(false)}>
        <View style={styles.modalRoot}>
          <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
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
            <Animated.View accessibilityViewIsModal onAccessibilityEscape={() => dismiss(false)} style={[styles.dialogWrap, cardStyle]}>
              <GlassSurface accessibilityViewIsModal material="sheet" style={styles.dialog}>
                {dialog.icon || tone !== 'primary' ? (
                  <Ionicons color={toneColor} name={dialog.icon ?? 'alert-circle-outline'} size={26} />
                ) : null}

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
                        backgroundColor: confirmFill,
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
                          // A wash of ink, so it still shows on the raised dark sheet.
                          backgroundColor: colors.ring,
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
      </DialogLayer>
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
    maxWidth: 380,
    width: '100%',
  },
  dialog: {
    borderRadius: Radius.xl,
    gap: Spacing.lg,
    padding: Spacing.xl,
    width: '100%',
  },
  copy: {
    gap: Spacing.sm,
  },
  title: {
    fontFamily: Fonts.sans,
    fontSize: 21,
    fontWeight: '600',
    letterSpacing: -0.4,
    lineHeight: 27,
  },
  description: {
    ...TextPresets.body,
    lineHeight: 23,
  },
  actions: {
    gap: Spacing.sm,
    paddingTop: Spacing.sm,
    width: '100%',
  },
  actionButton: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    justifyContent: 'center',
    minHeight: 52,
    paddingHorizontal: Spacing.lg,
  },
  confirmLabel: {
    ...TextPresets.label,
    fontSize: 17,
    lineHeight: 22,
  },
  cancelLabel: {
    ...TextPresets.label,
    fontSize: 17,
    lineHeight: 22,
  },
  pressed: {
    opacity: 0.8,
  },
});
