import { dockSpring } from '@/constants/motion';
import { useKeyboardVisible } from '@/hooks/use-keyboard-visible';
import { GlassSurface } from '@/components/ui/glass-surface';
import { Ionicons } from '@expo/vector-icons';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Tabs } from 'expo-router';
import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { I18nManager, useWindowDimensions, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Dock, Fonts, Radius, getAppColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { haptics } from '@/lib/haptics';
import { ALARM_RUNTIME_CACHE_MAX_AGE_MS, hydrateAlarmRuntimeForCurrentUser } from '@/lib/alarms';
import { SOCIAL_CIRCLES_CACHE_MAX_AGE_MS, listMySocialCircles } from '@/lib/social/circles';
import { listVisibleSocialFeed } from '@/lib/social/feed';
import { getSocialQueueSummary } from '@/lib/social/queue';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { useSocialSession } from '@/providers/social-session-provider';

export default function TabLayout() {
  const colors = getAppColors(useColorScheme());
  const { configured, isLoading, isProfileComplete, user } = useSocialSession();
  const prefetchedAlarmKeyRef = useRef<string | null>(null);
  const prefetchedCircleKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const userKey = user?.id ?? 'guest';
    const shouldPrefetchAlarms = !isLoading && prefetchedAlarmKeyRef.current !== userKey;
    const shouldPrefetchCircles =
      configured && !isLoading && Boolean(user?.id) && isProfileComplete && prefetchedCircleKeyRef.current !== userKey;

    if (!shouldPrefetchAlarms && !shouldPrefetchCircles) {
      return;
    }

    const prefetchTimeout = setTimeout(() => {
      if (shouldPrefetchAlarms) {
        prefetchedAlarmKeyRef.current = userKey;
        void hydrateAlarmRuntimeForCurrentUser({ maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS }).catch(() => null);
      }

      if (shouldPrefetchCircles) {
        prefetchedCircleKeyRef.current = userKey;
        void Promise.all([
          listMySocialCircles({ maxAgeMs: SOCIAL_CIRCLES_CACHE_MAX_AGE_MS }).catch(() => []),
          listVisibleSocialFeed({ limitCount: 12 }).catch(() => []),
          getSocialQueueSummary().catch(() => ({ queuedEvents: [] })),
        ]);
      }
    }, 350);

    return () => {
      clearTimeout(prefetchTimeout);
    };
  }, [configured, isLoading, isProfileComplete, user?.id]);

  return (
    <Tabs
      tabBar={(props) => <DockTabBar {...props} />}
      screenOptions={{
        animation: 'none',
        headerShown: false,
        sceneStyle: {
          backgroundColor: colors.canvas,
        },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarHideOnKeyboard: true,
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Today',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons color={color as string} name={focused ? 'time' : 'time-outline'} size={22} />
          ),
        }}
      />
      <Tabs.Screen
        name="alarms"
        options={{
          title: 'Checkpoints',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons color={color as string} name={focused ? 'list' : 'list-outline'} size={22} />
          ),
        }}
      />
      <Tabs.Screen
        name="circles"
        options={{
          title: 'Circles',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons color={color as string} name={focused ? 'people' : 'people-outline'} size={22} />
          ),
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons color={color as string} name={focused ? 'options' : 'options-outline'} size={22} />
          ),
        }}
      />
    </Tabs>
  );
}

function DockTabBar({ state, descriptors, emitter, navigateToTab }: BottomTabBarProps) {
  const colors = getAppColors(useColorScheme());
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const keyboardVisible = useKeyboardVisible();
  const { reduceMotion } = useMaterialPreferences();
  const [trackWidth, setTrackWidth] = useState(0);
  const selection = useSharedValue(state.index);
  const tabWidth = trackWidth / state.routes.length;
  const direction = I18nManager.isRTL ? -1 : 1;
  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: selection.get() * tabWidth * direction }],
  }));

  useLayoutEffect(() => {
    selection.set(
      reduceMotion || keyboardVisible
        ? state.index
        : withSpring(state.index, dockSpring)
    );
  }, [keyboardVisible, reduceMotion, selection, state.index]);

  if (keyboardVisible) return null;

  return (
    <View key={fontScale} pointerEvents="box-none" style={[styles.dockPosition, { bottom: Dock.bottom(insets.bottom) }]}>
      <GlassSurface material="control" style={styles.dock}>
        <View
          style={styles.dockTrack}
          onLayout={({ nativeEvent }) => setTrackWidth(nativeEvent.layout.width)}>
          {tabWidth > 0 && !reduceMotion ? (
            <Animated.View pointerEvents="none" style={[styles.dockIndicator, { width: tabWidth }, indicatorStyle]}>
              <View style={[styles.dockIndex, { backgroundColor: colors.accent }]} />
            </Animated.View>
          ) : null}
          {state.routes.map((route, index) => {
            const descriptor = descriptors[route.key];
            const options = descriptor.options;
            const focused = state.index === index;
            const label = typeof options.title === 'string' ? options.title : route.name;
            const color = focused ? colors.text : colors.muted;

            const onPress = () => {
              const event = emitter.emit({
                canPreventDefault: true,
                target: route.key,
                type: 'tabPress',
              });

              if (!focused && !event.defaultPrevented) {
                navigateToTab(route.key);
              }
            };

            const onLongPress = () => {
              emitter.emit({
                target: route.key,
                type: 'tabLongPress',
              });
            };

            return (
              <DockTabItem
                accessibilityLabel={options.tabBarAccessibilityLabel}
                color={color}
                focused={focused}
                icon={options.tabBarIcon?.({ color, focused, size: 20 })}
                key={route.key}
                label={label}
                onLongPress={onLongPress}
                onPress={onPress}
                showIndex={focused && (reduceMotion || tabWidth === 0)}
                indexColor={colors.accent}
              />
            );
          })}
        </View>
      </GlassSurface>
    </View>
  );
}

function DockTabItem({
  accessibilityLabel,
  color,
  focused,
  icon,
  indexColor,
  label,
  onLongPress,
  onPress,
  showIndex,
}: {
  accessibilityLabel?: string;
  color: string;
  focused: boolean;
  icon: ReactNode;
  indexColor: string;
  label: string;
  onLongPress: () => void;
  onPress: () => void;
  /** A still mark for when the moving one is off. */
  showIndex: boolean;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const focusScale = useSharedValue(focused ? 1 : 0.94);

  useEffect(() => {
    focusScale.set(reduceMotion ? 1 : withSpring(focused ? 1 : 0.94, dockSpring));
  }, [focusScale, focused, reduceMotion]);

  const iconAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: focusScale.get() }],
  }));

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      onLongPress={onLongPress}
      onPress={onPress}
      onPressIn={() => {
        if (!focused) {
          haptics.selection();
        }
      }}
      style={({ pressed }) => [styles.dockButton, pressed && styles.dockButtonPressed]}>
      <View style={styles.dockItemContent}>
        {showIndex ? <View style={[styles.dockIndex, styles.dockIndexStill, { backgroundColor: indexColor }]} /> : null}
        <Animated.View style={iconAnimatedStyle}>{icon}</Animated.View>
        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          maxFontSizeMultiplier={1.15}
          numberOfLines={1}
          style={[styles.dockLabel, styles[focused ? 'dockLabelActive' : 'dockLabelInactive'], { color }]}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  dockPosition: { alignItems: 'center', position: 'absolute', left: 16, right: 16 },
  dock: {
    width: '100%',
    maxWidth: 560,
    borderCurve: 'continuous',
    borderRadius: Radius.xl,
    padding: 5,
    height: Dock.height,
  },
  dockTrack: {
    flex: 1,
    flexDirection: 'row',
  },
  dockIndicator: {
    alignItems: 'center',
    position: 'absolute',
    start: 0,
    top: -5,
  },
  // The index the dock's hand points at, cut into its top edge like a mark on a bezel.
  dockIndex: {
    borderBottomLeftRadius: 1.5,
    borderBottomRightRadius: 1.5,
    height: 7,
    width: 3,
  },
  dockIndexStill: {
    position: 'absolute',
    top: -5,
  },
  dockButton: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    zIndex: 1,
  },
  dockButtonPressed: {
    opacity: 0.6,
  },
  dockItemContent: {
    alignItems: 'center',
    gap: 3,
    alignSelf: 'stretch',
    borderRadius: Radius.lg,
    flex: 1,
    justifyContent: 'center',
  },
  dockLabel: {
    fontFamily: Fonts.sans,
    fontSize: 11,
    lineHeight: 13,
  },
  dockLabelActive: {
    fontWeight: '600',
  },
  dockLabelInactive: {
    fontWeight: '400',
  },
});
