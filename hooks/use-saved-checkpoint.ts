import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import type { Alarm } from '@/types/alarm';

// Consume the navigation receipt once the destination has the saved row.
export function useSavedCheckpoint(alarms: Alarm[]) {
  const { savedCheckpoint } = useLocalSearchParams<{ savedCheckpoint?: string }>();
  const router = useRouter();
  const focused = useIsFocused();
  const [receipt, setReceipt] = useState<Alarm | null>(null);
  const saved = alarms.find(alarm => alarm.id === savedCheckpoint);

  useEffect(() => {
    if (!focused || !saved) return;
    setReceipt(saved);
    router.setParams({ savedCheckpoint: undefined });
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(`Saved ${saved.label}`);
  }, [focused, router, saved]);

  useEffect(() => {
    if (!receipt) return;
    if (!focused) {
      setReceipt(null);
      return;
    }
    const timer = setTimeout(() => setReceipt(null), 4500);
    return () => clearTimeout(timer);
  }, [focused, receipt]);

  return focused ? receipt : null;
}
