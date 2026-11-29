import { createContext, PropsWithChildren, useContext, useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

const MaterialPreferences = createContext({ reduceMotion: true, reduceTransparency: true });
export const useMaterialPreferences = () => useContext(MaterialPreferences);

export function MaterialPreferencesProvider({ children }: PropsWithChildren) {
  const [reduceMotion, setMotion] = useState(true);
  const [reduceTransparency, setTransparency] = useState(true);

  useEffect(() => {
    if (Platform.OS === 'web') {
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      const transparency = window.matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)');
      const update = () => {
        setMotion(motion.matches);
        setTransparency(transparency.matches);
      };
      update();
      motion.addEventListener('change', update);
      transparency.addEventListener('change', update);
      return () => {
        motion.removeEventListener('change', update);
        transparency.removeEventListener('change', update);
      };
    }

    let mounted = true;
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', setMotion);
    void AccessibilityInfo.isReduceMotionEnabled().then(value => mounted && setMotion(value)).catch(() => {});
    const transparency = AccessibilityInfo.addEventListener(
      Platform.OS === 'ios' ? 'reduceTransparencyChanged' : 'highTextContrastChanged',
      setTransparency
    );
    const readTransparency = Platform.OS === 'ios'
      ? AccessibilityInfo.isReduceTransparencyEnabled()
      : AccessibilityInfo.isHighTextContrastEnabled();
    void readTransparency.then(value => mounted && setTransparency(value)).catch(() => {});
    return () => {
      mounted = false;
      motion.remove();
      transparency?.remove();
    };
  }, []);

  return <MaterialPreferences.Provider value={{ reduceMotion, reduceTransparency }}>{children}</MaterialPreferences.Provider>;
}
