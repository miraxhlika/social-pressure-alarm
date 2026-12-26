import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';

import { useStepAccess } from '@/hooks/use-step-access';
import { countStepsSince, watchSteps } from '@/lib/checkpoint-steps';
import {
  addStepReading,
  getStepAnnouncement,
  getStepDelayMs,
  getStepsStart,
  getWalkMode,
  hasWalkedEnough,
  shouldTapForSteps,
  startStepCount,
  STEP_ANSWER_WAIT_MS,
  STEPS_TO_WALK,
  type StepCount,
  type StepReading,
} from '@/lib/checkpoint-steps-plan';
import { haptics } from '@/lib/haptics';

type Walk = {
  /** The run this belongs to, so nothing of the last one counts for the next. */
  runKey: string;
  count: StepCount;
  /** The first total the phone gave. Null until it has answered. */
  firstTotal: number | null;
  hasFailed: boolean;
  waitedMs: number;
};

/**
 * The steps that count for the run on screen. The phone keeps counting while it is locked, so the
 * total is read again each time the app comes back.
 */
export function useWalkedSteps({
  isOn,
  runKey,
  scheduledFor,
}: {
  isOn: boolean;
  runKey: string;
  scheduledFor?: string;
}) {
  const { access, request } = useStepAccess();
  const [walk, setWalk] = useState<Walk | null>(null);
  const startRef = useRef<{ runKey: string; sinceMs: number } | null>(null);
  const isCounting = isOn && access === 'granted';

  useEffect(() => {
    if (!isCounting) {
      return;
    }

    // Kept for as long as the run is on screen, so an early start doesn't lose its steps at the start time.
    if (startRef.current?.runKey !== runKey) {
      startRef.current = { runKey, sinceMs: getStepsStart(scheduledFor, Date.now()) };
    }

    const { sinceMs } = startRef.current;
    const start: Walk = { runKey, count: startStepCount(sinceMs), firstTotal: null, hasFailed: false, waitedMs: 0 };
    let isCurrent = true;
    const change = (update: (walk: Walk) => Partial<Walk>) => {
      if (!isCurrent) return;
      setWalk((saved) => {
        const current = saved?.runKey === runKey ? saved : start;
        return { ...current, ...update(current) };
      });
    };
    const handleSteps = (reading: StepReading) =>
      change(({ count, firstTotal }) => ({
        count: addStepReading(count, reading),
        firstTotal: firstTotal ?? reading.steps,
      }));
    const handleFailure = () => change(() => ({ hasFailed: true }));
    const readTotal = () =>
      void countStepsSince(sinceMs).then((steps) => handleSteps({ sinceMs, steps }), handleFailure);

    const stopWatching = watchSteps(sinceMs, { onFail: handleFailure, onSteps: handleSteps });
    readTotal();
    const timer = setTimeout(() => change(() => ({ waitedMs: STEP_ANSWER_WAIT_MS })), STEP_ANSWER_WAIT_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') readTotal();
    });

    return () => {
      isCurrent = false;
      clearTimeout(timer);
      stopWatching();
      subscription.remove();
    };
  }, [isCounting, runKey, scheduledFor]);

  const current = isCounting && walk?.runKey === runKey ? walk : null;
  const firstTotal = current?.firstTotal ?? null;

  return {
    access,
    /** Opened before the run, with the steps already walked. */
    hadWalkedEarly:
      current !== null &&
      hasWalkedEnough(firstTotal ?? 0) &&
      current.count.sinceMs < new Date(scheduledFor ?? '').getTime(),
    mode: getWalkMode({
      access,
      hasAnswered: firstTotal !== null,
      hasFailed: current?.hasFailed ?? false,
      waitedMs: current?.waitedMs ?? 0,
    }),
    request,
    steps: current?.count.steps ?? 0,
  };
}

/** The figure on screen, which catches up with the total one step at a time, with a tap now and then. */
export function useShownSteps(steps: number, { reduceMotion }: { reduceMotion: boolean }) {
  const goal = Math.min(steps, STEPS_TO_WALK);
  const [shown, setShown] = useState(goal);
  const lastRef = useRef(shown);

  // Without motion it goes straight there, and a new run starts over.
  if (goal !== shown && (reduceMotion || goal < shown)) {
    setShown(goal);
  }

  useEffect(() => {
    const delay = getStepDelayMs(shown, goal);

    if (delay === null) {
      return;
    }

    const timer = setTimeout(() => setShown(shown + 1), delay);
    return () => clearTimeout(timer);
  }, [goal, shown]);

  useEffect(() => {
    const previous = lastRef.current;
    lastRef.current = shown;

    if (shouldTapForSteps(previous, shown)) {
      haptics.selection();
    }

    const announcement = getStepAnnouncement(previous, shown);

    if (announcement) {
      AccessibilityInfo.announceForAccessibility(announcement);
    }
  }, [shown]);

  return shown;
}
