import { Easing } from 'react-native-reanimated';

import { EMERGENCY_STOP_MS } from '@/lib/emergency-stop-plan';

export const pressInTiming = { duration: 75, easing: Easing.out(Easing.quad) };
/** A button's label giving way to its spinner, and coming back. */
export const labelSwapTiming = { duration: 180, easing: Easing.out(Easing.quad) };
export const settleTiming = { duration: 180, easing: Easing.out(Easing.cubic) };
/** Opening and closing share one curve, so a form swapping sections moves as one piece. */
export const disclosureTiming = { duration: 380, easing: Easing.bezier(0.4, 0, 0.2, 1) };
export const dockSpring = { overshootClamping: true, damping: 28, stiffness: 280, mass: 0.85 };
export const dialogSpring = { overshootClamping: true, damping: 28, stiffness: 300, mass: 0.8 };
export const dialogExitTiming = { duration: 150, easing: Easing.in(Easing.quad) };
export const checklistSpring = { overshootClamping: true, damping: 28, stiffness: 360, mass: 0.7 };
export const swipeSpring = { overshootClamping: true, damping: 28, stiffness: 320, mass: 0.8 };
export const revealTiming = { duration: 360, easing: Easing.out(Easing.cubic) };
export const homeRevealTiming = { duration: 260, easing: Easing.out(Easing.cubic) };
export const chartBarSpring = { overshootClamping: true, damping: 28, stiffness: 220, mass: 0.85 };
export const progressFillTiming = { duration: 420, easing: Easing.out(Easing.cubic) };
export const HOLD_TO_CONFIRM_DURATION_MS = 650;
/** Steady, so the bar says the same as the seconds next to it. */
export const emergencyStopTiming = { duration: EMERGENCY_STOP_MS, easing: Easing.linear };
/** The dial's hand: an unhurried sweep that stops without overshooting. */
export const handTiming = { duration: 700, easing: Easing.bezier(0.3, 0, 0.1, 1) };
/** Two turns of the spinner, at one steady pace. */
export const spinnerTurnTiming = { duration: 1800, easing: Easing.linear };
/** Stands in for the turn when Reduce Motion is on. */
export const spinnerFadeTiming = { duration: 900, easing: Easing.inOut(Easing.quad) };
/** An index filling with lume once its checkpoint is cleared. */
export const plotTiming = { duration: 900, easing: Easing.out(Easing.cubic) };
/**
 * The launch screen giving way to the app: its dial fades to the bare face, then the screen fades in, so two
 * dials never overlap. Short, because someone may be opening a checkpoint that is due.
 */
export const splashDialFadeDuration = 140;
export const splashRevealTiming = { duration: 200, easing: Easing.out(Easing.quad) };
