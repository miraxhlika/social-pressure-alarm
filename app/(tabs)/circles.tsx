import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  I18nManager,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { AppButton } from '@/components/ui/app-button';
import { AppIconButton } from '@/components/ui/app-icon-button';
import { AppInput } from '@/components/ui/app-input';
import { AppScreen } from '@/components/ui/app-screen';
import { EmptyState } from '@/components/ui/empty-state';
import { FlowIconBadge, FlowPanel, FlowTopBar } from '@/components/ui/flow-primitives';
import { GlassMaterial, GlassSurface } from '@/components/ui/glass-surface';
import { LoadingBlock } from '@/components/ui/loading-block';
import { SkeletonRefreshPill } from '@/components/ui/skeleton';
import { StateCard } from '@/components/ui/state-card';
import { StatusPill } from '@/components/ui/status-pill';
import {
  checklistSpring,
  dialogExitTiming,
  dialogSpring,
  dockSpring,
  homeRevealTiming,
  pressInTiming,
  settleTiming,
} from '@/constants/motion';
import {
  AppColors,
  ClockType,
  Fonts,
  Radius,
  Spacing,
  TextPresets,
  getAppColors,
  withAlpha,
} from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { ALARM_RUNTIME_CACHE_MAX_AGE_MS, hydrateAlarmRuntimeForCurrentUser } from '@/lib/alarms';
import { haptics } from '@/lib/haptics';
import {
  SOCIAL_CIRCLES_CACHE_MAX_AGE_MS,
  createSocialCircle,
  getCircleInvitePreview,
  getMySocialCirclesVersion,
  joinSocialCircleWithInviteCode,
  listMySocialCircles,
} from '@/lib/social/circles';
import {
  CIRCLE_REACTION_TYPES,
  CircleReactionType,
  EventReactionState,
  applyCheerToggle,
  computeCircleStreak,
  createEmptyReactionSummary,
} from '@/lib/social/circle-engagement';
import { listVisibleSocialFeed, toggleEventCheer } from '@/lib/social/feed';
import { CircleInvite, buildCircleInviteUrl, extractCircleInviteCode } from '@/lib/social/invite-link';
import {
  EventNudgeState,
  NUDGE_MESSAGES,
  NUDGE_REPLY,
  NudgeMessageKey,
  createEmptyNudgeState,
} from '@/lib/social/nudge-messages';
import {
  clearPendingCircleInvite,
  readPendingCircleInvite,
  savePendingCircleInvite,
} from '@/lib/social/pending-invite';
import { sendCircleNudge, sendCircleNudgeReply } from '@/lib/social/push';
import { getSocialQueueSummary } from '@/lib/social/queue';
import { CircleInvitePreview, SocialCircleSummary, SocialFeedItem } from '@/lib/social/types';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { useSocialSession } from '@/providers/social-session-provider';
import { CompletionMethod, QueuedAlarmEvent } from '@/types/alarm';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function formatMemberCount(count: number) {
  return `${count} member${count === 1 ? '' : 's'}`;
}

function isSameLocalDay(timestamp: string, day = new Date()) {
  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime())) {
    return false;
  }

  return (
    date.getFullYear() === day.getFullYear() &&
    date.getMonth() === day.getMonth() &&
    date.getDate() === day.getDate()
  );
}

function getInitials(label: string) {
  const cleaned = label.trim().replace(/^@+/, '');

  if (!cleaned) {
    return '•';
  }

  const parts = cleaned.split(/\s+/).filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }

  return cleaned.slice(0, 2).toUpperCase();
}

function getShortFirstName(label: string) {
  const trimmed = label.trim();
  if (!trimmed || trimmed === 'You') {
    return trimmed || 'Member';
  }
  return trimmed.split(/\s+/)[0] ?? trimmed;
}

type CircleActivityItem = EventReactionState & {
  id: string;
  actorId: string;
  isOwnEvent: boolean;
  circleId: string;
  circleName: string;
  isPending: boolean;
  outcome: 'confirmed' | 'missed';
  completionMethod?: CompletionMethod;
  checklistItemCount?: number;
  person: string;
  checkpointLabel: string;
  resolvedAt: string;
  canSendNudge: boolean;
  canCheer: boolean;
  nudges: EventNudgeState;
};

type PresenceStatus = 'cleared' | 'nudgeable' | 'nudged' | 'missed' | 'quiet';

type CircleParticipant = {
  key: string;
  displayName: string;
  initials: string;
  shortName: string;
  status: PresenceStatus;
  clearedTodayCount: number;
  missedTodayCount: number;
  isOwn: boolean;
};

function getActivityActionCopy(item: CircleActivityItem) {
  if (item.outcome === 'missed') {
    return ' missed ';
  }

  if (item.completionMethod === 'confirm') {
    return item.checklistItemCount ? ' completed ' : ' checked in for ';
  }

  return ' scanned ';
}

function getClearMethodBadge(item: CircleActivityItem): {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
} {
  if (item.completionMethod === 'confirm') {
    if (item.checklistItemCount && item.checklistItemCount > 0) {
      return {
        icon: 'checkbox-outline',
        label: `Checklist · ${item.checklistItemCount}`,
      };
    }
    return {
      icon: 'checkmark-done-outline',
      label: 'Checked in',
    };
  }

  return {
    icon: 'scan-outline',
    label: 'Scanned',
  };
}

function formatActivityTime(timestamp: string) {
  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime())) {
    return 'Just now';
  }

  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));

  if (elapsedSeconds < 60) {
    return 'Just now';
  }

  const elapsedMinutes = Math.floor(elapsedSeconds / 60);

  if (elapsedMinutes < 60) {
    return `${elapsedMinutes}m ago`;
  }

  const elapsedHours = Math.floor(elapsedMinutes / 60);

  if (elapsedHours < 24) {
    return `${elapsedHours}h ago`;
  }

  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function shouldShowQueuedEvent(event: QueuedAlarmEvent) {
  return Boolean(
    event.socialSettings?.circleId &&
      ((event.outcome === 'confirmed' && event.socialSettings.shareSuccesses) ||
        (event.outcome === 'missed' && event.socialSettings.shareMisses))
  );
}

function buildCircleActivityFeed(
  remoteItems: SocialFeedItem[],
  queuedEvents: QueuedAlarmEvent[],
  circles: SocialCircleSummary[],
  ownUserId?: string
) {
  const circleNameById = new Map(circles.map((circle) => [circle.id, circle.name]));
  const queuedItems: CircleActivityItem[] = queuedEvents
    .filter(shouldShowQueuedEvent)
    .map((event) => ({
      id: event.id,
      actorId: ownUserId ?? 'self',
      isOwnEvent: true,
      circleId: event.socialSettings?.circleId ?? '',
      circleName:
        circleNameById.get(event.socialSettings?.circleId ?? '') ?? 'Accountability circle',
      isPending: true,
      outcome: event.outcome,
      completionMethod: event.sharePayload.completionMethod,
      checklistItemCount: event.sharePayload.checklistItemCount,
      person: 'You',
      checkpointLabel: event.alarmLabel,
      resolvedAt: event.resolvedAt,
      canSendNudge: false,
      canCheer: false,
      nudges: createEmptyNudgeState(),
      reactions: createEmptyReactionSummary(),
      viewerHasCheered: false,
    }));
  const queuedIds = new Set(queuedItems.map((item) => item.id));
  const deliveredItems: CircleActivityItem[] = remoteItems
    .filter((item) => !queuedIds.has(item.id))
    .map((item) => ({
      id: item.id,
      actorId: item.isOwnEvent ? (ownUserId ?? item.actorId) : item.actorId,
      isOwnEvent: item.isOwnEvent,
      circleId: item.circleId,
      circleName: item.circleName,
      isPending: false,
      outcome: item.outcome,
      completionMethod: item.sharePayload.completionMethod,
      checklistItemCount: item.sharePayload.checklistItemCount,
      person: item.isOwnEvent ? 'You' : item.actorDisplayName,
      checkpointLabel: item.alarmLabel,
      resolvedAt: item.resolvedAt,
      canSendNudge: item.outcome === 'missed' && !item.isOwnEvent,
      canCheer: item.outcome === 'confirmed' && !item.isOwnEvent,
      nudges: item.nudges,
      reactions: item.reactions,
      viewerHasCheered: item.viewerHasCheered,
      viewerReactionType: item.viewerReactionType,
    }));

  return [...queuedItems, ...deliveredItems].sort(
    (left, right) => new Date(right.resolvedAt).getTime() - new Date(left.resolvedAt).getTime()
  );
}

function buildCirclePulseSummary(
  items: CircleActivityItem[],
  nudgedEventIds: Set<string>,
  ownDisplayName?: string | null
) {
  const now = new Date();
  let clearedToday = 0;
  let missedToday = 0;
  let nudgeableToday = 0;

  const participantMap = new Map<
    string,
    {
      key: string;
      displayName: string;
      initials: string;
      shortName: string;
      isOwn: boolean;
      clearedTodayCount: number;
      missedTodayCount: number;
      hasNudgeableToday: boolean;
      hasNudgedToday: boolean;
      latestTodayOutcome: 'confirmed' | 'missed' | null;
    }
  >();

  for (const item of items) {
    const isToday = isSameLocalDay(item.resolvedAt, now);
    const key = item.isOwnEvent ? 'self' : item.actorId || item.person;

    if (isToday) {
      if (item.outcome === 'confirmed') {
        clearedToday += 1;
      } else {
        missedToday += 1;
        if (item.canSendNudge && !nudgedEventIds.has(item.id)) {
          nudgeableToday += 1;
        }
      }
    }

    const existing = participantMap.get(key) ?? {
      key,
      displayName: item.person,
      initials: getInitials(item.isOwnEvent ? (ownDisplayName || 'You') : item.person),
      shortName: getShortFirstName(item.person),
      isOwn: item.isOwnEvent,
      clearedTodayCount: 0,
      missedTodayCount: 0,
      hasNudgeableToday: false,
      hasNudgedToday: false,
      latestTodayOutcome: null,
    };

    if (isToday) {
      if (existing.latestTodayOutcome === null) {
        existing.latestTodayOutcome = item.outcome;
      }
      if (item.outcome === 'confirmed') {
        existing.clearedTodayCount += 1;
      } else {
        existing.missedTodayCount += 1;
        if (item.canSendNudge) {
          if (nudgedEventIds.has(item.id)) {
            existing.hasNudgedToday = true;
          } else {
            existing.hasNudgeableToday = true;
          }
        }
      }
    }

    participantMap.set(key, existing);
  }

  const priorityByStatus: Record<PresenceStatus, number> = {
    nudgeable: 0,
    missed: 1,
    nudged: 2,
    cleared: 3,
    quiet: 4,
  };

  const participants: CircleParticipant[] = [...participantMap.values()]
    .map((entry) => {
      let status: PresenceStatus = 'quiet';
      if (entry.hasNudgeableToday) {
        status = 'nudgeable';
      } else if (entry.hasNudgedToday && entry.latestTodayOutcome === 'missed') {
        status = 'nudged';
      } else if (entry.missedTodayCount > 0 && entry.latestTodayOutcome === 'missed') {
        status = 'missed';
      } else if (entry.clearedTodayCount > 0) {
        status = 'cleared';
      } else if (entry.missedTodayCount > 0) {
        status = 'missed';
      }

      return {
        key: entry.key,
        displayName: entry.displayName,
        initials: entry.initials,
        shortName: entry.shortName,
        status,
        clearedTodayCount: entry.clearedTodayCount,
        missedTodayCount: entry.missedTodayCount,
        isOwn: entry.isOwn,
      };
    })
    .sort((left, right) => {
      const rankDiff = priorityByStatus[left.status] - priorityByStatus[right.status];
      if (rankDiff !== 0) {
        return rankDiff;
      }
      if (left.isOwn !== right.isOwn) {
        return left.isOwn ? -1 : 1;
      }
      return left.shortName.localeCompare(right.shortName);
    });

  return {
    clearedToday,
    missedToday,
    nudgeableToday,
    totalToday: clearedToday + missedToday,
    participants,
  };
}

const REACTIONS: Record<CircleReactionType, { emoji: string; label: string }> = {
  cheer: { emoji: '👏', label: 'Cheer' },
  fire: { emoji: '🔥', label: 'Fire' },
  proud: { emoji: '✨', label: 'Proud' },
};

const COPY_FEEDBACK_MS = 2200;
const ACTIVITY_FETCH_SIZE = 50;
const ACTIVITY_VISIBLE_STEP = 20;
const CIRCLES_SCREEN_REFRESH_MAX_AGE_MS = 60_000;

type LoadCirclesOptions = {
  force?: boolean;
  showRefreshing?: boolean;
};

export default function CirclesScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ from?: string; inviteCode?: string }>();
  const colorScheme = useColorScheme();
  const colors = getAppColors(colorScheme);
  const isDark = colorScheme === 'dark';
  const {
    configured,
    isLoading,
    isProfileComplete,
    isProfileLoading,
    isProfileUnavailable,
    profile,
    refreshProfile,
    user,
  } = useSocialSession();
  const isProfileUnavailableRef = useRef(isProfileUnavailable);
  const loadCirclesRequestRef = useRef(0);
  const lastLoadedUserRef = useRef<string | null>(null);
  const lastLoadedAtRef = useRef(0);
  const lastLoadedVersionRef = useRef(0);
  const [circles, setCircles] = useState<SocialCircleSummary[]>([]);
  const [activityItems, setActivityItems] = useState<CircleActivityItem[]>([]);
  const [circleName, setCircleName] = useState('');
  const [circleDescription, setCircleDescription] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [invite, setInvite] = useState<CircleInvite | null>(null);
  // Undefined until known; null when the code no longer works.
  const [invitePreview, setInvitePreview] = useState<CircleInvitePreview | null | undefined>(undefined);
  const [joinedCircle, setJoinedCircle] = useState<SocialCircleSummary | null>(null);
  const [replyingEventId, setReplyingEventId] = useState<string | null>(null);
  const [hasLoadedCircles, setHasLoadedCircles] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [isCircleSheetMounted, setIsCircleSheetMounted] = useState(false);
  const [isCircleSheetVisible, setIsCircleSheetVisible] = useState(false);
  const [circleSheetMode, setCircleSheetMode] = useState<'create' | 'join'>('create');
  const [copiedCircleId, setCopiedCircleId] = useState<string | null>(null);
  const [selectedActivityCircleId, setSelectedActivityCircleId] = useState<'all' | string>('all');
  const [remoteActivityCount, setRemoteActivityCount] = useState(0);
  const [hasOlderActivity, setHasOlderActivity] = useState(false);
  const [isLoadingOlderActivity, setIsLoadingOlderActivity] = useState(false);
  const [visibleActivityLimit, setVisibleActivityLimit] = useState(ACTIVITY_VISIBLE_STEP);
  const [nudgingEventId, setNudgingEventId] = useState<string | null>(null);
  const [nudgedEventIds, setNudgedEventIds] = useState<Set<string>>(() => new Set());
  const cheeringEventIdsRef = useRef<Set<string>>(new Set());
  const [statusFeedback, setStatusFeedback] = useState<string | undefined>(undefined);
  const statusFeedbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hasFirstClear, setHasFirstClear] = useState(false);
  const [hasLoadedActivationGate, setHasLoadedActivationGate] = useState(false);
  const { reduceMotion } = useMaterialPreferences();
  const insets = useSafeAreaInsets();
  const { alert } = useAppDialog();
  const [sheetError, setSheetError] = useState('');
  const copyFeedbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reanimated 4 sheet transition state
  const sheetProgress = useSharedValue(0);
  const isSheetVisibleRef = useRef(false);

  const markNudged = useCallback((items: SocialFeedItem[]) => {
    const ids = items.filter((item) => item.nudges.viewerHasNudged).map((item) => item.id);
    setNudgedEventIds((currentIds) => new Set([...currentIds, ...ids]));
  }, []);

  const loadCircles = useCallback(
    async (options: LoadCirclesOptions = {}) => {
      const requestId = loadCirclesRequestRef.current + 1;
      loadCirclesRequestRef.current = requestId;

      if (!configured || !user?.id) {
        setCircles([]);
        setActivityItems([]);
        setRemoteActivityCount(0);
        setHasOlderActivity(false);
        setHasLoadedCircles(false);
        setIsRefreshing(false);
        setLoadError('');
        lastLoadedUserRef.current = null;
        lastLoadedAtRef.current = 0;
        return;
      }

      if (!isProfileComplete) {
        if (lastLoadedUserRef.current !== user.id && !isProfileLoading) {
          setCircles([]);
          setActivityItems([]);
          setHasLoadedCircles(false);
        }

        setIsRefreshing(false);
        setLoadError('');
        return;
      }

      const hasRecentScreenData =
        hasLoadedCircles &&
        lastLoadedUserRef.current === user.id &&
        lastLoadedVersionRef.current === getMySocialCirclesVersion() &&
        Date.now() - lastLoadedAtRef.current < CIRCLES_SCREEN_REFRESH_MAX_AGE_MS;

      if (!options.force && hasRecentScreenData) {
        return;
      }

      const shouldShowRefreshing = options.showRefreshing ?? !hasLoadedCircles;

      if (shouldShowRefreshing) {
        setIsRefreshing(true);
      }

      setLoadError('');

      try {
        const [nextCircles, nextFeed, queueSummary] = await Promise.all([
          listMySocialCircles({
            force: options.force,
            maxAgeMs: SOCIAL_CIRCLES_CACHE_MAX_AGE_MS,
          }),
          listVisibleSocialFeed({ limitCount: ACTIVITY_FETCH_SIZE }).catch(() => []),
          getSocialQueueSummary().catch(() => ({ queuedEvents: [] })),
        ]);

        if (loadCirclesRequestRef.current === requestId) {
          setCircles(nextCircles);
          setActivityItems(
            buildCircleActivityFeed(nextFeed, queueSummary.queuedEvents, nextCircles, user.id)
          );
          markNudged(nextFeed);
          setRemoteActivityCount(nextFeed.length);
          setHasOlderActivity(nextFeed.length === ACTIVITY_FETCH_SIZE);
          setVisibleActivityLimit(ACTIVITY_VISIBLE_STEP);
          setHasLoadedCircles(true);
          lastLoadedUserRef.current = user.id;
          lastLoadedAtRef.current = Date.now();
          lastLoadedVersionRef.current = getMySocialCirclesVersion();
        }
      } catch (error) {
        if (loadCirclesRequestRef.current === requestId) {
          setLoadError(getErrorMessage(error, 'The latest circles could not be loaded.'));
          setHasLoadedCircles(true);
        }
      } finally {
        if (loadCirclesRequestRef.current === requestId) {
          setIsRefreshing(false);
        }
      }
    },
    [configured, hasLoadedCircles, isProfileComplete, isProfileLoading, markNudged, user?.id]
  );

  useEffect(() => {
    const code = params.inviteCode?.trim();

    if (code) {
      const nextInvite = { code, from: params.from };
      setInvite(nextInvite);
      setJoinedCircle(null);
      void savePendingCircleInvite(nextInvite).catch(() => null);
      // Consume the link, so opening the same one again counts as new.
      router.setParams({ from: undefined, inviteCode: undefined });
    }
  }, [params.from, params.inviteCode, router]);

  // An invite opened before onboarding or signing in is waiting here.
  useFocusEffect(
    useCallback(() => {
      let isMounted = true;

      void readPendingCircleInvite().then((pendingInvite) => {
        if (isMounted && pendingInvite) {
          setInvite((currentInvite) => currentInvite ?? pendingInvite);
        }
      });

      return () => {
        isMounted = false;
      };
    }, [])
  );

  useEffect(() => {
    let isMounted = true;
    setInvitePreview(undefined);

    if (invite && configured) {
      // Without the details the invite can still be used, just without names.
      getCircleInvitePreview(invite).then(
        (preview) => {
          if (isMounted) {
            setInvitePreview(preview);
          }
        },
        () => null
      );
    }

    return () => {
      isMounted = false;
    };
  }, [configured, invite]);

  const dismissInvite = useCallback(() => {
    setInvite(null);
    void clearPendingCircleInvite().catch(() => null);
  }, []);

  const finishCloseSheet = useCallback(() => {
    if (!isSheetVisibleRef.current) {
      setIsCircleSheetMounted(false);
    }
  }, []);

  useEffect(() => {
    if (!isCircleSheetMounted) {
      return;
    }

    cancelAnimation(sheetProgress);

    if (reduceMotion) {
      sheetProgress.set(isCircleSheetVisible ? 1 : 0);
      if (!isCircleSheetVisible) {
        setIsCircleSheetMounted(false);
      }
      return;
    }

    if (isCircleSheetVisible) {
      sheetProgress.set(0);
      sheetProgress.set(withSpring(1, dialogSpring));
      return () => cancelAnimation(sheetProgress);
    }

    sheetProgress.set(
      withTiming(0, dialogExitTiming, (finished) => {
        if (finished) {
          scheduleOnRN(finishCloseSheet);
        }
      })
    );

    return () => cancelAnimation(sheetProgress);
  }, [finishCloseSheet, isCircleSheetMounted, isCircleSheetVisible, reduceMotion, sheetProgress]);

  useEffect(() => {
    return () => {
      if (copyFeedbackTimeoutRef.current) {
        clearTimeout(copyFeedbackTimeoutRef.current);
      }
      if (statusFeedbackTimeoutRef.current) {
        clearTimeout(statusFeedbackTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (
      selectedActivityCircleId !== 'all' &&
      !circles.some((circle) => circle.id === selectedActivityCircleId)
    ) {
      setSelectedActivityCircleId('all');
    }
  }, [circles, selectedActivityCircleId]);

  const flashStatusFeedback = useCallback((message: string) => {
    setStatusFeedback(message);
    if (statusFeedbackTimeoutRef.current) {
      clearTimeout(statusFeedbackTimeoutRef.current);
    }
    statusFeedbackTimeoutRef.current = setTimeout(() => {
      setStatusFeedback(undefined);
    }, 3200);
  }, []);

  useFocusEffect(
    useCallback(() => {
      let isMounted = true;

      const refreshActivationGate = async () => {
        try {
          const store = await hydrateAlarmRuntimeForCurrentUser({
            maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS,
          });
          if (isMounted) {
            setHasFirstClear(store.successHistory.length > 0);
          }
        } catch {
          if (isMounted) {
            setHasFirstClear(false);
          }
        } finally {
          if (isMounted) {
            setHasLoadedActivationGate(true);
          }
        }
      };

      void refreshActivationGate();
      void loadCircles();

      return () => {
        isMounted = false;
      };
    }, [loadCircles])
  );

  useEffect(() => {
    isProfileUnavailableRef.current = isProfileUnavailable;
  }, [isProfileUnavailable]);

  // Read through a ref: depending on the flag would retry in a loop while offline.
  useFocusEffect(
    useCallback(() => {
      if (isProfileUnavailableRef.current) {
        void refreshProfile();
      }
    }, [refreshProfile])
  );

  const closeCircleSheet = useCallback(() => {
    Keyboard.dismiss();
    isSheetVisibleRef.current = false;
    setIsCircleSheetVisible(false);
  }, []);

  const openCircleSheet = useCallback(
    (initialMode?: 'create' | 'join') => {
      setSheetError('');
      setCircleSheetMode(initialMode ?? (circles.length === 0 ? 'create' : 'join'));
      isSheetVisibleRef.current = true;
      setIsCircleSheetMounted(true);
      setIsCircleSheetVisible(true);
    },
    [circles.length]
  );

  const handleCreateCircle = async () => {
    if (!circleName.trim()) {
      setSheetError('Give your circle a name first.');
      haptics.warning();
      return;
    }

    setIsSubmitting(true);

    try {
      const createdCircle = await createSocialCircle({
        name: circleName,
        description: circleDescription,
      });

      haptics.success();
      setCircleName('');
      setCircleDescription('');
      setCircles((currentCircles) => {
        const withoutCreatedCircle = currentCircles.filter(
          (circle) => circle.id !== createdCircle.id
        );
        return [...withoutCreatedCircle, createdCircle].sort((left, right) =>
          left.name.localeCompare(right.name)
        );
      });
      await loadCircles({ force: true });
      flashStatusFeedback(`Created ${createdCircle.name}`);
      closeCircleSheet();
    } catch (error) {
      haptics.error();
      setSheetError(getErrorMessage(error, 'The circle could not be created right now.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const joinCircle = async (code: string) => {
    const joined = await joinSocialCircleWithInviteCode(code);
    await trackAnalyticsEvent('invite_accepted', {
      circleId: joined.id,
    });
    haptics.success();
    setCircles((currentCircles) =>
      [...currentCircles.filter((circle) => circle.id !== joined.id), joined].sort((left, right) =>
        left.name.localeCompare(right.name)
      )
    );
    await loadCircles({ force: true });
    flashStatusFeedback(`Joined ${joined.name}`);
    dismissInvite();
    setJoinedCircle(joined);
  };

  const handleAcceptInvite = async () => {
    if (!invite || isSubmitting) {
      return;
    }

    setIsSubmitting(true);

    try {
      await joinCircle(invite.code);
    } catch (error) {
      haptics.error();
      void alert({
        title: 'Unable to join',
        description: getErrorMessage(error, 'The invite could not be used right now.'),
        tone: 'warning',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleJoinCircle = async () => {
    const normalizedInviteCode = extractCircleInviteCode(inviteCode);

    if (!normalizedInviteCode) {
      setSheetError('Paste the invite link or code you received.');
      haptics.warning();
      return;
    }

    // Joining needs an account, so keep the code and show the invite with "Sign in to join".
    if (!user) {
      const nextInvite = { code: normalizedInviteCode };
      haptics.success();
      setInvite(nextInvite);
      void savePendingCircleInvite(nextInvite).catch(() => null);
      setInviteCode('');
      closeCircleSheet();
      return;
    }

    setIsSubmitting(true);

    try {
      await joinCircle(normalizedInviteCode);
      setInviteCode('');
      closeCircleSheet();
    } catch (error) {
      haptics.error();
      setSheetError(getErrorMessage(error, 'The invite code could not be used right now.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasteInvite = async () => {
    const clipboardValue = await Clipboard.getStringAsync();

    if (!clipboardValue.trim()) {
      haptics.warning();
      setSheetError('Copy an invite link or code first.');
      return;
    }

    haptics.tap();
    setSheetError('');
    setInviteCode(clipboardValue.trim());
  };

  const handleShareCircle = async (circle: SocialCircleSummary) => {
    haptics.tap();
    const inviteUrl = buildCircleInviteUrl({ code: circle.inviteCode, from: profile?.handle });
    try {
      await Share.share({
        title: `Join ${circle.name} on Checkpoint Alarm`,
        message: `Join my "${circle.name}" circle on Checkpoint Alarm so we actually follow through:\n${inviteUrl}\n\nInvite code: ${circle.inviteCode}`,
      });
      await trackAnalyticsEvent('invite_sent', {
        circleId: circle.id,
      });
    } catch (error) {
      void alert({
        title: 'Unable to share invite',
        description: getErrorMessage(error, 'The invite code could not be shared.'),
        tone: 'warning',
      });
    }
  };

  const handleCopyInviteCode = async (circle: SocialCircleSummary) => {
    try {
      await Clipboard.setStringAsync(circle.inviteCode);
      haptics.success();
      setCopiedCircleId(circle.id);

      if (copyFeedbackTimeoutRef.current) {
        clearTimeout(copyFeedbackTimeoutRef.current);
      }

      copyFeedbackTimeoutRef.current = setTimeout(() => {
        setCopiedCircleId(null);
      }, COPY_FEEDBACK_MS);
    } catch (error) {
      haptics.error();
      void alert({
        title: 'Unable to copy',
        description: getErrorMessage(error, 'The invite code could not be copied.'),
        tone: 'warning',
      });
    }
  };

  const handleSendNudge = async (item: CircleActivityItem, messageKey: NudgeMessageKey) => {
    if (!item.canSendNudge || nudgedEventIds.has(item.id)) {
      return;
    }

    haptics.medium();
    setNudgingEventId(item.id);

    try {
      const result = await sendCircleNudge(item.id, messageKey);
      haptics.success();
      setNudgedEventIds((currentIds) => {
        const nextIds = new Set(currentIds);
        nextIds.add(item.id);
        return nextIds;
      });
      flashStatusFeedback(
        result.duplicate ? `Already nudged ${item.person}` : `Nudge sent to ${item.person}`
      );
    } catch (error) {
      haptics.error();
      void alert({
        title: 'Unable to send nudge',
        description: getErrorMessage(error, 'The nudge could not be sent right now.'),
        tone: 'warning',
      });
    } finally {
      setNudgingEventId(null);
    }
  };

  const handleReplyToNudge = async (item: CircleActivityItem) => {
    setReplyingEventId(item.id);

    try {
      await sendCircleNudgeReply(item.id);
      haptics.success();
      setActivityItems((currentItems) =>
        currentItems.map((candidate) =>
          candidate.id === item.id
            ? { ...candidate, nudges: { ...candidate.nudges, canReply: false } }
            : candidate
        )
      );
      flashStatusFeedback('Reply sent');
    } catch (error) {
      haptics.error();
      void alert({
        title: 'Unable to reply',
        description: getErrorMessage(error, 'The reply could not be sent right now.'),
        tone: 'warning',
      });
    } finally {
      setReplyingEventId(null);
    }
  };

  const handleToggleCheer = async (item: CircleActivityItem, reactionType: CircleReactionType) => {
    if (!item.canCheer || cheeringEventIdsRef.current.has(item.id)) {
      return;
    }

    const applyToItem = (update: (current: CircleActivityItem) => CircleActivityItem) =>
      setActivityItems((currentItems) =>
        currentItems.map((candidate) => (candidate.id === item.id ? update(candidate) : candidate))
      );
    const previousState: EventReactionState = {
      reactions: item.reactions,
      viewerHasCheered: item.viewerHasCheered,
      viewerReactionType: item.viewerReactionType,
    };
    const willCheer = !(item.viewerHasCheered && item.viewerReactionType === reactionType);

    cheeringEventIdsRef.current.add(item.id);
    applyToItem((current) => applyCheerToggle(current, reactionType));

    if (willCheer) {
      haptics.success();
    } else {
      haptics.selection();
    }

    try {
      await toggleEventCheer(item.id, item.circleId, reactionType);
    } catch (error) {
      haptics.error();
      applyToItem((current) => ({ ...current, ...previousState }));
      flashStatusFeedback(getErrorMessage(error, 'Cheer could not be sent'));
    } finally {
      cheeringEventIdsRef.current.delete(item.id);
    }
  };

  const handleLoadOlderActivity = async () => {
    if (isLoadingOlderActivity) {
      return;
    }

    if (filteredActivityItems.length > visibleActivityLimit) {
      setVisibleActivityLimit((currentLimit) => currentLimit + ACTIVITY_VISIBLE_STEP);
      return;
    }

    if (!hasOlderActivity) {
      return;
    }

    setIsLoadingOlderActivity(true);

    try {
      const nextFeed = await listVisibleSocialFeed({
        limitCount: ACTIVITY_FETCH_SIZE,
        offsetCount: remoteActivityCount,
      });
      const olderItems = buildCircleActivityFeed(nextFeed, [], circles, user?.id);
      markNudged(nextFeed);

      setActivityItems((currentItems) => {
        const itemsById = new Map(currentItems.map((item) => [item.id, item]));

        olderItems.forEach((item) => itemsById.set(item.id, item));

        return [...itemsById.values()].sort(
          (left, right) => new Date(right.resolvedAt).getTime() - new Date(left.resolvedAt).getTime()
        );
      });
      setRemoteActivityCount((currentCount) => currentCount + nextFeed.length);
      setHasOlderActivity(nextFeed.length === ACTIVITY_FETCH_SIZE);
      setVisibleActivityLimit((currentLimit) => currentLimit + ACTIVITY_VISIBLE_STEP);
    } catch (error) {
      void alert({
        title: 'Unable to load older activity',
        description: getErrorMessage(error, 'Try again in a moment.'),
        tone: 'warning',
      });
    } finally {
      setIsLoadingOlderActivity(false);
    }
  };

  const sheetBackdropStyle = useAnimatedStyle(() => ({
    opacity: sheetProgress.get(),
  }));

  const sheetContainerStyle = useAnimatedStyle(() => {
    const value = sheetProgress.get();
    return {
      opacity: interpolate(value, [0, 0.3, 1], [0, 1, 1]),
      transform: [
        { translateY: reduceMotion ? 0 : interpolate(value, [0, 1], [56, 0]) },
        { scale: reduceMotion ? 1 : interpolate(value, [0, 1], [0.96, 1]) },
      ],
    };
  });

  const activeCircle = useMemo(() => {
    if (circles.length === 1) {
      return circles[0];
    }
    if (selectedActivityCircleId !== 'all') {
      return circles.find((circle) => circle.id === selectedActivityCircleId) ?? null;
    }
    return null;
  }, [circles, selectedActivityCircleId]);

  const filteredActivityItems = useMemo(() => {
    if (selectedActivityCircleId !== 'all') {
      return activityItems.filter((item) => item.circleId === selectedActivityCircleId);
    }

    return activityItems;
  }, [activityItems, selectedActivityCircleId]);

  const pulseSummary = useMemo(
    () => buildCirclePulseSummary(filteredActivityItems, nudgedEventIds, profile?.displayName),
    [filteredActivityItems, nudgedEventIds, profile?.displayName]
  );

  const circleStreak = useMemo(() => computeCircleStreak(filteredActivityItems), [filteredActivityItems]);

  const pulseScopeTitle = activeCircle
    ? `Today in ${activeCircle.name}`
    : 'Today in your circles';
  const pulseMemberCount = activeCircle
    ? activeCircle.memberCount
    : circles.reduce((sum, circle) => sum + circle.memberCount, 0);

  const displayedActivityItems = filteredActivityItems.slice(0, visibleActivityLimit);
  const canLoadOlderActivity =
    filteredActivityItems.length > visibleActivityLimit || hasOlderActivity;
  // Joining comes before the first clear for anyone invited, and stays open once they are in.
  const mayHaveCircles = Boolean(
    user &&
      (circles.length > 0 ||
        isProfileLoading ||
        isProfileUnavailable ||
        loadError ||
        (isProfileComplete && !hasLoadedCircles))
  );
  const needsFirstClear = !hasFirstClear && !invite && !mayHaveCircles;
  const showTopAddAction = Boolean(
    configured && !isLoading && hasLoadedActivationGate && !needsFirstClear && user && isProfileComplete
  );

  return (
    <AppScreen hasDock contentStyle={styles.screenContent}>
      <FlowTopBar
        onRightPress={showTopAddAction ? () => openCircleSheet() : undefined}
        rightAccessibilityLabel={showTopAddAction ? 'Create or join a circle' : undefined}
        rightIcon={showTopAddAction ? 'add' : undefined}
        rightTone="primary"
        statusMessage={statusFeedback}
        subtitle="Small groups, real accountability."
        title="Circles"
      />

      {!configured ? (
        <StateCard
          actionLabel="Go to Today"
          description="Local checkpoints still work on this device. Circles are optional and are not available in this build yet."
          onAction={() => router.push('/')}
          title="Circles are optional"
        />
      ) : isLoading ? (
        <LoadingBlock
          description="Loading your account session for circles."
          layout="list"
          title="Loading circles"
        />
      ) : !hasLoadedActivationGate ? (
        <LoadingBlock
          description="Checking whether your first clear is ready."
          layout="compact"
          title="Loading circles"
        />
      ) : needsFirstClear ? (
        <EmptyState
          actionLabel="Create a checkpoint"
          description="Clear one checkpoint first. Circles unlock after you prove the loop works for you."
          eyebrow="Circles"
          icon="scan-outline"
          onAction={() => router.push({ pathname: '/create', params: { returnTo: '/circles' } })}
          title="Clear one checkpoint first"
          tone="primary">
          <AppButton
            icon="ticket-outline"
            label="Join with a code"
            onPress={() => openCircleSheet('join')}
            variant="secondary"
          />
        </EmptyState>
      ) : !user && invite ? (
        <CircleInviteCard
          actionLabel="Sign in to join"
          onAction={() => router.push('/sync')}
          onDismiss={dismissInvite}
          preview={invitePreview}
        />
      ) : !user ? (
        <CircleStoryGate
          colors={colors}
          eyebrow="How circles work"
          isDark={isDark}
          primaryActionLabel="Sign in to start a circle"
          primaryIcon="people-outline"
          onPrimaryAction={() => router.push('/sync')}
          onSecondaryAction={() => openCircleSheet('join')}
          secondaryActionLabel="Join with a code"
          secondaryIcon="ticket-outline"
          subtitle="Create a private crew for morning wake-ups or gym check-ins. Cleared proofs build shared momentum, and one tap nudges a friend who slips."
          title="Accountability works better with 2–4 people you trust."
        />
      ) : isProfileLoading ? (
        <LoadingBlock
          description="Checking your profile before loading circles."
          layout="compact"
          title="Loading circles"
        />
      ) : isProfileUnavailable ? (
        <StateCard
          actionLabel="Retry"
          description="Check your connection and try again. Your checkpoints still work on this device."
          onAction={() => {
            void refreshProfile();
          }}
          title="Can't reach your circle"
          tone="danger"
        />
      ) : !isProfileComplete ? (
        <StateCard
          actionLabel="Complete profile"
          description={
            invite
              ? 'Save your display name and handle, then come back here to accept your invite.'
              : 'Save your display name and handle first so your crew recognizes your clears.'
          }
          onAction={() => router.push('/account')}
          title="Finish your profile"
        />
      ) : (
        <>
          {invite ? (
            <CircleInviteCard
              actionLabel={isSubmitting ? 'Joining…' : 'Join circle'}
              disabled={isSubmitting}
              onAction={() => {
                void handleAcceptInvite();
              }}
              onDismiss={dismissInvite}
              preview={invitePreview}
            />
          ) : null}

          {joinedCircle ? (
            <StateCard
              actionLabel="Add a shared checkpoint"
              description="Pick something you want them to see you follow through on. You choose what is shared before saving."
              onAction={() => {
                setJoinedCircle(null);
                router.push({
                  pathname: '/create',
                  params: { prefillCircleId: joinedCircle.id, returnTo: '/circles' },
                });
              }}
              title={`You’re in ${joinedCircle.name}`}
              tone="primary">
              <AppButton
                label="Not now"
                onPress={() => setJoinedCircle(null)}
                size="compact"
                variant="ghost"
              />
            </StateCard>
          ) : null}

          {loadError ? (
            <StateCard
              actionLabel="Retry"
              description={loadError}
              onAction={() => {
                void loadCircles({ force: true, showRefreshing: true });
              }}
              title="Could not refresh circles"
              tone="danger"
            />
          ) : null}

          {!loadError && !hasLoadedCircles && isRefreshing ? (
            <LoadingBlock
              description="Pulling in your circles and recent activity."
              layout="list"
              title="Loading circles"
            />
          ) : null}

          {!loadError && hasLoadedCircles && circles.length === 0 && !invite ? (
            <CircleStoryGate
              colors={colors}
              eyebrow="YOUR FIRST CIRCLE"
              isDark={isDark}
              onPrimaryAction={() => openCircleSheet('create')}
              onSecondaryAction={() => openCircleSheet('join')}
              primaryActionLabel="Create a circle"
              primaryIcon="add"
              secondaryActionLabel="Join with invite code"
              secondaryIcon="ticket-outline"
              subtitle="Start a private circle for your daily anchors, or paste an invite pass from a friend to see live clears and send timely nudges."
              title="Accountability works better with 2–4 people you trust."
            />
          ) : null}

          {!loadError && circles.length > 0 ? (
            <>
              {circles.length > 1 ? (
                <ScrollView
                  contentContainerStyle={styles.activityFilters}
                  horizontal
                  showsHorizontalScrollIndicator={false}>
                  <ActivityFilterChip
                    label="All circles"
                    onPress={() => {
                      setSelectedActivityCircleId('all');
                      setVisibleActivityLimit(ACTIVITY_VISIBLE_STEP);
                    }}
                    selected={selectedActivityCircleId === 'all'}
                  />
                  {circles.map((circle) => (
                    <ActivityFilterChip
                      key={circle.id}
                      label={circle.name}
                      onPress={() => {
                        setSelectedActivityCircleId(circle.id);
                        setVisibleActivityLimit(ACTIVITY_VISIBLE_STEP);
                      }}
                      selected={selectedActivityCircleId === circle.id}
                    />
                  ))}
                </ScrollView>
              ) : null}

              <CircleReveal delayMs={0}>
                <CirclePulseHero
                  circleStreak={circleStreak}
                  clearedToday={pulseSummary.clearedToday}
                  colors={colors}
                  isDark={isDark}
                  isRefreshing={isRefreshing}
                  memberCount={pulseMemberCount}
                  missedToday={pulseSummary.missedToday}
                  nudgeableToday={pulseSummary.nudgeableToday}
                  participants={pulseSummary.participants}
                  title={pulseScopeTitle}
                />
              </CircleReveal>

              <CircleReveal delayMs={55} style={styles.screenSection}>
                <View style={styles.sectionHeader}>
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>Recent activity</Text>
                  {isRefreshing ? (
                    <SkeletonRefreshPill width={58} />
                  ) : (
                    <Text style={[styles.sectionCount, { color: colors.textSoft }]}>
                      {hasOlderActivity
                        ? 'More available'
                        : `${filteredActivityItems.length} ${
                            filteredActivityItems.length === 1 ? 'update' : 'updates'
                          }`}
                    </Text>
                  )}
                </View>

                {isRefreshing && activityItems.length === 0 ? (
                  <LoadingBlock
                    description="Checking for shared clears and misses."
                    layout="compact"
                    title="Loading activity"
                    variant="inline"
                  />
                ) : displayedActivityItems.length > 0 ? (
                  <>
                    <View style={styles.activityStack}>
                      {displayedActivityItems.map((item) => (
                        <CircleActivityCard
                          colors={colors}
                          hasNudged={nudgedEventIds.has(item.id)}
                          isDark={isDark}
                          isNudging={nudgingEventId === item.id}
                          item={item}
                          key={item.id}
                          onSendNudge={handleSendNudge}
                          isReplying={replyingEventId === item.id}
                          onReplyToNudge={handleReplyToNudge}
                          onToggleCheer={(activityItem, reactionType) => {
                            void handleToggleCheer(activityItem, reactionType);
                          }}
                          showCircleName={circles.length > 1 && selectedActivityCircleId === 'all'}
                        />
                      ))}
                    </View>
                    {canLoadOlderActivity ? (
                      <AppButton
                        disabled={isLoadingOlderActivity}
                        label={isLoadingOlderActivity ? 'Loading...' : 'Load older activity'}
                        onPress={() => {
                          void handleLoadOlderActivity();
                        }}
                        size="compact"
                        style={styles.loadOlderButton}
                        variant="ghost"
                      />
                    ) : null}
                  </>
                ) : (
                  <FlowPanel style={styles.emptyActivityPanel} tone="muted">
                    <View style={[styles.emptyActivityIcon, { backgroundColor: colors.primarySurface }]}>
                      <Ionicons color={colors.primary} name="pulse-outline" size={20} />
                    </View>
                    <View style={styles.emptyActivityCopy}>
                      <Text style={[styles.emptyActivityTitle, { color: colors.text }]}>
                        {activityItems.length > 0
                          ? 'Quiet in this circle'
                          : 'Waiting on the first check-in'}
                      </Text>
                      <Text style={[styles.emptyActivityText, { color: colors.textSoft }]}>
                        {activityItems.length > 0
                          ? 'No activity for this circle in the loaded updates yet.'
                          : 'Shared clears and missed checkpoints will appear here as your crew runs their alarms.'}
                      </Text>
                    </View>
                    {canLoadOlderActivity ? (
                      <AppButton
                        disabled={isLoadingOlderActivity}
                        label={isLoadingOlderActivity ? 'Loading...' : 'Look further back'}
                        onPress={() => {
                          void handleLoadOlderActivity();
                        }}
                        size="compact"
                        variant="ghost"
                      />
                    ) : null}
                  </FlowPanel>
                )}
              </CircleReveal>

              <CircleReveal delayMs={105} style={styles.screenSection}>
                <View style={styles.sectionHeader}>
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>
                    {circles.length === 1 ? 'Invite pass' : 'Your circles'}
                  </Text>
                  <View style={styles.sectionHeaderActions}>
                    {isRefreshing ? (
                      <SkeletonRefreshPill width={48} />
                    ) : (
                      <Text style={[styles.sectionCount, { color: colors.textSoft }]}>
                        {circles.length} {circles.length === 1 ? 'circle' : 'circles'}
                      </Text>
                    )}
                  </View>
                </View>

                <View style={styles.circleCards}>
                  {circles.map((circle) => (
                    <CircleInvitePass
                      circle={circle}
                      colors={colors}
                      isCopied={copiedCircleId === circle.id}
                      isDark={isDark}
                      key={circle.id}
                      onCopy={() => {
                        void handleCopyInviteCode(circle);
                      }}
                      onManage={() => {
                        router.push({ pathname: '/circle/[id]', params: { id: circle.id } });
                      }}
                      onShare={() => {
                        void handleShareCircle(circle);
                      }}
                    />
                  ))}
                </View>
              </CircleReveal>
            </>
          ) : null}
        </>
      )}

      <Modal
        animationType="none"
        onRequestClose={closeCircleSheet}
        statusBarTranslucent
        transparent
        visible={isCircleSheetMounted}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.sheetOverlay}>
          <Animated.View
            style={[
              styles.sheetBackdrop,
              { backgroundColor: colors.overlay },
              sheetBackdropStyle,
            ]}>
            <Pressable
              accessibilityLabel="Close circle form"
              accessibilityRole="button"
              onPress={closeCircleSheet}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>

          <Animated.View style={[styles.sheetStack, sheetContainerStyle]}>
            <View style={[styles.sheet, { borderColor: colors.border }]}>
              <GlassMaterial material="sheet" radius={Radius.xl} />
              <ScrollView
                bounces={false}
                contentContainerStyle={[
                  styles.sheetContent,
                  { paddingBottom: Math.max(Spacing.xl, insets.bottom + Spacing.sm) },
                ]}
                keyboardShouldPersistTaps="handled">
                <View style={[styles.sheetHandle, { backgroundColor: colors.borderStrong }]} />

                <View style={styles.sheetHeader}>
                  <View style={styles.sheetTitleWrap}>
                    <Text style={[styles.sheetTitle, { color: colors.text }]}>
                      {circleSheetMode === 'create' ? 'Start a circle' : 'Join a circle'}
                    </Text>
                    <Text style={[styles.sheetSubtitle, { color: colors.textSoft }]}>
                      {circleSheetMode === 'create'
                        ? 'Keep it small — 2 to 4 people you actually check in with.'
                        : 'Paste an invite pass or code from someone you trust.'}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityLabel="Close circle form"
                    accessibilityRole="button"
                    onPress={() => {
                      haptics.selection();
                      closeCircleSheet();
                    }}
                    style={({ pressed }) => [
                      styles.sheetCloseButton,
                      pressed ? styles.pressed : null,
                    ]}>
                    <GlassMaterial material="control" radius={Radius.pill} />
                    <Ionicons color={colors.textSoft} name="close" size={18} />
                  </Pressable>
                </View>

                {/* Starting a circle needs an account first, so guests only get the code field. */}
                {user ? (
                  <View style={[styles.sheetModePicker, { backgroundColor: colors.panelMuted }]}>
                    {(['create', 'join'] as const).map((mode) => {
                      const isSelected = circleSheetMode === mode;

                      return (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
                          key={mode}
                          onPress={() => {
                            haptics.selection();
                            setSheetError('');
                            setCircleSheetMode(mode);
                          }}
                          style={[
                            styles.sheetModeButton,
                            {
                              backgroundColor: isSelected ? colors.elevated : 'transparent',
                              borderColor: isSelected ? colors.line : 'transparent',
                            },
                          ]}>
                          <Text
                            style={[
                              styles.sheetModeLabel,
                              { color: isSelected ? colors.text : colors.textSoft },
                            ]}>
                            {mode === 'create' ? 'Create new' : 'Join with code'}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}

                {circleSheetMode === 'create' ? (
                  <View style={styles.sheetForm}>
                    <AppInput
                      autoCapitalize="words"
                      error={sheetError || undefined}
                      inputStyle={styles.sheetInput}
                      label="Circle name"
                      onChangeText={(value) => {
                        setSheetError('');
                        setCircleName(value);
                      }}
                      placeholder="Morning crew"
                      value={circleName}
                    />
                    <AppInput
                      inputStyle={[styles.sheetInput, styles.sheetMultilineInput]}
                      label="What keeps you showing up?"
                      multiline
                      onChangeText={setCircleDescription}
                      placeholder="Optional — e.g. 6:30am desk scan before coffee"
                      value={circleDescription}
                    />
                    <AppButton
                      disabled={isSubmitting}
                      icon="people-outline"
                      label={isSubmitting ? 'Creating…' : 'Create circle'}
                      onPress={handleCreateCircle}
                      style={styles.sheetButton}
                    />
                  </View>
                ) : (
                  <View style={styles.sheetForm}>
                    <AppInput
                      autoCapitalize="none"
                      autoCorrect={false}
                      error={sheetError || undefined}
                      inputStyle={styles.sheetInput}
                      label="Invite link or code"
                      onChangeText={(value) => {
                        setSheetError('');
                        setInviteCode(value);
                      }}
                      placeholder="Paste your invite code"
                      value={inviteCode}
                    />
                    {!inviteCode.trim() ? (
                      <View style={styles.pasteRow}>
                        <AppIconButton
                          accessibilityLabel="Paste invite code from clipboard"
                          icon="clipboard-outline"
                          onPress={() => {
                            void handlePasteInvite();
                          }}
                          size="compact"
                          variant="ghost"
                        />
                        <Text style={[styles.pasteHint, { color: colors.textSoft }]}>
                          Paste from clipboard
                        </Text>
                      </View>
                    ) : null}
                    <AppButton
                      disabled={isSubmitting}
                      icon="enter-outline"
                      label={isSubmitting ? 'Joining…' : user ? 'Join circle' : 'Continue'}
                      onPress={handleJoinCircle}
                      style={styles.sheetButton}
                    />
                  </View>
                )}
              </ScrollView>
            </View>
          </Animated.View>
        </KeyboardAvoidingView>
      </Modal>
    </AppScreen>
  );
}

function CircleInviteCard({
  actionLabel,
  disabled,
  onAction,
  onDismiss,
  preview,
}: {
  actionLabel: string;
  disabled?: boolean;
  onAction: () => void;
  onDismiss: () => void;
  preview: CircleInvitePreview | null | undefined;
}) {
  if (preview === null) {
    return (
      <StateCard
        actionLabel="Dismiss"
        actionVariant="secondary"
        description="It may have been replaced. Ask your friend to share a new one."
        onAction={onDismiss}
        title="This invite no longer works"
      />
    );
  }

  return (
    <StateCard
      description={`Members see the check-ins you choose to share and can cheer you on.${
        preview ? ` ${formatMemberCount(preview.memberCount)} so far.` : ''
      }`}
      eyebrow="Circle invite"
      title={
        !preview
          ? 'You’re invited to a circle'
          : preview.inviterName
            ? `${preview.inviterName} invited you to ${preview.circleName}`
            : `You’re invited to ${preview.circleName}`
      }
      tone="primary">
      <AppButton disabled={disabled} icon="enter-outline" label={actionLabel} onPress={onAction} />
      <AppButton disabled={disabled} label="Not now" onPress={onDismiss} size="compact" variant="ghost" />
    </StateCard>
  );
}

function CircleReveal({
  children,
  delayMs = 0,
  style,
}: {
  children: ReactNode;
  delayMs?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const progress = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    cancelAnimation(progress);
    if (reduceMotion) {
      progress.set(1);
      return;
    }

    progress.set(0);
    progress.set(withDelay(delayMs, withTiming(1, homeRevealTiming)));
    return () => cancelAnimation(progress);
  }, [delayMs, progress, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => {
    const p = progress.get();
    return {
      opacity: p,
      transform: [{ translateY: interpolate(p, [0, 1], [8, 0]) }],
    };
  });

  return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
}

function PulseBreathingDot({ color, pulse }: { color: string; pulse: boolean }) {
  const { reduceMotion } = useMaterialPreferences();
  const breath = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(breath);
    if (!pulse || reduceMotion) {
      breath.set(0);
      return;
    }

    breath.set(
      withRepeat(
        withSequence(
          withTiming(1, { duration: 1050, easing: Easing.inOut(Easing.sin) }),
          withTiming(0, { duration: 1050, easing: Easing.inOut(Easing.sin) })
        ),
        -1,
        false
      )
    );
    return () => cancelAnimation(breath);
  }, [breath, pulse, reduceMotion]);

  const haloStyle = useAnimatedStyle(() => {
    if (!pulse || reduceMotion) {
      return { opacity: 0, transform: [{ scale: 1 }] };
    }

    const p = breath.get();
    return {
      opacity: interpolate(p, [0, 1], [0.22, 0.62]),
      transform: [{ scale: interpolate(p, [0, 1], [1, 2.15]) }],
    };
  });

  return (
    <View style={styles.pulseDotStage}>
      <Animated.View
        pointerEvents="none"
        style={[styles.pulseDotHalo, { backgroundColor: color }, haloStyle]}
      />
      <View style={[styles.pulseDotCore, { backgroundColor: color }]} />
    </View>
  );
}

function CirclePulseHero({
  circleStreak,
  clearedToday,
  colors,
  isDark,
  isRefreshing,
  memberCount,
  missedToday,
  nudgeableToday,
  participants,
  title,
}: {
  circleStreak: number;
  clearedToday: number;
  colors: AppColors;
  isDark: boolean;
  isRefreshing: boolean;
  memberCount: number;
  missedToday: number;
  nudgeableToday: number;
  participants: CircleParticipant[];
  title: string;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const totalToday = clearedToday + missedToday;
  const clearRatio = totalToday > 0 ? clearedToday / totalToday : 0;
  const targetScale = totalToday > 0 ? Math.max(0.06, Math.min(1, clearRatio)) : 0.04;
  const fill = useSharedValue(reduceMotion ? targetScale : 0.04);

  useEffect(() => {
    cancelAnimation(fill);
    if (reduceMotion) {
      fill.set(targetScale);
      return;
    }

    fill.set(
      withDelay(80, withTiming(targetScale, { duration: 540, easing: Easing.out(Easing.cubic) }))
    );
    return () => cancelAnimation(fill);
  }, [fill, reduceMotion, targetScale]);

  const barStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(0.04, Math.min(1, fill.get())) }],
  }));

  const isAllClear = clearedToday > 0 && missedToday === 0;
  const hasNudgeable = nudgeableToday > 0;

  const washColors: readonly [string, string, string] = hasNudgeable
    ? [
        withAlpha(colors.danger, isDark ? '24' : '18'),
        withAlpha(colors.primary, isDark ? '14' : '0E'),
        'rgba(0, 0, 0, 0)',
      ]
    : isAllClear
      ? [
          withAlpha(colors.success, isDark ? '24' : '16'),
          withAlpha(colors.glow, isDark ? '14' : '14'),
          'rgba(0, 0, 0, 0)',
        ]
      : [
          withAlpha(colors.glow, isDark ? '24' : '30'),
          withAlpha(colors.primary, isDark ? '12' : '0B'),
          'rgba(0, 0, 0, 0)',
        ];

  const pillToneColor = hasNudgeable
    ? colors.danger
    : isAllClear
      ? colors.success
      : totalToday > 0
        ? colors.primary
        : colors.textSoft;

  const pillSurfaceColor = hasNudgeable
    ? colors.dangerSurface
    : isAllClear
      ? colors.successSurface
      : totalToday > 0
        ? colors.primarySurface
        : colors.panelMuted;

  const pillLabel = hasNudgeable
    ? `${nudgeableToday} to nudge`
    : isAllClear
      ? 'All clear'
      : totalToday > 0
        ? `${Math.round(clearRatio * 100)}% clear`
        : formatMemberCount(memberCount);

  const momentumGradient: readonly [string, string] = isAllClear
    ? [colors.success, colors.success]
    : clearedToday > 0
      ? [colors.success, colors.primary]
      : missedToday > 0
        ? [colors.danger, colors.primaryStrong]
        : [withAlpha(colors.primary, '66'), withAlpha(colors.primary, '44')];

  const trackColor =
    missedToday > 0 ? withAlpha(colors.danger, isDark ? '34' : '24') : colors.line;

  return (
    <FlowPanel
      style={[
        styles.pulseCard,
        hasNudgeable && {
          borderColor: withAlpha(colors.danger, '52'),
        },
      ]}
      tone="primary">
      <LinearGradient
        colors={washColors}
        end={{ x: 0.92, y: 1 }}
        pointerEvents="none"
        start={{ x: 0.08, y: 0 }}
        style={StyleSheet.absoluteFillObject}
      />

      <View style={styles.pulseHeader}>
        <View style={styles.pulseTitleWrap}>
          <Text style={[styles.pulseEyebrow, { color: pillToneColor }]}>
            {totalToday > 0 ? 'CIRCLE PULSE' : 'GROUP ENERGY'}
          </Text>
          <Text numberOfLines={2} style={[styles.pulseTitle, { color: colors.text }]}>
            {title}
          </Text>
          {circleStreak >= 2 ? <CircleStreakBadge colors={colors} streak={circleStreak} /> : null}
        </View>

        {isRefreshing && totalToday === 0 ? (
          <SkeletonRefreshPill width={64} />
        ) : (
          <View style={[styles.pulseStatusPill, { backgroundColor: pillSurfaceColor }]}>
            <PulseBreathingDot color={pillToneColor} pulse={hasNudgeable || totalToday > 0} />
            <Text style={[styles.pulseStatusText, { color: pillToneColor }]}>{pillLabel}</Text>
          </View>
        )}
      </View>

      <View style={styles.pulseMetricsRow}>
        <Text style={styles.pulseSummaryLine}>
          <Text
            style={[
              styles.pulseMetricNumber,
              { color: clearedToday > 0 ? colors.success : colors.text },
            ]}>
            {clearedToday}
          </Text>
          <Text style={[styles.pulseMetricLabel, { color: colors.textSoft }]}> cleared</Text>
          <Text style={[styles.pulseMetricDot, { color: colors.muted }]}> · </Text>
          <Text
            style={[
              styles.pulseMetricNumber,
              { color: missedToday > 0 ? colors.danger : colors.textSoft },
            ]}>
            {missedToday}
          </Text>
          <Text style={[styles.pulseMetricLabel, { color: colors.textSoft }]}> missed today</Text>
        </Text>

        {totalToday > 0 ? (
          <Text style={[styles.pulseRateReadout, { color: pillToneColor }]}>
            {Math.round(clearRatio * 100)}%
          </Text>
        ) : null}
      </View>

      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.pulseTrack, { backgroundColor: trackColor }]}>
        <Animated.View
          style={[
            styles.pulseFill,
            { transformOrigin: I18nManager.isRTL ? 'right center' : 'left center' },
            barStyle,
          ]}>
          <LinearGradient
            colors={momentumGradient}
            end={{ x: 1, y: 0.5 }}
            start={{ x: 0, y: 0.5 }}
            style={StyleSheet.absoluteFillObject}
          />
        </Animated.View>
      </View>

      {participants.length > 0 ? (
        <View style={styles.presenceSection}>
          <ScrollView
            contentContainerStyle={styles.presenceRow}
            horizontal
            showsHorizontalScrollIndicator={false}>
            {participants.slice(0, 8).map((participant) => (
              <PresenceChip colors={colors} key={participant.key} participant={participant} />
            ))}
          </ScrollView>
        </View>
      ) : (
        <View style={[styles.quietPresenceHint, { backgroundColor: withAlpha(colors.panelMuted, 'B8') }]}>
          <Ionicons color={colors.primary} name="sparkles-outline" size={14} />
          <Text style={[styles.quietPresenceText, { color: colors.textSoft }]}>
            Quiet so far — presence rings light up as checkpoints run today.
          </Text>
        </View>
      )}
    </FlowPanel>
  );
}

function PresenceChip({
  colors,
  participant,
}: {
  colors: AppColors;
  participant: CircleParticipant;
}) {
  const isCleared = participant.status === 'cleared';
  const isNudgeable = participant.status === 'nudgeable';
  const isNudged = participant.status === 'nudged';
  const isMissed = participant.status === 'missed';

  const ringColor = isCleared
    ? colors.success
    : isNudgeable || isMissed
      ? colors.danger
      : isNudged
        ? colors.warning
        : colors.borderStrong;

  const coreBg = isCleared
    ? colors.successSurface
    : isNudgeable || isMissed
      ? colors.dangerSurface
      : isNudged
        ? colors.warningSurface
        : colors.panelMuted;

  const chipBg = isNudgeable
    ? withAlpha(colors.dangerSurface, 'E8')
    : isNudged
      ? withAlpha(colors.warningSurface, 'D8')
      : isCleared
        ? withAlpha(colors.successSurface, 'C8')
        : withAlpha(colors.elevated, 'D8');

  const chipBorder = isNudgeable
    ? withAlpha(colors.danger, '45')
    : isNudged
      ? withAlpha(colors.warning, '42')
      : isCleared
        ? withAlpha(colors.success, '38')
        : colors.line;

  const statusText = isNudgeable
    ? 'Nudge'
    : isNudged
      ? 'Nudged'
      : isMissed
        ? 'Missed'
        : isCleared
          ? 'Cleared'
          : 'Quiet';

  const accessibilityLabel = `${participant.displayName}, ${
    isNudgeable
      ? 'missed today and ready for a nudge'
      : isNudged
        ? 'missed today and nudged'
        : isMissed
          ? 'missed today'
          : isCleared
            ? 'cleared today'
            : 'no checkpoints yet today'
  }`;

  const hasStatusAccent = isCleared || isNudgeable || isNudged || isMissed;

  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      style={[styles.presenceChip, { backgroundColor: chipBg, borderColor: chipBorder }]}>
      <View style={[styles.presenceRing, { borderColor: ringColor, backgroundColor: coreBg }]}>
        <Text
          style={[
            styles.presenceInitials,
            { color: hasStatusAccent ? ringColor : colors.text },
          ]}>
          {participant.initials}
        </Text>
        {hasStatusAccent ? (
          <View
            style={[
              styles.presenceMiniBadge,
              {
                backgroundColor: ringColor,
                borderColor: colors.card,
              },
            ]}>
            <Ionicons
              color={
                isCleared
                  ? colors.successText
                  : isNudged
                    ? colors.warningText
                    : colors.dangerText
              }
              name={isCleared || isNudged ? 'checkmark' : 'alert'}
              size={8}
            />
          </View>
        ) : null}
      </View>

      <View style={styles.presenceCopy}>
        <Text numberOfLines={1} style={[styles.presenceName, { color: colors.text }]}>
          {participant.shortName}
        </Text>
        <Text
          numberOfLines={1}
          style={[
            styles.presenceStatus,
            { color: hasStatusAccent ? ringColor : colors.textSoft },
          ]}>
          {statusText}
        </Text>
      </View>
    </View>
  );
}

function NudgePillButton({
  colors,
  hasNudged,
  isNudging,
  onPress,
  person,
}: {
  colors: AppColors;
  hasNudged: boolean;
  isNudging: boolean;
  onPress: () => void;
  person: string;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const pressScale = useSharedValue(1);
  const rippleProgress = useSharedValue(0);
  const settledPop = useSharedValue(1);
  const wasNudgedRef = useRef(hasNudged);

  useEffect(() => {
    return () => {
      cancelAnimation(pressScale);
      cancelAnimation(rippleProgress);
      cancelAnimation(settledPop);
    };
  }, [pressScale, rippleProgress, settledPop]);

  useEffect(() => {
    if (hasNudged && !wasNudgedRef.current) {
      wasNudgedRef.current = true;
      if (!reduceMotion) {
        settledPop.set(0.88);
        settledPop.set(withSpring(1, checklistSpring));
      }
    } else if (!hasNudged) {
      wasNudgedRef.current = false;
    }
  }, [hasNudged, reduceMotion, settledPop]);

  const handlePress = () => {
    if (hasNudged || isNudging) {
      return;
    }

    if (!reduceMotion) {
      cancelAnimation(rippleProgress);
      rippleProgress.set(0);
      rippleProgress.set(
        withTiming(1, { duration: 560, easing: Easing.out(Easing.cubic) })
      );
    }
    onPress();
  };

  const buttonAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.get() * settledPop.get() }],
  }));

  const rippleRingStyle = useAnimatedStyle(() => {
    const p = rippleProgress.get();
    if (reduceMotion || p <= 0 || p >= 1) {
      return { opacity: 0, transform: [{ scale: 1 }] };
    }
    return {
      opacity: interpolate(p, [0, 0.2, 1], [0, 0.65, 0]),
      transform: [{ scale: interpolate(p, [0, 1], [0.98, 1.42]) }],
    };
  });

  const isDisabled = hasNudged || isNudging;

  return (
    <View style={styles.nudgeButtonStage}>
      {!reduceMotion ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.nudgeRippleRing,
            { borderColor: colors.primary },
            rippleRingStyle,
          ]}
        />
      ) : null}

      <AnimatedPressable
        accessibilityLabel={
          hasNudged
            ? `Nudged ${person}`
            : isNudging
              ? `Sending nudge to ${person}`
              : `Choose a nudge for ${person}`
        }
        accessibilityRole="button"
        accessibilityState={{ disabled: isDisabled }}
        disabled={isDisabled}
        onPress={handlePress}
        onPressIn={() => {
          if (!reduceMotion && !isDisabled) {
            pressScale.set(withTiming(0.94, pressInTiming));
          }
        }}
        onPressOut={() => {
          if (!reduceMotion) {
            pressScale.set(withSpring(1, dockSpring));
          }
        }}
        style={[
          styles.nudgePill,
          hasNudged
            ? {
                backgroundColor: colors.successSurface,
                borderColor: withAlpha(colors.success, '4D'),
              }
            : {
                backgroundColor: colors.primary,
                borderColor: colors.primaryStrong,
              },
          isNudging && styles.nudgePillSending,
          buttonAnimatedStyle,
        ]}>
        <Ionicons
          color={hasNudged ? colors.success : colors.primaryText}
          name={hasNudged ? 'checkmark' : isNudging ? 'radio-outline' : 'paper-plane'}
          size={14}
        />
        <Text
          style={[
            styles.nudgePillLabel,
            { color: hasNudged ? colors.success : colors.primaryText },
          ]}>
          {hasNudged ? 'Nudged' : isNudging ? 'Sending…' : 'Nudge'}
        </Text>
      </AnimatedPressable>
    </View>
  );
}

function CircleStreakBadge({ colors, streak }: { colors: AppColors; streak: number }) {
  return (
    <View
      accessibilityLabel={`${streak}-day circle streak`}
      style={[
        styles.circleStreakBadge,
        {
          backgroundColor: withAlpha(colors.glow, '33'),
          borderColor: withAlpha(colors.primary, '38'),
        },
      ]}>
      <Ionicons color={colors.primary} name="flame" size={12} />
      <Text style={[styles.circleStreakLabel, { color: colors.primaryStrong }]}>
        {streak}-day circle streak
      </Text>
    </View>
  );
}

function CheerPill({
  cheered,
  colors,
  count,
  interactive,
  onPress,
  person,
  reactionType,
}: {
  cheered: boolean;
  colors: AppColors;
  count: number;
  interactive: boolean;
  onPress: () => void;
  person: string;
  reactionType: CircleReactionType;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const reaction = REACTIONS[reactionType];
  const pressScale = useSharedValue(1);
  const pop = useSharedValue(1);

  useEffect(() => {
    return () => {
      cancelAnimation(pressScale);
      cancelAnimation(pop);
    };
  }, [pop, pressScale]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.get() * pop.get() }],
  }));

  const handlePress = () => {
    if (!reduceMotion) {
      cancelAnimation(pop);
      pop.set(cheered ? 0.92 : 1.16);
      pop.set(withSpring(1, checklistSpring));
    }
    onPress();
  };

  const label = count > 0 ? String(count) : reaction.label;

  return (
    <AnimatedPressable
      accessibilityLabel={
        interactive
          ? cheered
            ? `Remove your ${reaction.label} reaction for ${person}. ${count} so far.`
            : `Send ${person} a ${reaction.label} reaction. ${count} so far.`
          : `${reaction.label}: ${count}`
      }
      accessibilityRole={interactive ? 'button' : 'text'}
      accessibilityState={interactive ? { selected: cheered } : undefined}
      disabled={!interactive}
      hitSlop={6}
      onPress={handlePress}
      onPressIn={() => {
        if (!reduceMotion && interactive) {
          pressScale.set(withTiming(0.92, pressInTiming));
        }
      }}
      onPressOut={() => {
        if (!reduceMotion) {
          pressScale.set(withSpring(1, dockSpring));
        }
      }}
      style={[
        styles.cheerPill,
        cheered
          ? { backgroundColor: colors.primary, borderColor: colors.primaryStrong }
          : { backgroundColor: withAlpha(colors.glow, '24'), borderColor: withAlpha(colors.primary, '30') },
        animatedStyle,
      ]}>
      <Text style={styles.cheerEmoji}>{reaction.emoji}</Text>
      <Text style={[styles.cheerLabel, { color: cheered ? colors.primaryText : colors.primary }]}>
        {label}
      </Text>
    </AnimatedPressable>
  );
}

function CircleActivityCard({
  colors,
  hasNudged,
  isDark,
  isNudging,
  isReplying,
  item,
  onReplyToNudge,
  onSendNudge,
  onToggleCheer,
  showCircleName,
}: {
  colors: AppColors;
  hasNudged: boolean;
  isDark: boolean;
  isNudging: boolean;
  isReplying: boolean;
  item: CircleActivityItem;
  onReplyToNudge: (item: CircleActivityItem) => void;
  onSendNudge: (item: CircleActivityItem, messageKey: NudgeMessageKey) => void;
  onToggleCheer: (item: CircleActivityItem, reactionType: CircleReactionType) => void;
  showCircleName: boolean;
}) {
  const [isChoosingNudge, setIsChoosingNudge] = useState(false);
  const visibleReactions = CIRCLE_REACTION_TYPES.filter(
    (type) => item.canCheer || item.reactions.byType[type] > 0
  );
  const isMissed = item.outcome === 'missed';
  const isActionableMiss = isMissed && item.canSendNudge && !hasNudged;
  const clearMethod = !isMissed ? getClearMethodBadge(item) : null;

  return (
    <GlassSurface
      style={[
        styles.activityCard,
        isMissed && {
          borderColor: isActionableMiss
            ? withAlpha(colors.danger, '55')
            : withAlpha(colors.warning, '38'),
        },
      ]}
      tone={isActionableMiss ? 'danger' : isMissed ? 'warning' : 'default'}>
      {isMissed ? (
        <>
          <LinearGradient
            colors={
              isActionableMiss
                ? [
                    withAlpha(colors.danger, isDark ? '22' : '14'),
                    withAlpha(colors.primary, isDark ? '10' : '08'),
                    'rgba(0, 0, 0, 0)',
                  ]
                : [
                    withAlpha(colors.warning, isDark ? '16' : '0F'),
                    'rgba(0, 0, 0, 0)',
                    'rgba(0, 0, 0, 0)',
                  ]
            }
            end={{ x: 1, y: 1 }}
            pointerEvents="none"
            start={{ x: 0, y: 0 }}
            style={StyleSheet.absoluteFillObject}
          />
          <View
            pointerEvents="none"
            style={[
              styles.missedAccentBar,
              {
                backgroundColor: isActionableMiss
                  ? colors.danger
                  : hasNudged
                    ? colors.success
                    : withAlpha(colors.warning, '99'),
              },
            ]}
          />
        </>
      ) : (
        <LinearGradient
          colors={[
            withAlpha(colors.success, isDark ? '12' : '0A'),
            'rgba(0, 0, 0, 0)',
          ]}
          end={{ x: 0.9, y: 1 }}
          pointerEvents="none"
          start={{ x: 0, y: 0 }}
          style={StyleSheet.absoluteFillObject}
        />
      )}

      <View style={[styles.activityItem, isMissed && styles.activityItemWithAccent]}>
        <FlowIconBadge
          icon={isMissed ? 'alert' : 'checkmark'}
          size="small"
          tone={isMissed ? 'danger' : 'success'}
        />

        <View style={styles.activityCopy}>
          <View style={styles.activityTopLine}>
            <Text style={styles.activityTitle}>
              <Text
                style={[
                  styles.activityPerson,
                  { color: isMissed ? colors.danger : colors.primary },
                ]}>
                {item.person}
              </Text>
              <Text style={[styles.activityAction, { color: colors.textSoft }]}>
                {getActivityActionCopy(item)}
              </Text>
              <Text style={[styles.activityCheckpoint, { color: colors.text }]}>
                {item.checkpointLabel}
              </Text>
            </Text>
          </View>

          <View style={styles.activityMetaRow}>
            {clearMethod ? (
              <View
                style={[
                  styles.methodPill,
                  {
                    backgroundColor: colors.successSurface,
                    borderColor: withAlpha(colors.success, '38'),
                  },
                ]}>
                <Ionicons color={colors.success} name={clearMethod.icon} size={11} />
                <Text style={[styles.methodPillLabel, { color: colors.success }]}>
                  {clearMethod.label}
                </Text>
              </View>
            ) : (
              <View
                style={[
                  styles.methodPill,
                  {
                    backgroundColor: colors.dangerSurface,
                    borderColor: withAlpha(colors.danger, '38'),
                  },
                ]}>
                <Ionicons color={colors.danger} name="time-outline" size={11} />
                <Text style={[styles.methodPillLabel, { color: colors.danger }]}>No check-in</Text>
              </View>
            )}

            <Text style={[styles.activityMeta, { color: colors.textSoft }]}>
              {formatActivityTime(item.resolvedAt)}
              {showCircleName ? ` · ${item.circleName}` : ''}
              {item.isPending ? ' · Syncing' : ''}
            </Text>
          </View>

          {!isMissed && visibleReactions.length > 0 ? (
            <View style={styles.reactionRow}>
              {visibleReactions.map((type) => (
                <CheerPill
                  cheered={item.viewerHasCheered && item.viewerReactionType === type}
                  colors={colors}
                  count={item.reactions.byType[type]}
                  interactive={item.canCheer}
                  key={type}
                  onPress={() => onToggleCheer(item, type)}
                  person={item.person}
                  reactionType={type}
                />
              ))}
            </View>
          ) : null}

          {item.nudges.receivedNudges.length > 0 ? (
            <View style={styles.nudgeChoices}>
              {item.nudges.receivedNudges.map((nudge, index) => (
                <Text key={index} style={[styles.nudgeHelperText, { color: colors.textSoft }]}>
                  {nudge.senderName}: “{nudge.text}”
                </Text>
              ))}
              {item.nudges.canReply ? (
                <AppButton
                  disabled={isReplying}
                  label={isReplying ? 'Sending…' : `Reply “${NUDGE_REPLY.text}”`}
                  onPress={() => onReplyToNudge(item)}
                  size="compact"
                  variant="tonal"
                />
              ) : (
                <Text style={[styles.nudgeHelperText, { color: colors.success }]}>
                  You replied “{NUDGE_REPLY.text}”
                </Text>
              )}
            </View>
          ) : null}

          {item.canSendNudge && isChoosingNudge && !hasNudged && !isNudging ? (
            <View style={styles.nudgeChoices}>
              {NUDGE_MESSAGES.map((message) => (
                <AppButton
                  key={message.key}
                  label={message.text}
                  onPress={() => {
                    setIsChoosingNudge(false);
                    onSendNudge(item, message.key);
                  }}
                  size="compact"
                  variant="tonal"
                />
              ))}
              <AppButton
                label="Cancel"
                onPress={() => setIsChoosingNudge(false)}
                size="compact"
                variant="ghost"
              />
            </View>
          ) : item.canSendNudge ? (
            <View style={styles.nudgeRow}>
              <NudgePillButton
                colors={colors}
                hasNudged={hasNudged}
                isNudging={isNudging}
                onPress={() => setIsChoosingNudge(true)}
                person={item.person}
              />
              {!hasNudged ? (
                <Text style={[styles.nudgeHelperText, { color: colors.textSoft }]}>
                  Send a kind word
                </Text>
              ) : item.nudges.hasReply ? (
                <Text style={[styles.nudgeHelperText, { color: colors.success }]}>
                  Replied “{NUDGE_REPLY.text}”
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </GlassSurface>
  );
}

function CopyCodePill({
  colors,
  isCopied,
}: {
  colors: AppColors;
  isCopied: boolean;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const morphScale = useSharedValue(1);
  const prevCopiedRef = useRef(isCopied);

  useEffect(() => {
    return () => cancelAnimation(morphScale);
  }, [morphScale]);

  useEffect(() => {
    if (isCopied && !prevCopiedRef.current) {
      prevCopiedRef.current = true;
      if (!reduceMotion) {
        morphScale.set(0.86);
        morphScale.set(withSpring(1, checklistSpring));
      }
    } else if (!isCopied) {
      prevCopiedRef.current = false;
    }
  }, [isCopied, morphScale, reduceMotion]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: morphScale.get() }],
  }));

  return (
    <Animated.View
      style={[
        styles.copyPill,
        {
          backgroundColor: isCopied ? colors.successSurface : colors.elevated,
          borderColor: isCopied ? withAlpha(colors.success, '55') : colors.line,
        },
        animStyle,
      ]}>
      <Ionicons
        color={isCopied ? colors.success : colors.textSoft}
        name={isCopied ? 'checkmark' : 'copy-outline'}
        size={14}
      />
      <Text
        style={[
          styles.copyPillLabel,
          { color: isCopied ? colors.success : colors.text },
        ]}>
        {isCopied ? 'Copied ✓' : 'Copy'}
      </Text>
    </Animated.View>
  );
}

function CircleInvitePass({
  circle,
  colors,
  isCopied,
  isDark,
  onCopy,
  onManage,
  onShare,
}: {
  circle: SocialCircleSummary;
  colors: AppColors;
  isCopied: boolean;
  isDark: boolean;
  onCopy: () => void;
  onManage: () => void;
  onShare: () => void;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const codePressScale = useSharedValue(1);

  const codePressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: codePressScale.get() }],
  }));

  return (
    <FlowPanel style={styles.invitePassCard}>
      <LinearGradient
        colors={[
          withAlpha(colors.glow, isDark ? '18' : '22'),
          'rgba(0, 0, 0, 0)',
        ]}
        end={{ x: 0.9, y: 0.9 }}
        pointerEvents="none"
        start={{ x: 0.1, y: 0 }}
        style={StyleSheet.absoluteFillObject}
      />

      <View style={styles.circleHeader}>
        <View
          style={[
            styles.circleAvatar,
            {
              backgroundColor: colors.primarySurface,
              borderColor: withAlpha(colors.primary, '38'),
            },
          ]}>
          <Text style={[styles.circleAvatarMonogram, { color: colors.primary }]}>
            {getInitials(circle.name)}
          </Text>
        </View>
        <View style={styles.circleCopy}>
          <Text numberOfLines={1} style={[styles.circleTitle, { color: colors.text }]}>
            {circle.name}
          </Text>
          <Text numberOfLines={1} style={[styles.circleDescription, { color: colors.textSoft }]}>
            {formatMemberCount(circle.memberCount)}
            {circle.notificationsEnabled ? '' : ' · Muted'}
            {circle.description ? ` · ${circle.description}` : ''}
          </Text>
        </View>
        <StatusPill label={circle.myRole === 'owner' ? 'Owner' : 'Member'} tone="default" />
      </View>

      {/* Ticket perforation seam */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.ticketSeam}>
        <View
          style={[
            styles.ticketNotchLeft,
            { backgroundColor: colors.canvas, borderColor: colors.border },
          ]}
        />
        <View style={[styles.ticketDashedLine, { borderColor: colors.border }]} />
        <View
          style={[
            styles.ticketNotchRight,
            { backgroundColor: colors.canvas, borderColor: colors.border },
          ]}
        />
      </View>

      {/* One-tap Invite Code Pass */}
      <AnimatedPressable
        accessibilityLabel={
          isCopied
            ? `Invite code copied for ${circle.name}`
            : `Copy invite code ${circle.inviteCode} for ${circle.name}`
        }
        accessibilityRole="button"
        onPress={onCopy}
        onPressIn={() => {
          if (!reduceMotion) {
            codePressScale.set(withTiming(0.985, pressInTiming));
          }
        }}
        onPressOut={() => {
          if (!reduceMotion) {
            codePressScale.set(withTiming(1, settleTiming));
          }
        }}
        style={[
          styles.inviteCodeStrip,
          {
            backgroundColor: isCopied
              ? withAlpha(colors.successSurface, '85')
              : colors.panelMuted,
            borderColor: isCopied ? withAlpha(colors.success, '55') : colors.line,
          },
          codePressStyle,
        ]}>
        <View style={styles.inviteCodeCopy}>
          <Text style={[styles.inviteCodeEyebrow, { color: colors.textSoft }]}>INVITE PASS</Text>
          <Text
            numberOfLines={1}
            selectable
            style={[styles.inviteCodeValue, { color: colors.text }]}>
            {circle.inviteCode.toUpperCase()}
          </Text>
        </View>
        <CopyCodePill colors={colors} isCopied={isCopied} />
      </AnimatedPressable>

      <AppButton
        icon="share-outline"
        label="Share invite"
        onPress={onShare}
        size="compact"
        style={styles.shareInviteButton}
      />
      <AppButton
        icon="people-outline"
        label="Members and settings"
        onPress={onManage}
        size="compact"
        variant="ghost"
      />
    </FlowPanel>
  );
}

function CircleStoryGate({
  colors,
  eyebrow,
  isDark,
  onPrimaryAction,
  onSecondaryAction,
  primaryActionLabel,
  primaryIcon,
  secondaryActionLabel,
  secondaryIcon,
  subtitle,
  title,
}: {
  colors: AppColors;
  eyebrow: string;
  isDark: boolean;
  onPrimaryAction: () => void;
  onSecondaryAction?: () => void;
  primaryActionLabel: string;
  primaryIcon: keyof typeof Ionicons.glyphMap;
  secondaryActionLabel?: string;
  secondaryIcon?: keyof typeof Ionicons.glyphMap;
  subtitle: string;
  title: string;
}) {
  const samplePresence: {
    initials: string;
    name: string;
    state: 'cleared' | 'nudge';
  }[] = [
    { initials: 'MK', name: 'Maya', state: 'cleared' },
    { initials: 'JL', name: 'Jordan', state: 'cleared' },
    { initials: 'SR', name: 'Sam', state: 'nudge' },
  ];

  return (
    <CircleReveal delayMs={0}>
      <FlowPanel style={styles.storyCard} tone="primary">
        <LinearGradient
          colors={[
            withAlpha(colors.glow, isDark ? '28' : '32'),
            withAlpha(colors.primary, isDark ? '12' : '0B'),
            'rgba(0, 0, 0, 0)',
          ]}
          end={{ x: 0.9, y: 1 }}
          pointerEvents="none"
          start={{ x: 0.1, y: 0 }}
          style={StyleSheet.absoluteFillObject}
        />

        <Text style={[styles.storyEyebrow, { color: colors.primary }]}>{eyebrow}</Text>
        <Text style={[styles.storyTitle, { color: colors.text }]}>{title}</Text>
        <Text style={[styles.storySubtitle, { color: colors.textSoft }]}>{subtitle}</Text>

        {/* Illustrative miniature Circle Pulse preview */}
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.storyPreviewBox,
            {
              backgroundColor: withAlpha(colors.elevated, isDark ? 'C8' : 'E8'),
              borderColor: colors.line,
            },
          ]}>
          <View style={styles.storyPreviewHeader}>
            <Text style={[styles.storyPreviewKicker, { color: colors.textSoft }]}>
              MORNING CREW · 2 CLEARED · 1 TO NUDGE
            </Text>
          </View>
          <View style={styles.storyPreviewRings}>
            {samplePresence.map((person) => {
              const isCleared = person.state === 'cleared';
              const accent = isCleared ? colors.success : colors.danger;
              const surface = isCleared ? colors.successSurface : colors.dangerSurface;

              return (
                <View
                  key={person.initials}
                  style={[
                    styles.storyMiniChip,
                    {
                      backgroundColor: surface,
                      borderColor: withAlpha(accent, '42'),
                    },
                  ]}>
                  <View style={[styles.storyMiniRing, { borderColor: accent }]}>
                    <Text style={[styles.storyMiniInitials, { color: accent }]}>
                      {person.initials}
                    </Text>
                  </View>
                  <Text style={[styles.storyMiniName, { color: colors.text }]}>{person.name}</Text>
                  <Ionicons
                    color={accent}
                    name={isCleared ? 'checkmark-circle' : 'paper-plane'}
                    size={12}
                  />
                </View>
              );
            })}
          </View>
        </View>

        <View style={styles.storyActions}>
          <AppButton icon={primaryIcon} label={primaryActionLabel} onPress={onPrimaryAction} />
          {secondaryActionLabel && onSecondaryAction ? (
            <AppButton
              icon={secondaryIcon}
              label={secondaryActionLabel}
              onPress={onSecondaryAction}
              variant="secondary"
            />
          ) : null}
        </View>
      </FlowPanel>
    </CircleReveal>
  );
}

function ActivityFilterChip({
  label,
  onPress,
  selected,
}: {
  label: string;
  onPress: () => void;
  selected: boolean;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.activityFilterChip,
        {
          backgroundColor: selected ? colors.text : colors.panelMuted,
          borderColor: selected ? colors.text : colors.line,
        },
        pressed && styles.pressed,
      ]}>
      <Text
        numberOfLines={1}
        style={[
          styles.activityFilterLabel,
          { color: selected ? colors.elevated : colors.textSoft },
        ]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.lg,
    paddingBottom: Spacing.xl,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xs,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
  screenSection: {
    gap: Spacing.md,
  },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xs,
  },
  sectionTitle: {
    fontFamily: Fonts.rounded,
    fontSize: 16,
    fontWeight: '800',
    lineHeight: 21,
  },
  sectionHeaderActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  sectionCount: {
    ...TextPresets.body,
    ...ClockType,
    fontSize: 12,
    lineHeight: 16,
  },
  activityFilters: {
    gap: Spacing.sm,
    paddingHorizontal: Spacing.xs,
  },
  activityFilterChip: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: Spacing.md,
  },
  activityFilterLabel: {
    ...TextPresets.label,
    fontSize: 12,
    lineHeight: 16,
    maxWidth: 150,
  },
  // Circle Pulse Hero Strip
  pulseCard: {
    borderRadius: Radius.xl,
    gap: Spacing.md,
    overflow: 'hidden',
    padding: Spacing.xl,
  },
  pulseHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
  },
  pulseTitleWrap: {
    flex: 1,
    gap: 3,
    minWidth: 0,
  },
  pulseEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 11,
    lineHeight: 14,
  },
  pulseTitle: {
    fontFamily: Fonts.serif,
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.45,
    lineHeight: 29,
  },
  pulseStatusPill: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pulseStatusText: {
    ...TextPresets.eyebrow,
    ...ClockType,
    fontSize: 11,
    lineHeight: 14,
  },
  pulseDotStage: {
    alignItems: 'center',
    height: 8,
    justifyContent: 'center',
    width: 8,
  },
  pulseDotHalo: {
    borderRadius: Radius.pill,
    height: 6,
    position: 'absolute',
    width: 6,
  },
  pulseDotCore: {
    borderRadius: Radius.pill,
    height: 6,
    width: 6,
  },
  pulseMetricsRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  pulseSummaryLine: {
    flex: 1,
  },
  pulseMetricNumber: {
    ...ClockType,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
    lineHeight: 24,
  },
  pulseMetricLabel: {
    ...TextPresets.body,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  pulseMetricDot: {
    ...TextPresets.body,
    fontSize: 13,
    fontWeight: '700',
  },
  pulseRateReadout: {
    ...ClockType,
    fontSize: 14,
    fontWeight: '800',
    lineHeight: 18,
  },
  pulseTrack: {
    borderRadius: Radius.pill,
    height: 7,
    overflow: 'hidden',
    width: '100%',
  },
  pulseFill: {
    borderRadius: Radius.pill,
    height: '100%',
    overflow: 'hidden',
    width: '100%',
  },
  presenceSection: {
    marginHorizontal: -Spacing.xs,
  },
  presenceRow: {
    gap: Spacing.sm,
    paddingHorizontal: Spacing.xs,
  },
  presenceChip: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingLeft: 5,
    paddingRight: 12,
    paddingVertical: 5,
  },
  presenceRing: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 2,
    height: 32,
    justifyContent: 'center',
    position: 'relative',
    width: 32,
  },
  presenceInitials: {
    fontFamily: Fonts.rounded,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  presenceMiniBadge: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1.5,
    bottom: -3,
    height: 14,
    justifyContent: 'center',
    position: 'absolute',
    right: -3,
    width: 14,
  },
  presenceCopy: {
    gap: 1,
    maxWidth: 88,
  },
  presenceName: {
    ...TextPresets.label,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 15,
  },
  presenceStatus: {
    ...TextPresets.eyebrow,
    fontSize: 9,
    letterSpacing: 0.45,
    lineHeight: 12,
  },
  quietPresenceHint: {
    alignItems: 'center',
    borderRadius: Radius.md,
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
  },
  quietPresenceText: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  // Activity Feed Cards
  activityStack: {
    gap: Spacing.sm,
  },
  activityCard: {
    borderRadius: Radius.lg,
    overflow: 'hidden',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
  },
  missedAccentBar: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    top: 0,
    width: 4,
  },
  activityItem: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  activityItemWithAccent: {
    paddingLeft: 4,
  },
  activityCopy: {
    flex: 1,
    gap: 6,
    minWidth: 0,
  },
  activityTopLine: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  activityTitle: {
    ...TextPresets.label,
    fontSize: 14,
    lineHeight: 19,
  },
  activityPerson: {
    fontWeight: '800',
  },
  activityAction: {
    fontWeight: '500',
  },
  activityCheckpoint: {
    fontWeight: '800',
  },
  activityMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  methodPill: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  methodPillLabel: {
    ...TextPresets.eyebrow,
    ...ClockType,
    fontSize: 10,
    letterSpacing: 0.35,
    lineHeight: 13,
  },
  activityMeta: {
    ...TextPresets.body,
    ...ClockType,
    fontSize: 12,
    lineHeight: 16,
  },
  circleStreakBadge: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    marginTop: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  circleStreakLabel: {
    ...TextPresets.label,
    fontSize: 11,
    fontWeight: '800',
    lineHeight: 14,
  },
  cheerPill: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    minHeight: 26,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  cheerEmoji: {
    fontSize: 12,
    lineHeight: 15,
  },
  cheerLabel: {
    ...TextPresets.label,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    fontWeight: '800',
    lineHeight: 14,
  },
  reactionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
    marginTop: 2,
  },
  nudgeChoices: {
    gap: Spacing.xs,
    marginTop: 2,
  },
  nudgeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: 2,
  },
  nudgeButtonStage: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  nudgeRippleRing: {
    borderRadius: Radius.pill,
    borderWidth: 2,
    bottom: -2,
    left: -2,
    position: 'absolute',
    right: -2,
    top: -2,
  },
  nudgePill: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  nudgePillSending: {
    opacity: 0.8,
  },
  nudgePillLabel: {
    ...TextPresets.label,
    fontSize: 12,
    fontWeight: '800',
    lineHeight: 16,
  },
  nudgeHelperText: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  loadOlderButton: {
    alignSelf: 'center',
    minWidth: 190,
  },
  emptyActivityPanel: {
    alignItems: 'center',
    borderRadius: Radius.lg,
    flexDirection: 'row',
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  emptyActivityIcon: {
    alignItems: 'center',
    borderRadius: Radius.md,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  emptyActivityCopy: {
    flex: 1,
    gap: 2,
  },
  emptyActivityTitle: {
    ...TextPresets.label,
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 19,
  },
  emptyActivityText: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 17,
  },
  // Tactile Invite Pass Card
  circleCards: {
    gap: Spacing.md,
  },
  invitePassCard: {
    borderRadius: Radius.xl,
    gap: Spacing.md,
    overflow: 'hidden',
    padding: Spacing.lg,
  },
  circleHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
  },
  circleAvatar: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  circleAvatarMonogram: {
    fontFamily: Fonts.rounded,
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  circleCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  circleTitle: {
    fontFamily: Fonts.rounded,
    fontSize: 16,
    fontWeight: '800',
    lineHeight: 21,
  },
  circleDescription: {
    ...TextPresets.body,
    ...ClockType,
    fontSize: 12,
    lineHeight: 16,
  },
  ticketSeam: {
    alignItems: 'center',
    flexDirection: 'row',
    height: 16,
    marginHorizontal: -Spacing.lg,
    position: 'relative',
  },
  ticketNotchLeft: {
    borderRadius: Radius.pill,
    borderWidth: 1,
    height: 16,
    marginLeft: -8,
    width: 16,
  },
  ticketDashedLine: {
    borderStyle: 'dashed',
    borderTopWidth: 1,
    flex: 1,
    marginHorizontal: Spacing.xs,
  },
  ticketNotchRight: {
    borderRadius: Radius.pill,
    borderWidth: 1,
    height: 16,
    marginRight: -8,
    width: 16,
  },
  inviteCodeStrip: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
  },
  inviteCodeCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  inviteCodeEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 10,
    letterSpacing: 0.8,
    lineHeight: 13,
  },
  inviteCodeValue: {
    fontFamily: Fonts.mono,
    fontSize: 17,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
    letterSpacing: 1.8,
    lineHeight: 22,
  },
  copyPill: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  copyPillLabel: {
    ...TextPresets.label,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
  },
  shareInviteButton: {
    borderRadius: Radius.md,
    minHeight: 46,
  },
  // Story-Driven Signed-Out / Empty-Circle Gate
  storyCard: {
    borderRadius: Radius.xl,
    gap: Spacing.md,
    overflow: 'hidden',
    padding: Spacing.xl,
  },
  storyEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 11,
    lineHeight: 14,
  },
  storyTitle: {
    fontFamily: Fonts.serif,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: -0.6,
    lineHeight: 34,
  },
  storySubtitle: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 21,
  },
  storyPreviewBox: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    gap: Spacing.sm,
    marginVertical: Spacing.xs,
    padding: Spacing.md,
  },
  storyPreviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  storyPreviewKicker: {
    ...TextPresets.eyebrow,
    ...ClockType,
    fontSize: 10,
    letterSpacing: 0.55,
    lineHeight: 13,
  },
  storyPreviewRings: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  storyMiniChip: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingLeft: 4,
    paddingRight: 9,
    paddingVertical: 4,
  },
  storyMiniRing: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1.5,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  storyMiniInitials: {
    fontFamily: Fonts.rounded,
    fontSize: 9,
    fontWeight: '800',
  },
  storyMiniName: {
    ...TextPresets.label,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 15,
  },
  storyActions: {
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  // Reanimated 4 Create / Join Sheet
  sheetOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  sheetStack: {
    alignSelf: 'center',
    maxHeight: '94%',
    maxWidth: 600,
    width: '100%',
  },
  sheet: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    flexShrink: 1,
    marginBottom: Spacing.sm,
    marginHorizontal: Spacing.sm,
    overflow: 'hidden',
  },
  sheetContent: {
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
  },
  sheetHandle: {
    alignSelf: 'center',
    borderRadius: Radius.pill,
    height: 4,
    opacity: 0.55,
    width: 38,
  },
  sheetHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
  },
  sheetTitleWrap: {
    flex: 1,
    gap: 3,
    minWidth: 0,
  },
  sheetTitle: {
    fontFamily: Fonts.serif,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.35,
    lineHeight: 27,
  },
  sheetSubtitle: {
    ...TextPresets.body,
    fontSize: 13,
    lineHeight: 18,
  },
  sheetCloseButton: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  sheetModePicker: {
    borderRadius: Radius.md,
    flexDirection: 'row',
    gap: 4,
    padding: 4,
  },
  sheetModeButton: {
    alignItems: 'center',
    borderRadius: Radius.sm,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 38,
  },
  sheetModeLabel: {
    ...TextPresets.label,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 17,
  },
  sheetForm: {
    gap: Spacing.md,
  },
  pasteRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs,
    justifyContent: 'flex-end',
  },
  pasteHint: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  sheetInput: {
    borderRadius: Radius.sm,
    fontSize: 14,
    minHeight: 46,
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
  },
  sheetMultilineInput: {
    minHeight: 82,
  },
  sheetButton: {
    borderRadius: Radius.md,
    minHeight: 48,
  },
});
