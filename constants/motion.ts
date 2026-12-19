import { Easing } from 'react-native-reanimated';

const easeInOutSine = Easing.inOut(Easing.sin);

export const pressInTiming = { duration: 75, easing: Easing.out(Easing.quad) };
export const settleTiming = { duration: 180, easing: Easing.out(Easing.cubic) };
export const disclosureOpenTiming = { duration: 220, easing: easeInOutSine };
export const disclosureCloseTiming = { duration: 170, easing: easeInOutSine };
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
/** The dial's hand: an unhurried sweep that stops without overshooting. */
export const handTiming = { duration: 700, easing: Easing.bezier(0.3, 0, 0.1, 1) };
/** An index filling with lume once its checkpoint is cleared. */
export const plotTiming = { duration: 900, easing: Easing.out(Easing.cubic) };
