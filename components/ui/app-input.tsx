import { forwardRef, useState } from 'react';
import {
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
  type TextInputInstance,
} from 'react-native';

import { Fonts, getAppColors, Radius, Spacing, TextPresets } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

type AppInputProps = TextInputProps & {
  label?: string;
  helper?: string;
  error?: string;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  tone?: 'default' | 'danger';
  /** `title` is set in the size of a heading on the page itself, for the name of the thing being made. */
  variant?: 'field' | 'title';
};

/** It starts at heading size, so it needs less growth to stay readable and fit one line. */
const TITLE_MAX_SCALE = 1.4;

export const AppInput = forwardRef<TextInputInstance, AppInputProps>(function AppInput(
  {
    accessibilityHint,
    accessibilityLabel,
    label,
    helper,
    error,
    containerStyle,
    inputStyle,
    onBlur,
    onChangeText,
    onFocus,
    placeholder,
    style: textInputStyle,
    tone = 'default',
    variant = 'field',
    ...props
  },
  ref
) {
  const colors = getAppColors(useColorScheme());
  const [isFocused, setIsFocused] = useState(false);
  const hasError = tone === 'danger' || Boolean(error);
  const borderColor = hasError ? colors.danger : isFocused ? colors.accent : colors.borderStrong;
  const isTitle = variant === 'title';
  const [typedText, setTypedText] = useState<string>();
  const isEmpty = !(props.value ?? typedText ?? props.defaultValue);
  const backgroundColor = isTitle ? 'transparent' : hasError ? colors.dangerSurface : colors.elevated;
  const helperColor = hasError ? colors.danger : colors.muted;
  const supportingText = error ?? helper;

  return (
    <View style={[styles.container, containerStyle]}>
      {label ? <Text style={[styles.label, { color: colors.text }]}>{label}</Text> : null}
      <View>
        <TextInput
          accessibilityHint={accessibilityHint ?? supportingText}
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityState={{ disabled: props.editable === false }}
          onBlur={(event) => {
            setIsFocused(false);
            onBlur?.(event);
          }}
          onChangeText={(text) => {
            setTypedText(text);
            onChangeText?.(text);
          }}
          maxFontSizeMultiplier={isTitle ? TITLE_MAX_SCALE : undefined}
          onFocus={(event) => {
            setIsFocused(true);
            onFocus?.(event);
          }}
          selectionColor={colors.accent}
          placeholder={isTitle ? undefined : placeholder}
          placeholderTextColor={colors.muted}
          ref={ref}
          style={[
            styles.input,
            {
              backgroundColor,
              borderColor,
              color: colors.text,
            },
            isFocused && !isTitle ? styles.inputFocused : null,
            isTitle ? [styles.title, isFocused || hasError ? null : { borderColor: colors.border }] : null,
            props.multiline ? styles.multiline : null,
            textInputStyle,
            inputStyle,
          ]}
          {...props}
        />
        {isTitle && isEmpty && placeholder ? (
          // UIKit crops a placeholder set this large, so it is drawn here instead.
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            style={styles.titlePlaceholder}>
            <Text
              maxFontSizeMultiplier={TITLE_MAX_SCALE}
              numberOfLines={1}
              style={[styles.titleText, { color: colors.borderStrong }]}>
              {placeholder}
            </Text>
          </View>
        ) : null}
      </View>
      {supportingText ? <Text style={[styles.supporting, { color: helperColor }]}>{supportingText}</Text> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: Spacing.sm,
    minWidth: 0,
  },
  label: {
    ...TextPresets.label,
    flexShrink: 1,
  },
  input: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    borderWidth: 1,
    fontFamily: Fonts.sans,
    fontSize: 17,
    minHeight: 54,
    minWidth: 0,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 15,
  },
  title: {
    borderRadius: 0,
    borderWidth: 0,
    borderBottomWidth: 1.5,
    fontSize: 30,
    fontWeight: '600',
    letterSpacing: -0.8,
    minHeight: 64,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  titlePlaceholder: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
  },
  titleText: {
    fontFamily: Fonts.sans,
    fontSize: 30,
    // Lighter than typed text, so an empty field never reads as a filled one.
    fontWeight: '400',
    letterSpacing: -0.8,
  },
  inputFocused: {
    borderWidth: 2,
  },
  multiline: {
    minHeight: 112,
    textAlignVertical: 'top',
  },
  supporting: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 19,
  },
});
