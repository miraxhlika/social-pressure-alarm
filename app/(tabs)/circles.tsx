import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  GestureResponderEvent,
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
  type TextInputInstance,
  type TextInstance,
} from 'react-native';
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { PersonSheet, PersonSheetOpener, PersonSheetTarget } from '@/components/person-sheet';
import { OutcomePreview } from '@/components/ui/outcome-preview';
import { getInitials, CircleSeat, CircleTable, PersonDisc, SeatStatus } from '@/components/ui/circle-table';
import { AppButton } from '@/components/ui/app-button';
import { AppIconButton } from '@/components/ui/app-icon-button';
import { AppInput } from '@/components/ui/app-input';
import { AppScreen } from '@/components/ui/app-screen';
import { FlowPanel, FlowTopBar } from '@/components/ui/flow-primitives';
import { GlassMaterial } from '@/components/ui/glass-surface';
import { LoadingBlock } from '@/components/ui/loading-block';
import { SkeletonRefreshPill } from '@/components/ui/skeleton';
import { StateCard } from '@/components/ui/state-card';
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
  Fonts,
  Radius,
  Spacing,
  TabularType,
  TextPresets,
  getAppColors,
  Gutter,
} from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { trackAnalyticsEvent } from '@/lib/analytics';
import { haptics } from '@/lib/haptics';
import { formatDoneLate } from '@/lib/late-log-plan';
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
  createEmptyReactionSummary,
  formatCircleDays,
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
import { PersonOutcome, describePersonOutcome, getCircleRunner, getServerMessage } from '@/lib/social/safety-plan';
import { CircleInvitePreview, SocialCircleSummary, SocialFeedItem } from '@/lib/social/types';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { useSocialSession } from '@/providers/social-session-provider';
import { CompletionMethod, QueuedAlarmEvent } from '@/types/alarm';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

function getErrorMessage(error: unknown, fallback: string) {
  return getServerMessage(error) ?? (error instanceof Error ? error.message : fallback);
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
  /** Only on a miss. */
  doneLateAt?: string;
  person: string;
  handle: string;
  checkpointLabel: string;
  scheduledFor?: string;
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
      handle: '',
      checkpointLabel: event.alarmLabel,
      scheduledFor: event.scheduledFor,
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
      doneLateAt: item.outcome === 'missed' ? item.sharePayload.doneLateAt : undefined,
      person: item.isOwnEvent ? 'You' : item.actorDisplayName,
      handle: item.actorHandle,
      checkpointLabel: item.alarmLabel,
      scheduledFor: item.scheduledFor,
      resolvedAt: item.resolvedAt,
      // Nothing to nudge about once it is done. A nudge already sent stays, with its reply.
      canSendNudge:
        item.outcome === 'missed' &&
        !item.isOwnEvent &&
        (!item.sharePayload.doneLateAt || item.nudges.viewerHasNudged),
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
  const [createdCircleId, setCreatedCircleId] = useState<string | null>(null);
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
  const { reduceMotion } = useMaterialPreferences();
  const insets = useSafeAreaInsets();
  const { alert } = useAppDialog();
  const [personTarget, setPersonTarget] = useState<PersonSheetTarget | null>(null);
  const personOpenerRef = useRef<PersonSheetOpener | null>(null);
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

    if (invite && !isInviteCode(invite.code)) {
      setInvitePreview(null);
    } else if (invite && configured) {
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
    setInviteCode('');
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
      void loadCircles();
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

  const sheetOpener = useRef<GestureResponderEvent['currentTarget'] | null>(null);
  const sheetHeading = useRef<TextInstance>(null);
  const inviteField = useRef<TextInputInstance>(null);
  const openCircleSheet = useCallback(
    (event: GestureResponderEvent, initialMode?: 'create' | 'join') => {
      sheetOpener.current = event.currentTarget;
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
      setJoinedCircle(null);
      setCreatedCircleId(createdCircle.id);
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
    await trackAnalyticsEvent('invite_accepted', {});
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
        title: 'Couldn’t join',
        description: getErrorMessage(error, 'The invite could not be used right now.'),
        tone: 'warning',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleJoinCircle = async () => {
    const normalizedInviteCode = extractCircleInviteCode(inviteCode).trim();

    if (!normalizedInviteCode) {
      inviteField.current?.focus();
      setSheetError('Paste the invite link or code you received.');
      haptics.warning();
      return;
    }

    if (!isInviteCode(normalizedInviteCode)) {
      inviteField.current?.focus();
      setSheetError('Use the 12-character code (0–9 and A–F) or paste the full invite link.');
      haptics.warning();
      return;
    }

    // Joining needs an account, so keep the code and show the invite with "Sign in to join".
    if (!user) {
      const nextInvite = { code: normalizedInviteCode };
      haptics.selection();
      setInvitePreview(undefined);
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
      const result = await Share.share({
        title: `Join ${circle.name} on Checkpoint Alarm`,
        message: `Join my "${circle.name}" circle on Checkpoint Alarm so we actually follow through:\n${inviteUrl}\n\nInvite code: ${circle.inviteCode}`,
      });
      // Closing the share sheet without sending keeps the new circle's card.
      if (result.action !== Share.dismissedAction) {
        setCreatedCircleId((currentId) => (currentId === circle.id ? null : currentId));
      }
      await trackAnalyticsEvent('invite_sent', {});
    } catch (error) {
      void alert({
        title: 'Couldn’t share the invite',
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
        title: 'Couldn’t copy',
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
        title: 'Couldn’t send that',
        description: getErrorMessage(error, 'The nudge could not be sent right now.'),
        tone: 'warning',
      });
    } finally {
      setNudgingEventId(null);
    }
  };

  const handleOpenPerson = (item: CircleActivityItem, opener: PersonSheetOpener) => {
    haptics.selection();
    personOpenerRef.current = opener;
    setPersonTarget({
      id: item.actorId,
      displayName: item.person,
      handle: item.handle,
      circleId: item.circleId,
      circleName: item.circleName,
      circleRunner: getCircleRunner(circles.find((circle) => circle.id === item.circleId), item.actorId),
      alarmEventId: item.id,
    });
  };

  // The server has already hidden them, so this only catches the screen up.
  const handlePersonDone = (outcome: PersonOutcome, person: PersonSheetTarget) => {
    setActivityItems((currentItems) =>
      currentItems.filter(
        (item) => item.actorId !== person.id || (outcome === 'removed' && item.circleId !== person.circleId)
      )
    );
    flashStatusFeedback(describePersonOutcome(person.displayName, outcome));
    void loadCircles({ force: true });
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
        title: 'Couldn’t send that',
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
        title: 'Older activity didn’t load',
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

  const circleDays = useMemo(() => {
    const oldestItem = activityItems.filter((item) => !item.isPending).at(-1);
    return formatCircleDays(filteredActivityItems, new Date(), hasOlderActivity ? oldestItem?.resolvedAt : undefined);
  }, [activityItems, filteredActivityItems, hasOlderActivity]);

  const pulseScopeTitle = activeCircle
    ? `Today in ${activeCircle.name}`
    : 'Today in your circles';
  const pulseMemberCount = activeCircle
    ? activeCircle.memberCount
    : circles.reduce((sum, circle) => sum + circle.memberCount, 0);

  const displayedActivityItems = filteredActivityItems.slice(0, visibleActivityLimit);
  const canLoadOlderActivity =
    filteredActivityItems.length > visibleActivityLimit || hasOlderActivity;
  const mayHaveCircles = Boolean(
    user &&
      (circles.length > 0 ||
        isProfileLoading ||
        isProfileUnavailable ||
        loadError ||
        (isProfileComplete && !hasLoadedCircles))
  );
  // Looked up, so the card goes away if the circle does.
  const createdCircle = circles.find((circle) => circle.id === createdCircleId);
  const showTopAddAction = Boolean(configured && !isLoading && user && isProfileComplete);

  return (
    <>
      <AppScreen hasDock contentStyle={styles.screenContent}
      scrollProps={{ accessibilityElementsHidden: isCircleSheetMounted,
        importantForAccessibility: isCircleSheetMounted ? 'no-hide-descendants' : 'auto' }}>
      <FlowTopBar
        onRightPress={showTopAddAction ? openCircleSheet : undefined}
        rightAccessibilityLabel={showTopAddAction ? 'Create or join a circle' : undefined}
        rightIcon={showTopAddAction ? 'add' : undefined}
        rightTone="primary"
        statusMessage={statusFeedback}
        subtitle={mayHaveCircles ? undefined : 'Two to four people you trust.'}
        title="Circles"
      />

      {!configured ? (
        <StateCard
          actionLabel="Go to Today"
          description="They aren’t available in this version. Everything else works without them."
          onAction={() => router.push('/')}
          title="No circles here yet"
        />
      ) : isLoading ? (
        <LoadingBlock
          description="Getting your circles."
          layout="list"
          title="Loading circles"
        />
      ) : !user && invite ? (
        <CircleInviteCard
          actionLabel="Sign in to join"
          onAction={() => router.push('/sync')}
          onDismiss={dismissInvite}
          onEdit={(event) => { setInviteCode(invite.code); openCircleSheet(event, 'join'); }}
          preview={invitePreview}
        />
      ) : !user ? (
        <CircleStoryGate
          colors={colors}
          primaryActionLabel="Sign in to start a circle"
          onPrimaryAction={() => router.push('/sync')}
          onSecondaryAction={(event) => openCircleSheet(event, 'join')}
          secondaryActionLabel="Join with a code"
          subtitle="Everyone sees the check-ins you choose to share. When someone misses one, you can send them a kind word."
          title="A few people you trust, round the same day."
        />
      ) : isProfileLoading ? (
        <LoadingBlock
          description="Getting your circles."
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
          title="Can’t reach your circles"
          tone="danger"
        />
      ) : !isProfileComplete ? (
        <StateCard
          actionLabel="Complete profile"
          description={
            invite
              ? 'Choose a display name and handle, then come back here to accept your invite.'
              : 'Choose a display name and handle, so people know who you are.'
          }
          onAction={() => router.push('/account')}
          title="Finish your profile"
        />
      ) : (
        <>
          {invite ? (
            <CircleInviteCard
              actionLabel="Join circle"
              busy={isSubmitting}
              onAction={() => {
                void handleAcceptInvite();
              }}
              onDismiss={dismissInvite}
                  onEdit={(event) => { setInviteCode(invite.code); openCircleSheet(event, 'join'); }}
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

          {createdCircle && !joinedCircle ? (
            <StateCard
              actionLabel="Share invite"
              description={`Invite someone you trust to ${createdCircle.name}. They join with your link or code.`}
              onAction={() => {
                void handleShareCircle(createdCircle);
              }}
              title="Your circle is ready"
              tone="primary">
              <AppButton
                label="Not now"
                onPress={() => setCreatedCircleId(null)}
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
              title="Circles didn’t refresh"
              tone="danger"
            />
          ) : null}

          {!loadError && !hasLoadedCircles && isRefreshing ? (
            <LoadingBlock
              description="Getting your circles."
              layout="list"
              title="Loading circles"
            />
          ) : null}

          {!loadError && hasLoadedCircles && circles.length === 0 && !invite ? (
            <CircleStoryGate
              colors={colors}
              onPrimaryAction={(event) => openCircleSheet(event, 'create')}
              onSecondaryAction={(event) => openCircleSheet(event, 'join')}
              primaryActionLabel="Create a circle"
              secondaryActionLabel="Join with invite code"
              subtitle="Start one and invite people, or join a friend’s with their code. You choose what each checkpoint shares."
              title="A few people you trust, round the same day."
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
                  circleDays={circleDays}
                  clearedToday={pulseSummary.clearedToday}
                  colors={colors}
                  isRefreshing={isRefreshing}
                  memberCount={pulseMemberCount}
                  missedToday={pulseSummary.missedToday}
                  nudgeableToday={pulseSummary.nudgeableToday}
                  participants={pulseSummary.participants}
                  title={pulseScopeTitle}
                />
              </CircleReveal>

              <CircleReveal delayMs={0} style={styles.screenSection}>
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
                    description="Getting the latest."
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
                          isNudging={nudgingEventId === item.id}
                          item={item}
                          key={item.id}
                          onOpenPerson={handleOpenPerson}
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
                        busy={isLoadingOlderActivity}
                        busyLabel="Loading older activity"
                        label="Load older activity"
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
                  <View style={[styles.emptyActivityPanel, { borderTopColor: colors.line }]}>
                    <View style={styles.emptyActivityCopy}>
                      <Text style={[styles.emptyActivityTitle, { color: colors.text }]}>
                        {activityItems.length > 0
                          ? 'Quiet in this circle'
                          : 'No check-ins yet'}
                      </Text>
                      <Text style={[styles.emptyActivityText, { color: colors.textSoft }]}>
                        {activityItems.length > 0
                          ? 'Nothing shared here recently.'
                          : 'Check-ins people choose to share show up here.'}
                      </Text>
                    </View>
                    {canLoadOlderActivity ? (
                      <AppButton
                        busy={isLoadingOlderActivity}
                        busyLabel="Loading older activity"
                        label="Look further back"
                        onPress={() => {
                          void handleLoadOlderActivity();
                        }}
                        size="compact"
                        variant="ghost"
                      />
                    ) : null}
                  </View>
                )}
              </CircleReveal>

              <CircleReveal delayMs={0} style={styles.screenSection}>
                <View style={styles.sectionHeader}>
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>
                    {circles.length === 1 ? 'Your circle' : 'Your circles'}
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

      </AppScreen>
      <Modal
        onShow={() => {
          if (sheetHeading.current) AccessibilityInfo.sendAccessibilityEvent(sheetHeading.current, 'focus');
        }}
        onDismiss={() => {
          const opener = sheetOpener.current;
          sheetOpener.current = null;
          if (opener && typeof opener !== 'number' && !isSheetVisibleRef.current) AccessibilityInfo.sendAccessibilityEvent(opener, 'focus');
        }}
        animationType="none"
        onRequestClose={closeCircleSheet}
        statusBarTranslucent
        transparent
        visible={isCircleSheetMounted}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.sheetOverlay}>
          <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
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

          <Animated.View accessibilityViewIsModal onAccessibilityEscape={closeCircleSheet} style={[styles.sheetStack, sheetContainerStyle]}>
            <View style={styles.sheet}>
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
                    <Text ref={sheetHeading} accessibilityRole="header" style={[styles.sheetTitle, { color: colors.text }]}>
                      {circleSheetMode === 'create' ? 'Start a circle' : 'Join a circle'}
                    </Text>
                    <Text style={[styles.sheetSubtitle, { color: colors.textSoft }]}>
                      {circleSheetMode === 'create'
                        ? 'Keep it small: two to four people you trust.'
                        : 'Paste the link or code you were sent.'}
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
                      { backgroundColor: colors.primarySurface },
                      pressed ? styles.pressed : null,
                    ]}>
                    <Ionicons color={colors.text} name="close" size={20} />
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
                      label="Circle name"
                      onChangeText={(value) => {
                        setSheetError('');
                        setCircleName(value);
                      }}
                      placeholder="Morning crew"
                      value={circleName}
                    />
                    <AppInput
                      inputStyle={styles.sheetMultilineInput}
                      label="What is it for?"
                      multiline
                      onChangeText={setCircleDescription}
                      placeholder="Optional — e.g. 6:30am desk scan before coffee"
                      value={circleDescription}
                    />
                    <AppButton
                      busy={isSubmitting}
                      busyLabel="Creating circle"
                      label="Create circle"
                      onPress={handleCreateCircle}
                    />
                  </View>
                ) : (
                  <View style={styles.sheetForm}>
                    <AppInput
                      autoCapitalize="none"
                      autoCorrect={false}
                      error={sheetError || undefined}
                      ref={inviteField}
                      accessibilityLabel={sheetError ? `Invite link or code. ${sheetError}` : undefined}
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
                      busy={isSubmitting}
                      busyLabel="Joining"
                      label={user ? 'Join circle' : 'Check code'}
                      onPress={handleJoinCircle}
                    />
                  </View>
                )}
              </ScrollView>
            </View>
          </Animated.View>
        </KeyboardAvoidingView>
      </Modal>
      <PersonSheet
        onClose={() => setPersonTarget(null)}
        onDone={handlePersonDone}
        openerRef={personOpenerRef}
        target={personTarget}
      />
    </>
  );
}

function isInviteCode(code: string) {
  return /^[a-f0-9]{12}$/i.test(code.trim());
}

function CircleInviteCard({
  actionLabel,
  busy,
  onAction,
  onDismiss,
  onEdit,
  preview,
}: {
  actionLabel: string;
  busy?: boolean;
  onAction: () => void;
  onDismiss: () => void;
  onEdit: (event: GestureResponderEvent) => void;
  preview: CircleInvitePreview | null | undefined;
}) {
  return (
    <StateCard
      eyebrow="Circle invite"
      title={preview === null ? 'This invite is unavailable'
        : !preview ? 'Code not verified'
        : preview.inviterName ? `${preview.inviterName} invited you to ${preview.circleName}`
        : `Invitation to ${preview.circleName}`}
      description={preview === null ? 'The code may have expired or been replaced. Check it or ask for a new link.'
        : !preview ? 'You haven’t joined a circle. Membership starts only after the code is accepted.'
        : `${formatMemberCount(preview.memberCount)}. Only the check-ins you choose to share are visible.`}
      tone="primary">
      {preview !== null ? (
        <AppButton busy={busy} busyLabel="Joining"
          label={preview ? actionLabel : actionLabel.startsWith('Sign') ? 'Sign in to verify' : 'Verify and join'}
          onPress={onAction} />
      ) : null}
      <AppButton disabled={busy} label="Edit code" onPress={onEdit} variant="secondary" />
      <AppButton disabled={busy} label="Cancel" onPress={onDismiss} variant="ghost" />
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

function CirclePulseHero({
  circleDays,
  clearedToday,
  colors,
  isRefreshing,
  memberCount,
  missedToday,
  nudgeableToday,
  participants,
  title,
}: {
  circleDays: string | null;
  clearedToday: number;
  colors: AppColors;
  isRefreshing: boolean;
  memberCount: number;
  missedToday: number;
  nudgeableToday: number;
  participants: CircleParticipant[];
  title: string;
}) {
  const detail =
    nudgeableToday > 0
      ? `${missedToday} missed, ${nudgeableToday} to nudge`
      : missedToday > 0
        ? `${missedToday} missed`
        : clearedToday > 0
          ? 'None missed'
          : formatMemberCount(memberCount);

  return (
    <View style={styles.hero}>
      <View>
        <Text accessibilityRole="header" numberOfLines={2} style={[styles.heroTitle, { color: colors.text }]}>
          {title}
        </Text>
        {circleDays ? (
          <Text style={[styles.heroDays, { color: colors.textSoft }]}>None missed on {circleDays}</Text>
        ) : null}
      </View>
      <CircleTable clearedToday={clearedToday} detail={detail} memberCount={memberCount} seats={participants} />
      {participants.length === 0 && !isRefreshing ? (
        <Text style={[styles.heroHint, { color: colors.textSoft }]}>
          Check-ins from your circle will appear here.
        </Text>
      ) : null}
    </View>
  );
}

function NudgePillButton({
  hasNudged,
  isNudging,
  onPress,
  person,
}: {
  hasNudged: boolean;
  isNudging: boolean;
  onPress: () => void;
  person: string;
}) {
  return (
    <AppButton
      accessibilityLabel={
        hasNudged
          ? `Nudged ${person}`
          : isNudging
            ? `Sending nudge to ${person}`
            : `Choose a nudge for ${person}`
      }
      busy={isNudging}
      disabled={hasNudged}
      label={hasNudged ? 'Nudged' : 'Nudge'}
      onPress={onPress}
      size="compact"
      variant={hasNudged ? 'secondary' : 'primary'}
    />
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
      pop.set(cheered ? 0.96 : 1.06);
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
          ? { backgroundColor: colors.primary }
          : { backgroundColor: colors.card },
        animatedStyle,
      ]}>
      <Text style={styles.cheerEmoji}>{reaction.emoji}</Text>
      <Text style={[styles.cheerLabel, { color: cheered ? colors.primaryText : colors.text }]}>
        {label}
      </Text>
    </AnimatedPressable>
  );
}

function CircleActivityCard({
  colors,
  hasNudged,
  isNudging,
  isReplying,
  item,
  onOpenPerson,
  onReplyToNudge,
  onSendNudge,
  onToggleCheer,
  showCircleName,
}: {
  colors: AppColors;
  hasNudged: boolean;
  isNudging: boolean;
  isReplying: boolean;
  item: CircleActivityItem;
  onOpenPerson: (item: CircleActivityItem, opener: PersonSheetOpener) => void;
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
  const status: SeatStatus = !isMissed
    ? 'cleared'
    : hasNudged
      ? 'nudged'
      : item.canSendNudge
        ? 'nudgeable'
        : 'missed';

  return (
    <View style={[styles.activityRow, { borderTopColor: colors.line }]}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants">
        <PersonDisc initials={getInitials(item.person)} size={44} status={status} />
      </View>

        <View style={styles.activityCopy}>
          <View style={styles.activityTopLine}>
            <Text style={styles.activityTitle}>
              <Text
                style={[
                  styles.activityPerson,
                  { color: colors.text },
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
            {item.isOwnEvent || item.isPending ? null : (
              <AppIconButton
                accessibilityLabel={`More options for ${item.person}`}
                icon="ellipsis-horizontal"
                onPress={(event) => onOpenPerson(item, event.currentTarget)}
                style={styles.activityMore}
                variant="ghost"
              />
            )}
          </View>

          {item.doneLateAt ? (
            <Text style={[styles.activityMeta, { color: colors.textSoft }]}>{formatDoneLate(item.doneLateAt)}</Text>
          ) : null}

          <Text style={[styles.activityMeta, { color: colors.textSoft }]}>
            {formatActivityTime(item.resolvedAt)}
            {showCircleName ? ` · ${item.circleName}` : ''}
            {item.isPending ? ' · Syncing' : ''}
          </Text>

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
                  busy={isReplying}
                  busyLabel="Sending reply"
                  label={`Reply “${NUDGE_REPLY.text}”`}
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
        morphScale.set(0.95);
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
        {isCopied ? 'Copied' : 'Copy'}
      </Text>
    </Animated.View>
  );
}

function CircleInvitePass({
  circle,
  colors,
  isCopied,
  onCopy,
  onManage,
  onShare,
}: {
  circle: SocialCircleSummary;
  colors: AppColors;
  isCopied: boolean;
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

      <View style={styles.circleHeader}>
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
        <Text style={[styles.circleDescription, { color: colors.textSoft }]}>
          {circle.myRole === 'owner' ? 'Owner' : 'Member'}
        </Text>
      </View>

      {/* The perforation: the code below is the part you hand over. */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.ticketSeam}>
        <View
          style={[
            styles.ticketNotchLeft,
            { backgroundColor: colors.canvas },
          ]}
        />
        <View style={[styles.ticketDashedLine, { borderColor: colors.track }]} />
        <View
          style={[
            styles.ticketNotchRight,
            { backgroundColor: colors.canvas },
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
          codePressStyle,
        ]}>
        <View style={styles.inviteCodeCopy}>
          <Text style={[styles.inviteCodeEyebrow, { color: colors.textSoft }]}>Invite code</Text>
          <Text
            numberOfLines={1}
            selectable
            style={[styles.inviteCodeValue, { color: colors.text }]}>
            {circle.inviteCode.toUpperCase().replace(/(.{4})(?=.)/g, '$1 ')}
          </Text>
        </View>
        <CopyCodePill colors={colors} isCopied={isCopied} />
      </AnimatedPressable>

      <AppButton
        label="Share invite"
        onPress={onShare}
        size="compact"
      />
      <AppButton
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
  onPrimaryAction,
  onSecondaryAction,
  primaryActionLabel,
  secondaryActionLabel,
  subtitle,
  title,
}: {
  colors: AppColors;
  onPrimaryAction: (event: GestureResponderEvent) => void;
  onSecondaryAction?: (event: GestureResponderEvent) => void;
  primaryActionLabel: string;
  secondaryActionLabel?: string;
  subtitle: string;
  title: string;
}) {
  const [preview, setPreview] = useState<'private' | 'miss' | null>(null);
  const samplePresence: CircleSeat[] = [
    { displayName: 'Maya', initials: 'MK', key: 'maya', shortName: 'Maya', status: 'cleared' },
    { displayName: 'Jordan', initials: 'JL', key: 'jordan', shortName: 'Jordan', status: 'cleared' },
    { displayName: 'Sam', initials: 'SR', key: 'sam', shortName: 'Sam', status: 'nudgeable' },
  ];

  return (
    <CircleReveal delayMs={0}>
      <View style={styles.storyCard}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <CircleTable clearedToday={2} detail="For example" maxSize={300} memberCount={3} seats={samplePresence} />
        </View>
        <View style={styles.storyCopy}>
          <Text style={[styles.storyTitle, { color: colors.text }]}>{title}</Text>
          <Text style={[styles.storySubtitle, { color: colors.textSoft }]}>{subtitle}</Text>
        </View>

        {preview && (
          <OutcomePreview colors={colors} example names={samplePresence.map(person => person.displayName)} misses={preview === 'miss'} clears={false} />
        )}
        <View style={styles.storyActions}>
          <AppButton label={primaryActionLabel} onPress={onPrimaryAction} />
          {secondaryActionLabel && onSecondaryAction ? (
            <AppButton
              label={secondaryActionLabel}
              onPress={onSecondaryAction}
              variant="secondary"
            />
          ) : null}
          <AppButton
            label={!preview ? 'See what they’d see' : preview === 'private' ? 'See a missed one' : 'Close example'}
            onPress={() => setPreview(!preview ? 'private' : preview === 'private' ? 'miss' : null)}
            size="compact"
            variant="ghost"
          />
        </View>
      </View>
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
      style={({ pressed }) => [styles.activityFilter, pressed && styles.pressed]}>
      <Text
        numberOfLines={1}
        style={[
          styles.activityFilterLabel,
          { color: selected ? colors.text : colors.textSoft, fontWeight: selected ? '600' : '500' },
        ]}>
        {label}
      </Text>
      <View style={[styles.activityFilterIndex, { backgroundColor: selected ? colors.accent : 'transparent' }]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screenContent: {
    gap: Spacing.xl,
    paddingBottom: Spacing.xl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.xs,
  },
  pressed: {
    opacity: 0.6,
  },
  screenSection: {
    gap: Spacing.md,
  },
  sectionHeader: {
    alignItems: 'baseline',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    justifyContent: 'space-between',
  },
  sectionTitle: {
    ...TextPresets.title,
    fontSize: 20,
    lineHeight: 26,
  },
  sectionHeaderActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.xs,
  },
  sectionCount: {
    ...TabularType,
    fontSize: 15,
    lineHeight: 20,
  },
  activityFilters: {
    gap: Spacing.xl,
  },
  activityFilterLabel: {
    ...TextPresets.label,
    fontSize: 16,
    letterSpacing: -0.2,
    lineHeight: 22,
    maxWidth: 180,
  },
  activityFilter: {
    justifyContent: 'center',
    minHeight: 44,
  },
  activityFilterIndex: {
    borderRadius: 1,
    bottom: 2,
    height: 3,
    left: 0,
    position: 'absolute',
    width: 14,
  },
  hero: {
    gap: Spacing.lg,
  },
  heroTitle: {
    ...TextPresets.title,
    fontSize: 20,
    lineHeight: 26,
  },
  heroDays: {
    ...TabularType,
    fontSize: 15,
    lineHeight: 21,
  },
  heroHint: {
    ...TextPresets.body,
    fontSize: 15,
    textAlign: 'center',
  },
  activityStack: {
    gap: 0,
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
    ...TextPresets.body,
    flex: 1,
    fontSize: 17,
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  // A full-size target that lines its dots up with the first line and the edge, and adds no height.
  activityMore: {
    marginBottom: -11,
    marginRight: -12,
    marginTop: -10,
  },
  activityRow: {
    alignItems: 'flex-start',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    paddingVertical: Spacing.lg,
  },
  activityPerson: {
    fontWeight: '600',
  },
  activityAction: {
    fontWeight: '400',
  },
  activityCheckpoint: {
    fontWeight: '500',
  },
  activityMeta: {
    ...TabularType,
    fontSize: 15,
    lineHeight: 20,
  },
  cheerPill: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: Radius.sm,
    flexDirection: 'row',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 11,
  },
  cheerEmoji: {
    fontSize: 15,
    lineHeight: 20,
  },
  cheerLabel: {
    ...TabularType,
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 19,
  },
  reactionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  nudgeChoices: {
    gap: Spacing.xs,
    marginTop: 2,
  },
  nudgeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    marginTop: Spacing.xs,
  },
  nudgeHelperText: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  loadOlderButton: {
    alignSelf: 'center',
    minWidth: 190,
  },
  emptyActivityPanel: {
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: Spacing.sm,
    paddingTop: Spacing.lg,
  },
  emptyActivityCopy: {
    gap: 2,
  },
  emptyActivityTitle: {
    ...TextPresets.label,
    fontSize: 17,
    lineHeight: 22,
  },
  emptyActivityText: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 21,
  },
  circleCards: {
    gap: Spacing.md,
  },
  invitePassCard: {
    borderCurve: 'continuous',
    borderRadius: Radius.lg,
    gap: Spacing.md,
    overflow: 'hidden',
    padding: Gutter,
  },
  circleHeader: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
  },
  circleCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  circleTitle: {
    ...TextPresets.title,
    fontSize: 20,
    lineHeight: 26,
  },
  circleDescription: {
    ...TabularType,
    fontSize: 15,
    lineHeight: 20,
  },
  ticketSeam: {
    alignItems: 'center',
    flexDirection: 'row',
    height: 18,
    marginHorizontal: -Gutter,
  },
  ticketNotchLeft: {
    borderRadius: 9,
    height: 18,
    marginLeft: -9,
    width: 18,
  },
  ticketDashedLine: {
    borderStyle: 'dashed',
    borderTopWidth: 1,
    flex: 1,
    marginHorizontal: Spacing.xs,
  },
  ticketNotchRight: {
    borderRadius: 9,
    height: 18,
    marginRight: -9,
    width: 18,
  },
  inviteCodeStrip: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
    justifyContent: 'space-between',
    minHeight: 52,
  },
  inviteCodeCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  inviteCodeEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 14,
    lineHeight: 19,
  },
  inviteCodeValue: {
    fontFamily: Fonts.mono,
    fontSize: 20,
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
    lineHeight: 27,
  },
  copyPill: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    minHeight: 44,
  },
  copyPillLabel: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
  },
  storyCard: {
    gap: Spacing.sm,
  },
  storyCopy: {
    gap: Spacing.sm,
  },
  storyTitle: {
    ...TextPresets.titleLg,
    fontSize: 28,
    lineHeight: 34,
  },
  storySubtitle: {
    ...TextPresets.body,
    fontSize: 17,
    lineHeight: 24,
  },
  storyActions: {
    gap: Spacing.sm,
    marginTop: Spacing.lg,
  },
  sheetOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetBackdrop: {
    ...StyleSheet.absoluteFill,
  },
  sheetStack: {
    alignSelf: 'center',
    maxHeight: '94%',
    maxWidth: 600,
    width: '100%',
  },
  sheet: {
    borderCurve: 'continuous',
    borderRadius: Radius.xl,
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
    fontFamily: Fonts.sans,
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.35,
    lineHeight: 27,
  },
  sheetSubtitle: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 21,
  },
  sheetCloseButton: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    height: 44,
    justifyContent: 'center',
    width: 44,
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
    flex: 1,
    justifyContent: 'center',
    minHeight: 44,
  },
  sheetModeLabel: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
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
    fontSize: 14,
    lineHeight: 19,
  },
  sheetMultilineInput: {
    minHeight: 82,
  },
});
