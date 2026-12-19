import type { ViewInstance } from 'react-native';

// Both the Today button and the automatic due-time route can open the ringing screen.
// Keep a reference only while Today has focus. Never delay alarm delivery for layout.
let active: { alarmId: string; ref: React.RefObject<ViewInstance | null> } | undefined;

export function registerTodayDial(alarmId: string, ref: React.RefObject<ViewInstance | null>) {
  const entry = { alarmId, ref };
  active = entry;
  return () => {
    if (active === entry) active = undefined;
  };
}

/** Where Today's dial is on screen, as "centreX,centreY,width", so the next dial can start from it. */
export function todayDialFrame(alarmId: string) {
  if (active?.alarmId !== alarmId) return undefined;
  type Bounds = () => { x: number; y: number; width: number; height: number };
  const dial = active.ref.current as (ViewInstance & {
    getBoundingClientRect?: Bounds;
    unstable_getBoundingClientRect?: Bounds;
  }) | null;
  const rect = dial?.getBoundingClientRect?.() ?? dial?.unstable_getBoundingClientRect?.();
  // Scrolled mostly out of view: there is nothing to continue from.
  if (!rect?.width || !rect.height || rect.y + rect.height / 2 < 0) return undefined;
  return [rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width].join(',');
}
