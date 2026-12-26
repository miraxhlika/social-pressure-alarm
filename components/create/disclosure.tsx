import { Ionicons } from '@expo/vector-icons';
import {
  type ReactNode,
  type RefObject,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { AccessibilityInfo, I18nManager, Keyboard, Platform, StyleSheet, type ScrollViewInstance, type ViewInstance } from 'react-native';
import Animated, {
  type AnimatedRef,
  type SharedValue,
  cancelAnimation,
  scrollTo,
  useAnimatedReaction,
  useAnimatedStyle,
  useScrollOffset,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { disclosureTiming } from '@/constants/motion';
import { Spacing } from '@/constants/theme';
import { useKeyboardVisible } from '@/hooks/use-keyboard-visible';
import { useMaterialPreferences } from '@/providers/material-preferences';

type DisclosureChange = {
  /** Scroll by the same amount, so everything below stays where it is. */
  compensate: boolean;
  /** How much taller the form ends up once this change has finished. */
  delta: number;
  /** Reported after the commit that opened it, so nothing else sets off the scroll. */
  isLate?: boolean;
  node: ViewInstance;
  /** Scroll this into view if it would otherwise open off screen. */
  reveal: boolean;
};

/**
 * Starts once the new content is on screen. Building it can hold up a frame or two, which the
 * motion would otherwise skip. Everything started by one tap begins on the same frame.
 */
function animateDisclosure(value: SharedValue<number>, target: number, onFinish?: (finished?: boolean) => void) {
  scheduleOnUI(() => {
    'worklet';
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        value.set(withTiming(target, disclosureTiming, onFinish));
      });
    });
  });
}

export const DisclosureReport = createContext<(change: DisclosureChange) => void>(() => {});
/** Scrolls a part of the form to the top of the page. */
export const DisclosureReveal = createContext<(node: ViewInstance) => void>(() => {});

/**
 * Moves the form in the same motion as the sections that open and close. The resting layout is
 * worked out up front, so there is one continuous scroll instead of a correction at the end.
 */
export function useDisclosureScroll(
  scrollRef: AnimatedRef<ScrollViewInstance>,
  releaseRef: RefObject<(() => void) | null>,
  /** A new number scrolls to the start of the form, together with what opens or closes. */
  topRequest: number
) {
  const { reduceMotion } = useMaterialPreferences();
  const offset = useScrollOffset(scrollRef);
  const position = useSharedValue(0);
  // Spare room under the form while it moves. A scroll view stops at the end of its content, so
  // without this the scroll trails one frame behind a section that is still growing.
  const headroom = useSharedValue(0);
  const headroomStyle = useAnimatedStyle(() => ({ paddingBottom: headroom.get() }));
  const changes = useRef<DisclosureChange[]>([]);
  const keyboardVisible = useKeyboardVisible();
  const restingViewport = useRef(0);
  const handledTopRequest = useRef(topRequest);
  const [, planAgain] = useReducer((count: number) => count + 1, 0);
  const report = useCallback((change: DisclosureChange) => {
    changes.current.push(change);
    if (change.isLate) planAgain();
  }, []);

  const reveal = useCallback(
    (node: ViewInstance) => {
      const scroll = scrollRef.current;
      const content = scroll?.getInnerViewRef();
      if (!scroll || !content) return;
      node.measureLayout(content, (_x, y) => {
        scroll.scrollTo({ y: Math.max(0, y - Spacing.md), animated: !reduceMotion });
      });
    },
    [reduceMotion, scrollRef]
  );

  // A drag takes over from the automatic scroll.
  useEffect(() => {
    releaseRef.current = () => {
      cancelAnimation(position);
      headroom.set(withTiming(0, disclosureTiming));
    };
    return () => { releaseRef.current = null; };
  }, [headroom, position, releaseRef]);

  useAnimatedReaction(
    () => position.get(),
    (y, previous) => {
      if (previous !== null && y !== previous) scrollTo(scrollRef, 0, y, false);
    }
  );

  // Runs after every section in the same commit has reported its change.
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    // A tap on a section also closes the keyboard, so plan for the room there is without it.
    if (!keyboardVisible && !Keyboard.isVisible()) {
      scroll?.measure((_x, _y, _width, height) => { restingViewport.current = height; });
    }
    const goesToTop = handledTopRequest.current !== topRequest;
    handledTopRequest.current = topRequest;
    if (changes.current.length === 0 && !goesToTop) return;
    const pending = changes.current;
    changes.current = [];
    const content = scroll?.getInnerViewRef();
    if (!scroll || !content) return;

    const viewport = restingViewport.current;
    let contentHeight = 0;
    content.measure((_x, _y, _width, height) => { contentHeight = height; });
    if (viewport === 0 || contentHeight === 0) return;
    contentHeight -= headroom.get();

    const measured = pending.map((change) => {
      let top = 0;
      let height = 0;
      change.node.measureLayout(content, (_x, y, _width, nodeHeight) => {
        top = y;
        height = nodeHeight;
      });
      return { ...change, height, top };
    });
    const from = offset.get();
    const opened = measured.find((change) => change.reveal);
    // With a section to reveal, everything above it is counted below.
    let to = opened ? from : measured.reduce((y, change) => (change.compensate ? y + change.delta : y), from);
    if (opened) {
      const top = measured.reduce((y, change) => (change.top < opened.top ? y + change.delta : y), opened.top);
      const bottom = top + opened.height + opened.delta;
      // The tapped row stays under the finger while a section above it closes, then the page moves
      // only as far as it takes to fit the section.
      to += top - opened.top;
      to = Math.min(Math.max(to, bottom + Spacing.md - viewport), top - Spacing.md);
    }
    const finalHeight = measured.reduce((height, change) => height + change.delta, contentHeight);
    to = goesToTop ? 0 : Math.max(0, Math.min(to, finalHeight - viewport));
    if (Math.abs(to - from) < 1) return;

    if (reduceMotion) {
      scroll.scrollTo({ y: to, animated: false });
      return;
    }
    headroom.set(Math.max(0, Math.max(from, to) - (contentHeight - viewport)));
    position.set(from);
    animateDisclosure(position, to, (finished) => {
      'worklet';
      if (finished) headroom.set(0);
    });
  });

  return { headroomStyle, report, reveal };
}

/** Brings a section into view for a tap elsewhere, once everything that opened on the way has settled. */
export function useRevealOnRequest(
  node: RefObject<ViewInstance | null>,
  /** What VoiceOver goes to. */
  header: RefObject<ViewInstance | null>,
  request: number
) {
  const { reduceMotion } = useMaterialPreferences();
  const reveal = useContext(DisclosureReveal);

  useEffect(() => {
    if (request === 0) return;
    const timer = setTimeout(
      () => {
        if (node.current) reveal(node.current);
        if (header.current) AccessibilityInfo.sendAccessibilityEvent(header.current, 'focus');
      },
      reduceMotion ? 50 : disclosureTiming.duration + 100
    );
    return () => clearTimeout(timer);
  }, [header, node, reduceMotion, request, reveal]);
}

/** 0 when closed, 1 when open. Everything in a section moves on this one curve. */
export function useDisclosureProgress(expanded: boolean) {
  const { reduceMotion } = useMaterialPreferences();
  const target = expanded ? 1 : 0;
  const progress = useSharedValue(target);

  useLayoutEffect(() => {
    if (reduceMotion) progress.set(target);
    else animateDisclosure(progress, target);
  }, [progress, reduceMotion, target]);

  return progress;
}

export function DisclosureContent({
  children,
  expanded,
  headerOverlap = 0,
  keepsPlaceBelow = false,
  revealRef,
}: {
  children: ReactNode;
  expanded: boolean;
  /** How far the open content tucks up under its header. */
  headerOverlap?: number;
  /** For content above what the user is touching: scroll along, so the rest does not move. */
  keepsPlaceBelow?: boolean;
  /** The section to keep in view when this opens. */
  revealRef?: RefObject<ViewInstance | null>;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const report = useContext(DisclosureReport);
  const [keepMounted, setKeepMounted] = useState(expanded);
  const expandedRef = useRef(expanded);
  // A native control, like the calendar, only knows its size a moment after it first appears.
  const awaitsHeight = useRef(false);
  const clip = useRef<ViewInstance>(null);
  const body = useRef<ViewInstance>(null);
  const progress = useSharedValue(expanded ? 1 : 0);
  const contentHeight = useSharedValue(0);
  const unmountIfClosed = useCallback(() => {
    if (!expandedRef.current) setKeepMounted(false);
  }, []);

  useLayoutEffect(() => {
    if (expandedRef.current === expanded) return;
    expandedRef.current = expanded;
    setKeepMounted(expanded || !reduceMotion);

    // The body always lays out at its full height inside the clip, so it can be measured here,
    // before anything is drawn, and the motion starts in the same frame as the tap.
    let height = 0;
    body.current?.measure((_x, _y, _width, bodyHeight) => { height = bodyHeight; });
    if (height > 0) contentHeight.set(height);
    const fullHeight = height || contentHeight.get();
    awaitsHeight.current = expanded && fullHeight === 0;
    const distance = fullHeight - headerOverlap;
    const fraction = progress.get();
    const node = revealRef?.current ?? clip.current;
    if (node && !awaitsHeight.current) {
      report({
        compensate: keepsPlaceBelow,
        // Without motion the new layout is already in place.
        delta: reduceMotion ? 0 : distance * ((expanded ? 1 : 0) - fraction),
        node,
        reveal: expanded && Boolean(revealRef),
      });
    }

    if (reduceMotion) {
      progress.set(expanded ? 1 : 0);
      return;
    }
    animateDisclosure(progress, expanded ? 1 : 0, (finished) => {
      'worklet';
      if (finished) scheduleOnRN(unmountIfClosed);
    });
  }, [contentHeight, expanded, headerOverlap, keepsPlaceBelow, progress, reduceMotion, report, revealRef, unmountIfClosed]);

  const handleBodyLayout = (height: number) => {
    contentHeight.set(height);
    if (!awaitsHeight.current || height === 0) return;
    awaitsHeight.current = false;
    const node = revealRef?.current ?? clip.current;
    if (!node) return;
    report({
      compensate: keepsPlaceBelow,
      delta: reduceMotion ? 0 : (height - headerOverlap) * (1 - progress.get()),
      isLate: true,
      node,
      reveal: Boolean(revealRef),
    });
  };

  const clipStyle = useAnimatedStyle(() => {
    const fraction = reduceMotion ? 1 : progress.get();
    return {
      // Once open, let the content reflow naturally, including nested disclosures.
      height: fraction === 1 ? 'auto' : contentHeight.get() * fraction,
      marginTop: -headerOverlap * fraction,
    };
  });
  const bodyStyle = useAnimatedStyle(() => ({ opacity: reduceMotion ? 1 : progress.get() }));

  if (!expanded && (reduceMotion || !keepMounted)) return null;

  return (
    <Animated.View
      accessibilityElementsHidden={!expanded}
      importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
      pointerEvents={expanded ? 'box-none' : 'none'}
      ref={clip}
      style={[styles.disclosureClip, clipStyle]}>
      <Animated.View
        onLayout={({ nativeEvent }) => handleBodyLayout(nativeEvent.layout.height)}
        pointerEvents="box-none"
        ref={body}
        style={[styles.disclosureBody, bodyStyle]}>
        {children}
      </Animated.View>
    </Animated.View>
  );
}

export function DisclosureChevron({
  color,
  expanded,
  pointsForwardWhenClosed = false,
  size,
}: {
  color: string;
  expanded: boolean;
  pointsForwardWhenClosed?: boolean;
  size: number;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const closedRotation = pointsForwardWhenClosed ? (I18nManager.isRTL ? 90 : -90) : 0;
  const openRotation = pointsForwardWhenClosed ? 0 : 180;
  const targetRotation = expanded ? openRotation : closedRotation;
  const rotation = useSharedValue(targetRotation);

  useLayoutEffect(() => {
    if (reduceMotion) rotation.set(targetRotation);
    else animateDisclosure(rotation, targetRotation);
  }, [reduceMotion, rotation, targetRotation]);

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.get()}deg` }],
  }));

  return (
    <Animated.View style={chevronStyle}>
      <Ionicons color={color} name="chevron-down" size={size} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  disclosureClip: {
    // Both values clip. Natively, only 'scroll' lets the body lay out taller than the clip, so its
    // full height is known while closed. On web that would add scroll bars.
    overflow: Platform.OS === 'web' ? 'hidden' : 'scroll',
  },
  disclosureBody: {
    flexShrink: 0,
  },
});
