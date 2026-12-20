/** On in development, and in builds made with EXPO_PUBLIC_RING_TEST=1. Store builds leave it out. */
export const isRingTestAvailable = __DEV__ || process.env.EXPO_PUBLIC_RING_TEST === '1';
