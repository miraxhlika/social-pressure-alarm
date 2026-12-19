import { useScreenCovered } from '@/providers/app-dialog-provider';
import { useIsFocused } from 'expo-router';
import { useKeyboardVisible } from '@/hooks/use-keyboard-visible';
import { PropsWithChildren, ReactNode, RefObject } from 'react';
import {
  KeyboardAvoidingView,
  useWindowDimensions,
  Platform,
  ScrollView,
  ScrollViewProps,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Dock, Gutter, Spacing, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

type AppScreenProps = PropsWithChildren<{
  footer?: ReactNode;
  keyboardAware?: boolean;
  scroll?: boolean;
  scrollRef?: RefObject<ScrollViewInstance | null>;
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
  const focused = useIsFocused();
  const covered = useScreenCovered();
  const hidden = !focused || covered;
  const { fontScale } = useWindowDimensions();
  // Keep long instructions in document order when a fixed footer would obscure the form.
  const inlineFooter = scroll && fontScale >= 1.3;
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
      key={fontScale}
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
      {inlineFooter ? footer : null}
    </ScrollView>
  ) : (
    <View style={[styles.content, styles.staticContent, contentStyle]}>{children}</View>
  );

  return (
    <SafeAreaView
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      edges={extendsUnderBottomInset ? ['top', 'left', 'right'] : undefined}
      style={[styles.safeArea, { backgroundColor: colors.canvas }, style]}>
      <KeyboardAvoidingView keyboardVerticalOffset={keyboardAware ? insets.top : 0} behavior={Platform.OS === 'ios' && keyboardAware ? 'padding' : undefined}
        style={[styles.flex, { marginBottom: footer ? dockSpace : 0 }]}>
        {content}
        {footer && !inlineFooter ? (
          <View style={[styles.footer, { backgroundColor: colors.canvas, borderTopColor: colors.border }, keyboardAware && keyboardVisible && { paddingBottom: Spacing.sm }]}>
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
    flexGrow: 1,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    gap: Spacing.xl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xxxl,
  },
  staticContent: {
    flex: 1,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingTop: Spacing.md,
    paddingHorizontal: Gutter,
    paddingBottom: Spacing.lg,
  },
});
