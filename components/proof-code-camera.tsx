import { Ionicons } from '@expo/vector-icons';
import { BarcodeScanningResult, CameraView } from 'expo-camera';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect } from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { reticleLockSpring, sealSpring } from '@/constants/motion';
import { Radius, getAppColors, withAlpha } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  PROOF_CODE_BARCODE_TYPES,
  SCANNER_CAMERA_ZOOM,
  type ScannerBarcodeTypes,
} from '@/lib/scanner-camera';
import { useMaterialPreferences } from '@/providers/material-preferences';

export type ProofReticleState = 'searching' | 'locked' | 'rejected';

type ProofCodeCameraProps = {
  barcodeTypes?: ScannerBarcodeTypes;
  enableTorch?: boolean;
  onBarcodeScanned?: (result: BarcodeScanningResult) => void;
  style?: StyleProp<ViewStyle>;
};

export function ProofCodeCamera({
  barcodeTypes = PROOF_CODE_BARCODE_TYPES,
  enableTorch = false,
  onBarcodeScanned,
  style,
}: ProofCodeCameraProps) {
  return (
    <CameraView
      barcodeScannerSettings={{ barcodeTypes }}
      enableTorch={enableTorch}
      facing="back"
      onBarcodeScanned={onBarcodeScanned}
      style={style}
      zoom={SCANNER_CAMERA_ZOOM}
    />
  );
}

type ProofScannerReticleProps = {
  frameStyle?: StyleProp<ViewStyle>;
  rejectTrigger?: number;
  state: ProofReticleState;
};

const SEARCHING_BRACKET_COLOR = '#FAF2E6';
const LOCKED_BRACKET_COLOR = '#F6C299';
const LOCKED_FLASH_COLOR = '#FFE9D2';
const REJECTED_BRACKET_COLOR = '#FF6B6B';

export function ProofScannerReticle({
  frameStyle,
  rejectTrigger = 0,
  state,
}: ProofScannerReticleProps) {
  const colors = getAppColors(useColorScheme());
  const { reduceMotion } = useMaterialPreferences();

  const frameScale = useSharedValue(1);
  const frameOpacity = useSharedValue(0.92);
  const shakeX = useSharedValue(0);
  const scanBeamProgress = useSharedValue(0);
  const lockFlashOpacity = useSharedValue(0);
  const lockBadgeProgress = useSharedValue(0);
  const rejectFlashOpacity = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(frameScale);
    cancelAnimation(frameOpacity);
    cancelAnimation(shakeX);
    cancelAnimation(scanBeamProgress);
    cancelAnimation(lockFlashOpacity);
    cancelAnimation(lockBadgeProgress);
    cancelAnimation(rejectFlashOpacity);

    if (state === 'searching') {
      shakeX.set(0);
      lockFlashOpacity.set(0);
      lockBadgeProgress.set(0);
      rejectFlashOpacity.set(0);

      if (reduceMotion) {
        frameScale.set(1);
        frameOpacity.set(0.92);
        scanBeamProgress.set(0);
        return;
      }

      frameScale.set(
        withRepeat(
          withSequence(
            withTiming(1.028, { duration: 1550, easing: Easing.inOut(Easing.sin) }),
            withTiming(0.988, { duration: 1550, easing: Easing.inOut(Easing.sin) })
          ),
          -1,
          false
        )
      );
      frameOpacity.set(
        withRepeat(
          withSequence(
            withTiming(1, { duration: 1550, easing: Easing.inOut(Easing.sin) }),
            withTiming(0.74, { duration: 1550, easing: Easing.inOut(Easing.sin) })
          ),
          -1,
          false
        )
      );
      scanBeamProgress.set(0);
      scanBeamProgress.set(
        withRepeat(
          withSequence(
            withTiming(1, { duration: 2100, easing: Easing.inOut(Easing.sin) }),
            withTiming(0, { duration: 2100, easing: Easing.inOut(Easing.sin) })
          ),
          -1,
          false
        )
      );
      return;
    }

    if (state === 'locked') {
      shakeX.set(0);
      rejectFlashOpacity.set(0);
      scanBeamProgress.set(0);

      if (reduceMotion) {
        frameScale.set(0.94);
        frameOpacity.set(1);
        lockFlashOpacity.set(0.2);
        lockBadgeProgress.set(1);
        return;
      }

      frameOpacity.set(withTiming(1, { duration: 100 }));
      frameScale.set(
        withSequence(
          withTiming(1.035, { duration: 60, easing: Easing.out(Easing.quad) }),
          withSpring(0.91, reticleLockSpring)
        )
      );
      lockFlashOpacity.set(
        withSequence(
          withTiming(0.36, { duration: 95, easing: Easing.out(Easing.quad) }),
          withTiming(0.1, { duration: 240, easing: Easing.out(Easing.cubic) })
        )
      );
      lockBadgeProgress.set(0);
      lockBadgeProgress.set(withSpring(1, sealSpring));
      return;
    }

    // state === 'rejected'
    lockFlashOpacity.set(0);
    lockBadgeProgress.set(0);
    scanBeamProgress.set(0);

    if (reduceMotion) {
      frameScale.set(1);
      frameOpacity.set(1);
      shakeX.set(0);
      rejectFlashOpacity.set(0.16);
      return;
    }

    frameOpacity.set(withTiming(1, { duration: 80 }));
    frameScale.set(
      withSequence(
        withTiming(1.045, { duration: 90, easing: Easing.out(Easing.quad) }),
        withSpring(1, reticleLockSpring)
      )
    );
    shakeX.set(
      withSequence(
        withTiming(-12, { duration: 48, easing: Easing.out(Easing.quad) }),
        withTiming(11, { duration: 54, easing: Easing.inOut(Easing.quad) }),
        withTiming(-8, { duration: 52, easing: Easing.inOut(Easing.quad) }),
        withTiming(6, { duration: 48, easing: Easing.inOut(Easing.quad) }),
        withTiming(-3, { duration: 44, easing: Easing.inOut(Easing.quad) }),
        withTiming(0, { duration: 44, easing: Easing.out(Easing.quad) })
      )
    );
    rejectFlashOpacity.set(
      withSequence(
        withTiming(0.3, { duration: 80, easing: Easing.out(Easing.quad) }),
        withTiming(0.06, { duration: 280, easing: Easing.out(Easing.cubic) })
      )
    );
  }, [
    frameOpacity,
    frameScale,
    lockBadgeProgress,
    lockFlashOpacity,
    reduceMotion,
    rejectFlashOpacity,
    rejectTrigger,
    scanBeamProgress,
    shakeX,
    state,
  ]);

  useEffect(() => {
    return () => {
      cancelAnimation(frameScale);
      cancelAnimation(frameOpacity);
      cancelAnimation(shakeX);
      cancelAnimation(scanBeamProgress);
      cancelAnimation(lockFlashOpacity);
      cancelAnimation(lockBadgeProgress);
      cancelAnimation(rejectFlashOpacity);
    };
  }, [
    frameOpacity,
    frameScale,
    lockBadgeProgress,
    lockFlashOpacity,
    rejectFlashOpacity,
    scanBeamProgress,
    shakeX,
  ]);

  const frameAnimatedStyle = useAnimatedStyle(() => ({
    opacity: frameOpacity.get(),
    transform: [{ translateX: shakeX.get() }, { scale: frameScale.get() }],
  }));

  const scanBeamAnimatedStyle = useAnimatedStyle(() => {
    const progress = scanBeamProgress.get();
    const edgeFade = Math.sin(progress * Math.PI);
    return {
      opacity: state === 'searching' && !reduceMotion ? edgeFade * 0.65 : 0,
      transform: [{ translateY: interpolate(progress, [0, 1], [-88, 88]) }],
    };
  });

  const lockFlashStyle = useAnimatedStyle(() => ({
    opacity: lockFlashOpacity.get(),
  }));

  const rejectFlashStyle = useAnimatedStyle(() => ({
    opacity: rejectFlashOpacity.get(),
  }));

  const lockBadgeStyle = useAnimatedStyle(() => {
    const progress = lockBadgeProgress.get();
    return {
      opacity: interpolate(progress, [0, 0.35, 1], [0, 1, 1]),
      transform: [{ scale: interpolate(progress, [0, 1], [0.62, 1]) }],
    };
  });

  const bracketColor =
    state === 'locked'
      ? LOCKED_BRACKET_COLOR
      : state === 'rejected'
        ? REJECTED_BRACKET_COLOR
        : SEARCHING_BRACKET_COLOR;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: LOCKED_FLASH_COLOR },
          lockFlashStyle,
        ]}
      />
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: colors.danger },
          rejectFlashStyle,
        ]}
      />

      <Animated.View style={[styles.reticleFrame, frameStyle, frameAnimatedStyle]}>
        <View
          style={[
            styles.corner,
            styles.cornerTopLeft,
            { borderColor: bracketColor },
          ]}
        />
        <View
          style={[
            styles.corner,
            styles.cornerTopRight,
            { borderColor: bracketColor },
          ]}
        />
        <View
          style={[
            styles.corner,
            styles.cornerBottomLeft,
            { borderColor: bracketColor },
          ]}
        />
        <View
          style={[
            styles.corner,
            styles.cornerBottomRight,
            { borderColor: bracketColor },
          ]}
        />

        {state === 'searching' && !reduceMotion ? (
          <Animated.View style={[styles.scanBeamWrap, scanBeamAnimatedStyle]}>
            <LinearGradient
              colors={[
                'rgba(237, 171, 130, 0)',
                withAlpha('#F6C299', 'D9'),
                'rgba(237, 171, 130, 0)',
              ]}
              end={{ x: 1, y: 0.5 }}
              start={{ x: 0, y: 0.5 }}
              style={styles.scanBeam}
            />
          </Animated.View>
        ) : null}

        {state === 'locked' ? (
          <Animated.View style={[styles.lockSeal, lockBadgeStyle]}>
            <LinearGradient
              colors={[colors.primary, colors.primaryStrong]}
              end={{ x: 1, y: 1 }}
              start={{ x: 0, y: 0 }}
              style={styles.lockSealGradient}>
              <Ionicons color={colors.primaryText} name="checkmark" size={34} />
            </LinearGradient>
          </Animated.View>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  reticleFrame: {
    alignItems: 'center',
    bottom: 228,
    justifyContent: 'center',
    left: 40,
    position: 'absolute',
    right: 40,
    top: 150,
  },
  corner: {
    borderRadius: Radius.sm,
    borderWidth: 4,
    height: 48,
    position: 'absolute',
    width: 48,
  },
  cornerTopLeft: {
    borderBottomWidth: 0,
    borderRightWidth: 0,
    left: 0,
    top: 0,
  },
  cornerTopRight: {
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    right: 0,
    top: 0,
  },
  cornerBottomLeft: {
    borderRightWidth: 0,
    borderTopWidth: 0,
    bottom: 0,
    left: 0,
  },
  cornerBottomRight: {
    borderLeftWidth: 0,
    borderTopWidth: 0,
    bottom: 0,
    right: 0,
  },
  scanBeamWrap: {
    left: 16,
    position: 'absolute',
    right: 16,
  },
  scanBeam: {
    borderRadius: Radius.pill,
    height: 2,
    width: '100%',
  },
  lockSeal: {
    borderColor: withAlpha('#FFF8F3', '66'),
    borderRadius: Radius.pill,
    borderWidth: 3,
    height: 74,
    overflow: 'hidden',
    width: 74,
  },
  lockSealGradient: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
});
