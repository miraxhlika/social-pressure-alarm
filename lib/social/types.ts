import type { CircleReactionType, SocialFeedReactionSummary } from '@/lib/social/circle-engagement';
import type { EventNudgeState } from '@/lib/social/nudge-messages';
import type { SocialFeedSharePayload } from '@/lib/social/feed-payload';
import { QueuedAlarmEvent } from '@/types/alarm';

export type { CircleReactionType, SocialFeedReactionSummary };

export type SocialProfile = {
  id: string;
  displayName: string;
  handle: string;
  avatarUrl?: string | null;
  timezone: string;
  allowCircleNotifications: boolean;
  allowMissedAlarmAlerts: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CircleMembershipRole = 'owner' | 'member';

export type SocialCircleSummary = {
  id: string;
  /** Missing right after creating or joining, until the circles are loaded again. */
  ownerId?: string;
  name: string;
  description?: string | null;
  inviteCode: string;
  memberCount: number;
  myRole: CircleMembershipRole;
  notificationsEnabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type UpsertSocialProfileInput = {
  displayName: string;
  handle: string;
  avatarUrl?: string | null;
  timezone: string;
  allowCircleNotifications: boolean;
  allowMissedAlarmAlerts: boolean;
};

export type CreateSocialCircleInput = {
  name: string;
  description?: string;
};

export type SocialFeedItem = {
  id: string;
  alarmId: string;
  alarmLabel: string;
  outcome: 'confirmed' | 'missed';
  resolvedAt: string;
  scheduledFor?: string;
  circleId: string;
  circleName: string;
  actorId: string;
  actorDisplayName: string;
  actorHandle: string;
  isOwnEvent: boolean;
  sharePayload: SocialFeedSharePayload;
  reactions: SocialFeedReactionSummary;
  viewerHasCheered: boolean;
  viewerReactionType?: CircleReactionType;
  nudges: EventNudgeState;
};

export type CircleMember = {
  id: string;
  displayName: string;
  handle: string;
  role: CircleMembershipRole;
  joinedAt: string;
  isMe: boolean;
};

export type CircleInvitePreview = {
  circleName: string;
  /** Null when the link doesn't name a current member. */
  inviterName: string | null;
  memberCount: number;
};

export type SocialQueueSummary = {
  pendingCount: number;
  failedCount: number;
  queuedEvents: QueuedAlarmEvent[];
  lastAttemptAt?: string;
  lastSuccessfulSyncAt?: string;
  latestError?: string;
};

export type SocialRuntimeSnapshot = {
  configured: boolean;
  authenticated: boolean;
  queue: SocialQueueSummary;
};

export type SocialChallengeSummary = {
  id: string;
  title: string;
  description: string;
  progressLabel: string;
  progressRatio: number;
  isCompleted: boolean;
};

export type SocialLeaderboardEntry = {
  userId: string;
  displayName: string;
  handle: string;
  wins: number;
  misses: number;
  completionRate: number;
  bestStreak: number;
  isMe: boolean;
};

export type SocialDashboardInsights = {
  challenges: SocialChallengeSummary[];
  leaderboard: SocialLeaderboardEntry[];
};
