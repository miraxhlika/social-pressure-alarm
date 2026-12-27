import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Platform, TextInput, type ScrollViewInstance, type TextInputInstance } from 'react-native';
import { useAnimatedRef } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { MoreField } from '@/lib/create-more-plan';

export type CreateStep = 1 | 2;
export type ExpandedField =
  | 'name'
  | 'days'
  | 'completion'
  | 'sharing'
  | MoreField
  | null;

/** Which step and which row are open, and where the page is scrolled to. */
export function useCreateSteps() {
  const { top: safeTop } = useSafeAreaInsets();
  const [activeStep, setActiveStep] = useState<CreateStep>(1);
  const [expandedField, setExpandedField] = useState<ExpandedField>(null);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  // Counts up, so the same row can be asked for again.
  const [revealed, setRevealed] = useState<{ field: ExpandedField; request: number }>({ field: null, request: 0 });
  const [nameFocusRequest, setNameFocusRequest] = useState(0);
  const [topRequest, setTopRequest] = useState(0);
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

  /** The rows under More mount again each time it opens, and would scroll to an old request. */
  const forgetReveal = useCallback(() => {
    setRevealed((current) => ({ ...current, field: null }));
  }, []);

  /** Each step mounts its own scroll view. */
  const goToStep = useCallback(
    (step: CreateStep, field: ExpandedField = null) => {
      setActiveStep(step);
      setExpandedField(field);
      forgetReveal();
    },
    [forgetReveal]
  );

  return {
    activeStep,
    expandedField,
    isMoreOpen,
    nameInputRef,
    releaseScrollRef,
    scrollRef,
    dismissKeyboard,
    goToStep,
    setActiveStep,
    getRevealRequest: (field: MoreField) => (revealed.field === field ? revealed.request : 0),
    /** Opens a row under More and scrolls to it. */
    showMoreField: (field: MoreField) => {
      goToStep(1, field);
      setIsMoreOpen(true);
      setRevealed((current) => ({ field, request: current.request + 1 }));
    },
    /** Counts up each time the form should scroll to its start. */
    topRequest,
    showTop: () => {
      setActiveStep(1);
      setTopRequest((current) => current + 1);
    },
    /** The days of a one-time run are what is wrong when it is over. */
    showDays: () => {
      goToStep(1, 'days');
      setTopRequest((current) => current + 1);
    },
    startNaming: () => {
      setExpandedField(null);
      setIsMoreOpen(false);
      forgetReveal();
    },
    toggleMore: () => {
      dismissKeyboard();
      setIsMoreOpen((isOpen) => !isOpen);
      forgetReveal();
    },
    focusName: () => {
      goToStep(1, 'name');
      // Everything folds up in the scroll to the top. Later, on focus, it would stop that scroll halfway.
      setIsMoreOpen(false);
      setTopRequest((current) => current + 1);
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
