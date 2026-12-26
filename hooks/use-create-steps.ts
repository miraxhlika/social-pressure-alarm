import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Platform, TextInput, type ScrollViewInstance, type TextInputInstance } from 'react-native';
import { useAnimatedRef } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type CreateStep = 1 | 2;
export type ExpandedField =
  | 'name'
  | 'category'
  | 'schedule'
  | 'window'
  | 'completion'
  | 'checklist'
  | 'accountability'
  | 'place'
  | 'notes'
  | 'sound'
  | null;

/** Which step and which row are open, and where the page is scrolled to. */
export function useCreateSteps() {
  const { top: safeTop } = useSafeAreaInsets();
  const [activeStep, setActiveStep] = useState<CreateStep>(1);
  const [expandedField, setExpandedField] = useState<ExpandedField>(null);
  const [nameFocusRequest, setNameFocusRequest] = useState(0);
  const scrollRef = useAnimatedRef<ScrollViewInstance>();
  const releaseScrollRef = useRef<(() => void) | null>(null);
  const nameInputRef = useRef<TextInputInstance | null>(null);
  const laidOutStep = useRef<CreateStep | null>(null);

  useEffect(() => {
    if (nameFocusRequest === 0 || activeStep !== 1 || expandedField !== 'name') {
      return;
    }

    const frame = requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });

    return () => cancelAnimationFrame(frame);
  }, [activeStep, expandedField, nameFocusRequest]);

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const listener = Keyboard.addListener('keyboardDidShow', ({ endCoordinates }) => {
      const input = TextInput.State.currentlyFocusedInput();
      // The scroll responder uses screen coordinates. Leave room for Done and field help.
      const clearance = 116;
      input?.measureInWindow((_, y, __, height) => {
        if (y + height > endCoordinates.screenY - clearance) {
          scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(input, clearance + safeTop, true);
        }
      });
    });
    return () => listener.remove();
  }, [safeTop, scrollRef]);

  const dismissKeyboard = useCallback(() => {
    Keyboard.dismiss();
    nameInputRef.current?.blur();
  }, []);

  /** Each step mounts its own scroll view. */
  const goToStep = useCallback((step: CreateStep, field: ExpandedField = null) => {
    setActiveStep(step);
    setExpandedField(field);
  }, []);

  return {
    activeStep,
    expandedField,
    nameInputRef,
    releaseScrollRef,
    scrollRef,
    dismissKeyboard,
    goToStep,
    setActiveStep,
    setExpandedField,
    focusName: () => {
      goToStep(1, 'name');
      setNameFocusRequest((currentRequest) => currentRequest + 1);
    },
    // Each step mounts its own scroll view. Reset it after native layout, once
    // per phase, so later keyboard and disclosure layouts keep their position.
    handleStepLayout: (announcement: string) => {
      if (laidOutStep.current === activeStep) return;
      laidOutStep.current = activeStep;
      const scroll = scrollRef.current;
      requestAnimationFrame(() => {
        if (!scroll || scroll !== scrollRef.current) return;
        scroll.scrollTo({ y: 0, animated: false });
        AccessibilityInfo.announceForAccessibility(announcement);
      });
    },
    toggleField: (field: NonNullable<ExpandedField>) => {
      dismissKeyboard();
      setExpandedField((currentField) => (currentField === field ? null : field));
    },
  };
}

export type CreateSteps = ReturnType<typeof useCreateSteps>;
