import { useKeyboardVisible } from '@/hooks/use-keyboard-visible';
import { GlassBackdrop } from '@/components/ui/glass-surface';
import { LinearGradient } from 'expo-linear-gradient';
import { PropsWithChildren, ReactNode, RefObject } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, ScrollViewProps, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Dock, Spacing, getAppColors, withAlpha } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

type AppScreenProps = PropsWithChildren<{
  footer?: ReactNode;
  keyboardAware?: boolean;
  scroll?: boolean;
  scrollRef?: RefObject<ScrollView | null>;
  scrollProps?: Omit<ScrollViewProps, 'contentContainerStyle'>;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  hasDock?: boolean;
}>;

export function AppScreen({
  children,
  footer,
  keyboardAware = false,
  scroll = true,
  scrollRef,
  scrollProps,
  style,
  contentStyle,
  hasDock = false,
}: AppScreenProps) {
  const colors = getAppColors(useColorScheme());
  const insets = useSafeAreaInsets();
  // Scrolling screens without a footer let content run under the home indicator, so the list
  // never ends at a hard edge. iOS insets the scroll content automatically; Android needs padding.
  const extendsUnderBottomInset = scroll && !footer;
  const bottomInsetPadding = extendsUnderBottomInset && Platform.OS !== 'ios' ? insets.bottom : 0;
  // Either SafeAreaView or the scroll view's automatic inset accounts for the bottom inset.
  const keyboardVisible = useKeyboardVisible();
  const dockSpace = hasDock && !keyboardVisible ? Dock.height + Dock.bottom(insets.bottom) - insets.bottom + Spacing.sm : 0;
  const { style: scrollStyle, ...restScrollProps } = scrollProps ?? {};

  const content = scroll ? (
    <ScrollView
      contentContainerStyle={[
        styles.content,
        contentStyle,
        !footer && hasDock && { paddingBottom: dockSpace + Spacing.xl },
        bottomInsetPadding > 0 && { marginBottom: bottomInsetPadding },
      ]}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      ref={scrollRef}
      showsVerticalScrollIndicator={false}
      style={[styles.flex, scrollStyle]}
      {...restScrollProps}>
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.content, styles.staticContent, contentStyle]}>{children}</View>
  );

  return (
    <SafeAreaView
      edges={extendsUnderBottomInset ? ['top', 'left', 'right'] : undefined}
      style={[styles.safeArea, { backgroundColor: colors.canvas }, style]}>
      <GlassBackdrop />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' && keyboardAware ? 'padding' : undefined}
        style={[styles.flex, { marginBottom: footer ? dockSpace : 0 }]}>
        {content}
        {footer ? (
          <View style={styles.footer}>
            {scroll ? (
              <LinearGradient
                colors={[withAlpha(colors.canvas, '00'), colors.canvas]}
                pointerEvents="none"
                style={styles.footerFade}
              />
            ) : null}
            {footer}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  content: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    gap: Spacing.xl,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xxxl,
  },
  staticContent: {
    flex: 1,
  },
  footerFade: {
    height: Spacing.xl,
    left: 0,
    position: 'absolute',
    right: 0,
    top: -Spacing.xl,
  },
  footer: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingTop: Spacing.sm,
    paddingHorizontal: Spacing.xl,
    paddingBottom: Spacing.lg,
  },
});
