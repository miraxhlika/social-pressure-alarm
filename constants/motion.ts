import { Easing } from 'react-native-reanimated';

const easeInOutSine = Easing.inOut(Easing.sin);

export const pressInTiming = { duration: 75, easing: Easing.out(Easing.quad) };
export const settleTiming = { duration: 180, easing: Easing.out(Easing.cubic) };
export const disclosureOpenTiming = { duration: 420, easing: easeInOutSine };
export const disclosureCloseTiming = { duration: 380, easing: easeInOutSine };
export const dockSpring = { damping: 22, stiffness: 280, mass: 0.85 };
export const dialogSpring = { damping: 20, stiffness: 300, mass: 0.8 };
export const dialogExitTiming = { duration: 150, easing: Easing.in(Easing.quad) };
export const sealSpring = { damping: 14, stiffness: 240, mass: 0.9 };
export const checklistSpring = { damping: 15, stiffness: 360, mass: 0.7 };
export const reticleLockSpring = { damping: 18, stiffness: 320, mass: 0.8 };
export const swipeSpring = { damping: 24, stiffness: 320, mass: 0.8 };
export const revealTiming = { duration: 360, easing: Easing.out(Easing.cubic) };
export const homeRevealTiming = { duration: 260, easing: Easing.out(Easing.cubic) };
export const chartBarSpring = { damping: 20, stiffness: 220, mass: 0.85 };
export const progressFillTiming = { duration: 420, easing: Easing.out(Easing.cubic) };
export const HOLD_TO_CONFIRM_DURATION_MS = 650;
