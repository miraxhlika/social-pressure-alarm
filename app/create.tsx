import { OptionCards, type OptionCardItem } from '@/components/ui/option-cards';
import { CircleOutcomeChoices } from '@/components/ui/outcome-preview';
import { useProofReadiness } from '@/hooks/use-proof-readiness';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeyboardVisible } from '@/hooks/use-keyboard-visible';
import { getExactAlarmAccessState, openExactAlarmSettingsAsync } from '@/lib/exact-alarm-access';
import { useMaterialPreferences } from '@/providers/material-preferences';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid, DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { usePreventRemove } from 'expo-router/react-navigation';
import { BarcodeScanningResult, useCameraPermissions } from 'expo-camera';
import { type Href, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { createContext, type ReactNode, type RefObject, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  AppState,
  BackHandler,
  useWindowDimensions,
  I18nManager,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  View,
  ViewStyle,
  type ScrollViewInstance,
  type TextInputInstance,
  type ViewInstance,
} from 'react-native';
import Animated, {
  type AnimatedRef,
  type SharedValue,
  cancelAnimation,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useScrollOffset,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { AlarmAccessNote, AlarmCrowdedNote, AttentionPicker } from '@/components/attention-picker';
import { ProofCodeCamera } from '@/components/proof-code-camera';
import { SoundscapePicker } from '@/components/soundscape-picker';
import { TagLinkStep } from '@/components/tag-link-step';
import { AppButton } from '@/components/ui/app-button';
import { AppIconButton } from '@/components/ui/app-icon-button';
import { AppInput } from '@/components/ui/app-input';
import { AppScreen } from '@/components/ui/app-screen';
import { RollingClock } from '@/components/ui/clock-text';
import { TimeGlyph } from '@/components/ui/day-dial';
import { MadeCodeImage } from '@/components/ui/made-code-image';
import { Plot } from '@/components/ui/plot';
import { StatusPill } from '@/components/ui/status-pill';
import { DateTimeSheet } from '@/components/ui/date-time-sheet';
import {
  FlowFooterButton,
  FlowListRow,
  FlowPanel,
  FlowSectionLabel,
  FlowTopBar,
} from '@/components/ui/flow-primitives';
import { SkeletonTextStack } from '@/components/ui/skeleton';
import { disclosureTiming } from '@/constants/motion';
import { Fonts, Radius, Spacing, TabularType, TextPresets, getAppColors, Gutter } from '@/constants/theme';
import { useAskToReach } from '@/hooks/use-ask-to-reach';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { readCrowding, useCrowdingAlarm } from '@/hooks/use-crowding-alarm';
import { useCanAskStillUp } from '@/hooks/use-still-up';
import { useStepAccess } from '@/hooks/use-step-access';
import { trackAnalyticsEvent } from '@/lib/analytics';
import {
  ALARM_RUNTIME_CACHE_MAX_AGE_MS,
  createNextAlarmDateForSchedule,
  hydrateAlarmRuntimeForCurrentUser,
  readAlarmStore,
  saveNewAlarm,
  updateAlarm,
} from '@/lib/alarms';
import {
  canonicalizeRepeatDays,
  DISPLAY_WEEKDAY_ORDER,
  formatRepeatDays,
  getDeviceTimezone,
  getRepeatRule,
  getRepeatRuleDays,
} from '@/lib/alarm-schedule';
import { fitWindow, getReach, hasRing, type WindowChoice } from '@/lib/attention-choice-plan';
import { getDefaultAttention, getMinGraceSeconds, getRepeatRingOffsets, normalizeAttention } from '@/lib/attention-plan';
import {
  type CheckpointProof,
  createChecklistItemId,
  getProof,
  getProofCodeType,
  getProofFields,
  normalizeChecklistItems,
} from '@/lib/checkpoint-completion';
import { getStepAccess } from '@/lib/checkpoint-steps';
import { STEPS_TO_WALK, type StepAccess, getWalkFallbackNote } from '@/lib/checkpoint-steps-plan';
import { closeTagSheet, isTagReaderAvailable, readTag } from '@/lib/checkpoint-tag';
import { TAG_FALLBACK_NOTE, type TagLink, applyTagTap } from '@/lib/checkpoint-tag-plan';
import { createMadeCode, printSticker, shareSticker } from '@/lib/code-sticker';
import { isMadeCode } from '@/lib/code-sticker-plan';
import { getRoutineStartTime, readPrefillRepeatDays, readPrefillTime } from '@/lib/first-setup-plan';
import { haptics } from '@/lib/haptics';
import {
  CHECKPOINT_TEMPLATES,
  FIRST_RUN_GRACE_SECONDS,
  formatGracePeriodLabel,
  getCheckpointTemplate,
  getCheckpointTemplateDefaults,
  getDefaultProof,
  getEnteredPlace,
} from '@/lib/checkpoint-templates';
import {
  cancelAlarmNotificationAsync,
  cancelAlarmNotificationsForAlarmAsync,
  getNotificationPermissionState,
  NotificationPermissionState,
  openNotificationSettingsAsync,
  readNotificationPreferences,
  scheduleAlarmNotificationAsync,
} from '@/lib/notifications';
import { NotificationSoundId, getNotificationSoundOption } from '@/lib/notification-sounds';
import { finishOnboarding, leaveSetup } from '@/lib/onboarding';
import {
  PROOF_CODE_BARCODE_TYPES,
  SCANNER_DISTANCE_HINT,
} from '@/lib/scanner-camera';
import { readPendingCircleInvite } from '@/lib/social/pending-invite';
import {
  SOCIAL_CIRCLES_CACHE_MAX_AGE_MS,
  getCachedMySocialCircles,
  listMySocialCircles,
} from '@/lib/social/circles';
import { findCircleName, getSharedOutcomeLabel } from '@/lib/social/settings';
import { SocialCircleSummary } from '@/lib/social/types';
import { STILL_UP_CHOICES, describeStillUpChoice, getStillUpChoiceLabel } from '@/lib/still-up-plan';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useSocialSession } from '@/providers/social-session-provider';
import {
  Alarm,
  AlarmNotificationKind,
  AlarmSocialSettings,
  AlarmProofCodeType,
  ChecklistItem,
  CheckpointAttention,
  CheckpointPreset,
  MAX_CHECKLIST_ITEMS,
  MAX_CHECKLIST_ITEM_LENGTH,
  MAX_CHECKPOINT_NAME_LENGTH,
  RepeatSchedule,
  RepeatWeekday,
  StillUpMinutes,
  UseCaseType,
} from '@/types/alarm';

const SCAN_DEDUPE_WINDOW_MS = 3000;
type LinkMode = 'scan' | 'saved' | 'make';
type ScannerPurpose = 'link' | 'test';
type ExpandedField =
  | 'name'
  | 'category'
  | 'schedule'
  | 'window'
  | 'recurrence'
  | 'completion'
  | 'checklist'
  | 'accountability'
  | 'place'
  | 'notes'
  | 'sound'
  | null;
type SocialMode = 'private' | 'circle';

type FormErrors = {
  label?: string;
  expectedQrPayload?: string;
  gracePeriodSeconds?: string;
  schedule?: string;
};

type CreateStep = 1 | 2;

const REPEAT_OPTIONS: { value: RepeatSchedule; label: string; help: string }[] = [
  { value: 'once', label: 'One-time', help: 'Runs once' },
  { value: 'daily', label: 'Daily', help: 'Every day' },
  { value: 'weekdays', label: 'Weekdays', help: 'Mon to Fri' },
  { value: 'custom', label: 'Custom days', help: 'Pick days' },
];

// Starting point the first time someone switches to custom days.
const DEFAULT_CUSTOM_REPEAT_DAYS: RepeatWeekday[] = [1, 3, 5];
const SETUP_STEP_BY_CREATE_STEP = { 1: 'schedule', 2: 'proof_code' } as const;
const WEEKDAY_TOGGLE_LETTERS: Record<RepeatWeekday, string> = { 0: 'S', 1: 'M', 2: 'T', 3: 'W', 4: 'T', 5: 'F', 6: 'S' };
const WEEKDAY_FULL_NAMES: Record<RepeatWeekday, string> = {
  0: 'Sunday',
  1: 'Monday',
  2: 'Tuesday',
  3: 'Wednesday',
  4: 'Thursday',
  5: 'Friday',
  6: 'Saturday',
};

const GRACE_PRESET_OPTIONS = [
  { value: 120, label: '2 min', help: 'Nearby' },
  { value: 300, label: '5 min', help: 'Short walk' },
  { value: 600, label: '10 min', help: 'Balanced' },
  { value: 900, label: '15 min', help: 'Forgiving' },
] as const;

const PROOF_ORDER: readonly CheckpointProof[] = ['walk', 'scan', 'tag', 'confirm'];
const PROOF_OPTIONS: Record<CheckpointProof, Omit<OptionCardItem<CheckpointProof>, 'value'>> = {
  walk: { title: `Walk ${STEPS_TO_WALK} steps`, description: 'Your phone counts them.', icon: 'footsteps-outline' },
  scan: { title: 'Scan a code', description: 'Get up and scan a QR code or barcode.', icon: 'scan-outline' },
  tag: { title: 'Tap a tag', description: 'Hold your phone on an NFC tag.', icon: 'radio-outline' },
  confirm: { title: 'Just confirm', description: 'Hold a button in the app.', icon: 'checkmark-circle-outline' },
};

type QuickTimePreset =
  | { id: string; kind: 'fixed'; label: string; hour: number; minute: number }
  | { id: string; kind: 'relative'; label: string; offsetMinutes: number };

const QUICK_TIME_PRESETS: readonly QuickTimePreset[] = [
  { id: '06:30', kind: 'fixed', label: '6:30', hour: 6, minute: 30 },
  { id: '07:00', kind: 'fixed', label: '7:00', hour: 7, minute: 0 },
  { id: '08:00', kind: 'fixed', label: '8:00', hour: 8, minute: 0 },
  { id: '09:00', kind: 'fixed', label: '9:00', hour: 9, minute: 0 },
  { id: '18:00', kind: 'fixed', label: '18:00', hour: 18, minute: 0 },
  { id: 'plus-15m', kind: 'relative', label: '+15m', offsetMinutes: 15 },
];

function createInitialTime() {
  const now = new Date();
  now.setHours(now.getHours() + 1, 0, 0, 0);
  return now;
}

const MAX_ONE_TIME_DAYS_AHEAD = 365;

function startOfLocalDay(date: Date) {
  const nextDate = new Date(date);
  nextDate.setHours(0, 0, 0, 0);
  return nextDate;
}

function addLocalDays(date: Date, days: number) {
  const nextDate = startOfLocalDay(date);
  nextDate.setDate(nextDate.getDate() + days);
  return nextDate;
}

function isSameLocalDay(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function combineDateAndTime(date: Date, time: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), time.getHours(), time.getMinutes(), 0, 0);
}

// Without an explicit date, a one-time checkpoint runs at the next occurrence of
// its time: today if that is still ahead, otherwise tomorrow.
function getDefaultScheduleDate(time: Date, now = new Date()) {
  const today = startOfLocalDay(now);
  return combineDateAndTime(today, time).getTime() > now.getTime() ? today : addLocalDays(today, 1);
}

function formatScheduleDateLabel(date: Date, now = new Date()) {
  if (isSameLocalDay(date, now)) {
    return 'Today';
  }

  if (isSameLocalDay(date, addLocalDays(now, 1))) {
    return 'Tomorrow';
  }

  return date.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
}

function createFirstRunTime(useCaseType: UseCaseType) {
  const nextTime = new Date();
  const { hour, minute } = getRoutineStartTime(useCaseType, nextTime);
  nextTime.setHours(hour, minute, 0, 0);
  return nextTime;
}

function normalizeRepeatScheduleParam(value: string | undefined, fallback: RepeatSchedule) {
  return value === 'daily' || value === 'weekdays' || value === 'once' ? value : fallback;
}

function normalizeReturnToParam(value: string | undefined): Href {
  if (!value || !value.startsWith('/') || value.startsWith('//')) {
    return '/';
  }

  const [pathname] = value.split('?');
  const isAllowedReturn =
    pathname === '/' ||
    pathname === '/alarms' ||
    pathname === '/circles' ||
    pathname === '/account' ||
    pathname === '/history' ||
    pathname === '/missed' ||
    pathname.startsWith('/checkpoint/');

  return isAllowedReturn ? (value as Href) : '/';
}

function getRepeatLabel(repeatSchedule: RepeatSchedule, repeatDays: readonly RepeatWeekday[]) {
  switch (repeatSchedule) {
    case 'daily':
      return 'Daily';
    case 'weekdays':
      return 'Weekdays';
    case 'custom':
      return formatRepeatDays(repeatDays);
    default:
      return 'Once';
  }
}

function getWindowError(seconds: number, attention: CheckpointAttention) {
  if (seconds >= getMinGraceSeconds(attention)) {
    return undefined;
  }

  return attention === 'alarm'
    ? 'An alarm needs at least 300 seconds (5 min), so it can ring again.'
    : 'Use at least 15 seconds.';
}

function getLinkModeLabel(linkMode: LinkMode, codeType: AlarmProofCodeType) {
  switch (linkMode) {
    case 'saved':
      return 'Saved code';
    case 'make':
      return 'Made here';
    default:
      return codeType === 'barcode' ? 'Scanned barcode' : 'Scanned QR';
  }
}

function getSocialSettingsMode(settings?: AlarmSocialSettings): SocialMode {
  return settings?.circleId && (settings.shareMisses || settings.shareSuccesses) ? 'circle' : 'private';
}

function buildAlarmSocialSettings({
  selectedCircleId,
  shareMisses,
  shareSuccesses,
  socialMode,
}: {
  selectedCircleId: string | null;
  shareMisses: boolean;
  shareSuccesses: boolean;
  socialMode: SocialMode;
}): AlarmSocialSettings | undefined {
  if (socialMode !== 'circle' || !selectedCircleId || (!shareMisses && !shareSuccesses)) {
    return undefined;
  }

  return {
    circleId: selectedCircleId,
    shareMisses,
    shareSuccesses,
  };
}

function buildSavedCodeId(payload: string) {
  let hash = 0;

  for (let index = 0; index < payload.length; index += 1) {
    hash = (hash * 31 + payload.charCodeAt(index)) >>> 0;
  }

  const hashPart = hash.toString(16).toUpperCase().padStart(8, '0');
  const lengthPart = payload.length.toString(16).toUpperCase().padStart(4, '0');

  return `CP-${hashPart.slice(0, 4)}-${hashPart.slice(4)}-${lengthPart}`;
}

export default function CreateAlarmScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { alert, confirm } = useAppDialog();
  const params = useLocalSearchParams<{
    alarmId?: string;
    mode?: string;
    onboardingMode?: string;
    recoveryFocus?: string;
    prefillUseCaseType?: string;
    prefillLabel?: string;
    prefillRepeatSchedule?: string;
    prefillRepeatDays?: string;
    prefillTime?: string;
    prefillGracePeriodSeconds?: string;
    prefillCircleId?: string;
    prefillAttention?: string;
    returnTo?: string;
  }>();
  const colors = getAppColors(useColorScheme());
  const {
    configured: isSocialConfigured,
    isLoading: isSocialSessionLoading,
    isProfileComplete,
    isProfileLoading,
    isProfileUnavailable,
    refreshProfile,
    user,
  } = useSocialSession();
  const [time, setTime] = useState(createInitialTime);
  // null = no explicit date; the one-time date follows the time (today/tomorrow).
  const [pickedScheduleDate, setPickedScheduleDate] = useState<Date | null>(null);
  const [label, setLabel] = useState('');
  // Let iOS own the composing text. Remount only when hydration or a template replaces the name.
  const [nameRevision, setNameRevision] = useState(0);
  const replaceName = useCallback((name: string) => {
    setNameRevision((revision) => revision + 1);
    setLabel(name);
  }, []);
  const [useCaseType, setUseCaseType] = useState<UseCaseType>('custom');
  // Null until someone enters a place of their own.
  const [enteredPlace, setEnteredPlace] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [proof, setProof] = useState<CheckpointProof>('confirm');
  const [tagLink, setTagLink] = useState<TagLink>({});
  const [isReadingTag, setIsReadingTag] = useState(false);
  const { access: stepAccess, request: requestSteps } = useStepAccess();
  const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>([]);
  const [soundId, setSoundId] = useState<NotificationSoundId | undefined>(undefined);
  const [globalSoundId, setGlobalSoundId] = useState<NotificationSoundId>('terracotta-chime');
  const [expectedQrPayload, setExpectedQrPayload] = useState('');
  const [linkMode, setLinkMode] = useState<LinkMode>('scan');
  const [codeType, setCodeType] = useState<AlarmProofCodeType>('qr');
  const [proofCodeCapturedAt, setProofCodeCapturedAt] = useState<string | null>(null);
  const { proofCodeVerifiedAt, recordTest } = useProofReadiness(expectedQrPayload, user?.id);
  const [repeatSchedule, setRepeatSchedule] = useState<RepeatSchedule>('once');
  // The custom day set; kept while a preset is selected so switching back restores it.
  const [repeatDays, setRepeatDays] = useState<RepeatWeekday[]>(DEFAULT_CUSTOM_REPEAT_DAYS);
  const [windowChoice, setWindowChoice] = useState<WindowChoice>({ seconds: '120', raisedFrom: null });
  const gracePeriodSeconds = windowChoice.seconds;
  // Null until someone picks one, so it follows the category.
  const [pickedAttention, setPickedAttention] = useState<CheckpointAttention | null>(null);
  // Undefined until someone picks, and that is off.
  const [stillUpMinutes, setStillUpMinutes] = useState<StillUpMinutes | undefined>(undefined);
  // What the window was last made to fit. Null makes it fit again.
  const [fittedAttention, setFittedAttention] = useState<CheckpointAttention | null>(null);
  // The other checkpoints, because two alarms can't start close together.
  const [savedAlarms, setSavedAlarms] = useState<Alarm[]>([]);
  const { alarmAccess, askToReach, canChooseAttention, explainRefusal } = useAskToReach();
  const [isSaving, setIsSaving] = useState(false);
  const [isScannerVisible, setIsScannerVisible] = useState(false);
  const [scannerPurpose, setScannerPurpose] = useState<ScannerPurpose>('link');
  const [scannerMessage, setScannerMessage] = useState('');
  const [isScannerEnabled, setIsScannerEnabled] = useState(true);
  const [activeStep, setActiveStep] = useState<CreateStep>(1);
  const [expandedField, setExpandedField] = useState<ExpandedField>(null);
  const [sourceAlarm, setSourceAlarm] = useState<Alarm | null>(null);
  const [savedCodePresets, setSavedCodePresets] = useState<CheckpointPreset[]>([]);
  const [selectedSavedCodePresetId, setSelectedSavedCodePresetId] = useState<string | null>(null);
  const [socialMode, setSocialMode] = useState<SocialMode>('private');
  const [selectedCircleId, setSelectedCircleId] = useState<string | null>(null);
  const [shareSuccesses, setShareSuccesses] = useState(false);
  const [shareMisses, setShareMisses] = useState(false);
  const [socialCircles, setSocialCircles] = useState<SocialCircleSummary[]>([]);
  const [isLoadingSocialCircles, setIsLoadingSocialCircles] = useState(false);
  const [socialCirclesError, setSocialCirclesError] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [isFirstCheckpoint, setIsFirstCheckpoint] = useState(false);
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const [notificationPermissionState, setNotificationPermissionState] =
    useState<NotificationPermissionState>('undetermined');
  const keyboardVisible = useKeyboardVisible();
  const { top: safeTop } = useSafeAreaInsets();
  const [timingBlocked, setTimingBlocked] = useState(false);
  const scrollViewRef = useAnimatedRef<ScrollViewInstance>();
  const releaseScroll = useRef<(() => void) | null>(null);
  const nameInputRef = useRef<TextInputInstance | null>(null);
  const scannerTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScannedPayloadRef = useRef<{ payload: string; purpose: ScannerPurpose; scannedAt: number } | null>(null);
  const saveInFlightRef = useRef(false);
  const newAlarmIdRef = useRef<string | null>(null);
  const [nameFocusRequest, setNameFocusRequest] = useState(0);
  const isEditMode = params.mode === 'edit' && typeof params.alarmId === 'string';
  const isReuseMode = params.mode === 'reuse' && typeof params.alarmId === 'string';
  // Opened from the first setup screen, which waits underneath in case someone goes back.
  const isFromSetup = params.onboardingMode === 'first_setup';
  const returnTo = useMemo(() => normalizeReturnToParam(params.returnTo), [params.returnTo]);
  const selectedTemplate = getCheckpointTemplate(useCaseType);
  const chosenAttention = pickedAttention ?? (canChooseAttention ? getDefaultAttention(useCaseType) : 'reminder');
  const editedAlarmId = isEditMode ? sourceAlarm?.id : undefined;
  const start = useMemo(
    () => ({
      id: editedAlarmId,
      hour: time.getHours(),
      minute: time.getMinutes(),
      repeatSchedule,
      repeatDays: repeatSchedule === 'custom' ? repeatDays : undefined,
      scheduledFor:
        repeatSchedule === 'once'
          ? combineDateAndTime(pickedScheduleDate ?? getDefaultScheduleDate(time), time).toISOString()
          : undefined,
    }),
    [editedAlarmId, pickedScheduleDate, repeatDays, repeatSchedule, time]
  );
  const crowding = useCrowdingAlarm({ alarms: savedAlarms, chosen: chosenAttention, start });
  const attention = crowding.attention;

  if (fittedAttention !== attention) {
    setFittedAttention(attention);
    setWindowChoice((current) => fitWindow(current, attention));
    setErrors((currentErrors) => ({ ...currentErrors, gracePeriodSeconds: undefined }));
  }

  const reach = getReach({ access: alarmAccess, attention, notifications: notificationPermissionState });
  // An alarm is saved either way. A reminder with notifications off would never be noticed.
  const isAlarmChosen = canChooseAttention && attention === 'alarm';
  const parsedGracePeriod = Number.parseInt(gracePeriodSeconds, 10);
  const gracePreviewSeconds = Number.isFinite(parsedGracePeriod) ? Math.max(parsedGracePeriod, 0) : 0;
  const hasLinkedProofCode = expectedQrPayload.trim().length > 0;
  const isScanCompletion = proof === 'scan';
  const isTagCompletion = proof === 'tag';
  const asksForSteps = proof === 'walk' && stepAccess === 'undetermined';
  // The category's example place only makes sense when there is a code or a tag to walk to.
  const placeObject = enteredPlace ?? (isScanCompletion || isTagCompletion ? selectedTemplate.defaultPlace : '');
  const canSaveCheckpoint = isScanCompletion ? hasLinkedProofCode : !isTagCompletion || Boolean(tagLink.tagId);
  const shouldSaveFromDetailsStep = activeStep === 1 && canSaveCheckpoint;
  const formattedTime = useMemo(
    () =>
      time.toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      }),
    [time]
  );
  // The one thing worth checking before saving: when it will actually go off. Edits can be on a day off, so they skip it.
  const firstReminder = isEditMode
    ? null
    : repeatSchedule === 'once'
      ? combineDateAndTime(pickedScheduleDate ?? getDefaultScheduleDate(time), time)
      : createNextAlarmDateForSchedule(time.getHours(), time.getMinutes(), getRepeatRule({ repeatSchedule, repeatDays }));
  const firstReminderCopy =
    firstReminder && firstReminder.getTime() > Date.now()
      ? `First ${reach === 'alarm' ? 'alarm' : 'reminder'} ${formatScheduleDateLabel(firstReminder).replace(/^T/, 't')} at ${formattedTime}`
      : '';
  const saveHelperCopy =
    reach === 'ask-alarms'
      ? `You’ll be asked to allow alarms${asksForSteps ? ' and step counting' : ''} when you save.`
      : reach === 'ask-notifications'
        ? `You’ll be asked to allow notifications${asksForSteps ? ' and step counting' : ''} when you save.`
        : reach === 'nothing'
          ? isAlarmChosen
            ? 'Alarms and notifications are off. You can still save.'
            : 'Allow notifications to save a reminder.'
          : asksForSteps
            ? 'You’ll be asked to allow step counting when you save.'
            : firstReminderCopy;
  const saveLabel = useWindowDimensions().fontScale >= 2 ? 'Save' : isEditMode ? 'Save changes' : 'Save checkpoint';
  let footerButtonLabel = isTagCompletion ? 'Link a tag' : 'Link a proof code';
  let footerHelperCopy = '';

  if (activeStep === 2) {
    if (isTagCompletion && !tagLink.tagId) {
      footerButtonLabel = isReadingTag ? 'Waiting for your tag' : tagLink.firstTagId ? 'Tap it again' : 'Tap your tag';
      footerHelperCopy = 'Hold the top of your iPhone on the tag.';
    } else if (isScanCompletion && !hasLinkedProofCode) {
      footerButtonLabel = 'Link a code';
      footerHelperCopy = 'Scan a QR code or barcode at the real place or object.';
    } else {
      footerButtonLabel = saveLabel;
      footerHelperCopy = saveHelperCopy;
    }
  } else if (shouldSaveFromDetailsStep) {
    footerButtonLabel = saveLabel;
    footerHelperCopy = saveHelperCopy;
  } else {
    const next = isTagCompletion ? 'Link your tag next.' : 'Choose a code next.';
    footerHelperCopy =
      reach === 'ask-alarms'
        ? `${next} We’ll ask about alarms when you save.`
        : reach === 'ask-notifications'
          ? `${next} We’ll ask about notifications when you save.`
          : '';
  }
  const scheduleDate = useMemo(
    () => pickedScheduleDate ?? getDefaultScheduleDate(time),
    [pickedScheduleDate, time]
  );
  const scheduleDateLabel = formatScheduleDateLabel(scheduleDate);

  const refreshNotificationPermission = useCallback(async () => {
    const nextPermissionState = await getNotificationPermissionState().catch(
      () => 'undetermined' as NotificationPermissionState
    );
    setNotificationPermissionState(nextPermissionState);
    setTimingBlocked(await getExactAlarmAccessState().catch(() => 'unsupported') === 'inexact');
    return nextPermissionState;
  }, []);

  const refreshCameraPermission = useCallback(async () => {
    await getPermission().catch(() => null);
  }, [getPermission]);

  useEffect(() => {
    void refreshNotificationPermission();
    void refreshCameraPermission();

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void refreshNotificationPermission();
        void refreshCameraPermission();
      }
    });

    return () => {
      subscription.remove();
    };
  }, [refreshCameraPermission, refreshNotificationPermission]);
  const shouldShowCameraFallback = Boolean(
    !isScannerVisible && !permission?.granted &&
      (scannerPurpose === 'test' || (isScanCompletion && !hasLinkedProofCode && linkMode === 'scan')) &&
      (permission?.canAskAgain === false || scannerMessage)
  );
  useEffect(() => {
    if (activeStep === 2 && shouldShowCameraFallback && scannerPurpose !== 'test') {
      scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [activeStep, scannerPurpose, scrollViewRef, shouldShowCameraFallback]);
  const cameraFallbackTitle = permission?.canAskAgain === false ? 'Camera is blocked' : 'Camera is not ready';
  const cameraFallbackActionLabel = permission?.canAskAgain === false ? 'Open settings' : 'Allow camera';

  const applySocialSettingsToForm = useCallback((settings?: AlarmSocialSettings) => {
    const mode = getSocialSettingsMode(settings);

    setSocialMode(mode);
    setSelectedCircleId(mode === 'circle' ? settings?.circleId ?? null : null);
    setShareSuccesses(mode === 'circle' ? Boolean(settings?.shareSuccesses) : false);
    setShareMisses(mode === 'circle' ? Boolean(settings?.shareMisses) : false);
  }, []);

  const handleQuickTimeSelect = useCallback((nextDate: Date, options?: { relative?: boolean }) => {
    setTime(nextDate);
    // "+15m" means from now, so drop any explicitly picked date.
    if (options?.relative) {
      setPickedScheduleDate(null);
    }
    setErrors((currentErrors) => ({ ...currentErrors, schedule: undefined }));
  }, []);

  const handleScheduleDateChange = useCallback((nextDate: Date) => {
    setPickedScheduleDate(startOfLocalDay(nextDate));
    setErrors((currentErrors) => ({ ...currentErrors, schedule: undefined }));
  }, []);

  // Toggling days snaps to the matching preset: all seven is Daily, Mon–Fri is Weekdays.
  const handleRepeatDayToggle = useCallback(
    (day: RepeatWeekday) => {
      const currentDays = getRepeatRuleDays(getRepeatRule({ repeatSchedule, repeatDays })) ?? [];
      const nextDays = currentDays.includes(day)
        ? currentDays.filter((candidate) => candidate !== day)
        : [...currentDays, day];

      if (nextDays.length === 0) {
        return;
      }

      const canonical = canonicalizeRepeatDays(nextDays);
      setRepeatSchedule(canonical.repeatSchedule);

      if (canonical.repeatDays) {
        setRepeatDays(canonical.repeatDays);
      }
    },
    [repeatDays, repeatSchedule]
  );

  const getOneTimeScheduleError = useCallback(() => {
    if (repeatSchedule !== 'once') {
      return undefined;
    }

    return combineDateAndTime(scheduleDate, time).getTime() <= Date.now()
      ? 'That time has already passed. Pick a later time or date.'
      : undefined;
  }, [repeatSchedule, scheduleDate, time]);

  useEffect(() => {
    let isMounted = true;

    const loadSocialCircles = async () => {
      if (!isSocialConfigured || !user?.id || !isProfileComplete) {
        setSocialCircles([]);
        setIsLoadingSocialCircles(false);
        setSocialCirclesError('');
        return;
      }

      const cachedCircles = getCachedMySocialCircles(user.id);

      if (cachedCircles) {
        setSocialCircles(cachedCircles);
        setIsLoadingSocialCircles(false);
      } else {
        setIsLoadingSocialCircles(true);
      }

      setSocialCirclesError('');

      try {
        const nextCircles = await listMySocialCircles({ maxAgeMs: SOCIAL_CIRCLES_CACHE_MAX_AGE_MS });

        if (isMounted) {
          setSocialCircles(nextCircles);
        }
      } catch (error) {
        if (isMounted) {
          setSocialCirclesError(error instanceof Error ? error.message : 'Circles could not be loaded.');
        }
      } finally {
        if (isMounted) {
          setIsLoadingSocialCircles(false);
        }
      }
    };

    void loadSocialCircles();

    return () => {
      isMounted = false;
    };
  }, [isProfileComplete, isSocialConfigured, user?.id]);

  useEffect(() => {
    if (socialMode === 'circle' && !selectedCircleId && socialCircles.length > 0) {
      setSelectedCircleId(socialCircles[0].id);
    }
  }, [selectedCircleId, socialCircles, socialMode]);

  useEffect(() => {
    const loadFormData = async () => {
      const store = await hydrateAlarmRuntimeForCurrentUser({
        maxAgeMs: ALARM_RUNTIME_CACHE_MAX_AGE_MS,
      }).catch(() => readAlarmStore());
      setSavedCodePresets(store.checkpointPresets);
      setSavedAlarms(store.alarms);
      void readNotificationPreferences()
        .then((preferences) => setGlobalSoundId(preferences.soundId ?? 'default'))
        .catch(() => null);
      setIsFirstCheckpoint(isFromSetup || (store.lifetimeAlarmCreations === 0 && store.successHistory.length === 0));
      setErrors({});

      if (!params.alarmId || (!isEditMode && !isReuseMode)) {
        const prefilledTemplate = getCheckpointTemplateDefaults(params.prefillUseCaseType);
        const prefilledGracePeriod = Number.parseInt(params.prefillGracePeriodSeconds ?? '', 10);
        const shouldGuideFirstRun = isFromSetup || store.lifetimeAlarmCreations === 0;
        const prefilledTime = readPrefillTime(params.prefillTime);
        const prefilledDays = readPrefillRepeatDays(params.prefillRepeatDays);
        const prefilledRepeat = prefilledDays ? canonicalizeRepeatDays(prefilledDays) : null;
        const prefilledAttention = normalizeAttention(params.prefillAttention) ?? null;

        setSourceAlarm(null);
        setUseCaseType(prefilledTemplate.useCaseType);
        replaceName(typeof params.prefillLabel === 'string' ? params.prefillLabel : prefilledTemplate.label);
        setEnteredPlace(null);
        setNotes('');
        const suggestedProof = getDefaultProof(prefilledTemplate.useCaseType, {
          canWalk: getStepAccess() !== 'unavailable',
        });
        // Setup saves without a code, so its full form starts that way too.
        setProof(isFromSetup && suggestedProof === 'scan' ? 'confirm' : suggestedProof);
        setTagLink({});
        setChecklistItems([]);
        setSoundId(undefined);
        setExpectedQrPayload('');
        setLinkMode('scan');
        setCodeType('qr');
        setProofCodeCapturedAt(null);
        setSelectedSavedCodePresetId(null);
        applySocialSettingsToForm(undefined);
        setSelectedCircleId(params.prefillCircleId ?? null);
        setRepeatSchedule(
          prefilledRepeat?.repeatSchedule ??
            normalizeRepeatScheduleParam(params.prefillRepeatSchedule, prefilledTemplate.repeatSchedule)
        );
        if (prefilledRepeat?.repeatDays) {
          setRepeatDays(prefilledRepeat.repeatDays);
        }
        setPickedAttention(prefilledAttention);
        setStillUpMinutes(undefined);
        setWindowChoice({
          seconds:
            Number.isFinite(prefilledGracePeriod) && prefilledGracePeriod >= 15
              ? String(prefilledGracePeriod)
              : String(shouldGuideFirstRun ? FIRST_RUN_GRACE_SECONDS : prefilledTemplate.gracePeriodSeconds),
          raisedFrom: null,
        });
        setFittedAttention(null);
        const nextTime = shouldGuideFirstRun ? createFirstRunTime(prefilledTemplate.useCaseType) : createInitialTime();
        if (prefilledTime) {
          nextTime.setHours(prefilledTime.hour, prefilledTime.minute, 0, 0);
        }
        setTime(nextTime);
        setPickedScheduleDate(null);
        setActiveStep(1);
        // Someone from setup has just picked the days.
        setExpandedField(shouldGuideFirstRun && !isFromSetup ? 'schedule' : null);
        return;
      }

      const alarm = store.alarms.find((candidate) => candidate.id === params.alarmId) ?? null;
      setActiveStep(1);

      if (!alarm) {
        setSourceAlarm(null);
        setUseCaseType('custom');
        replaceName('');
        setEnteredPlace(null);
        setNotes('');
        setProof('confirm');
        setTagLink({});
        setChecklistItems([]);
        setSoundId(undefined);
        setPickedAttention(null);
        setStillUpMinutes(undefined);
        setExpectedQrPayload('');
        setLinkMode('scan');
        setCodeType('qr');
        setProofCodeCapturedAt(null);
        setSelectedSavedCodePresetId(null);
        applySocialSettingsToForm(undefined);
        return;
      }

      const nextTime = createInitialTime();
      const activeScheduledDate = alarm.isActive && alarm.scheduledFor ? new Date(alarm.scheduledFor) : null;

      if (activeScheduledDate && !Number.isNaN(activeScheduledDate.getTime())) {
        nextTime.setHours(activeScheduledDate.getHours(), activeScheduledDate.getMinutes(), 0, 0);
      } else {
        nextTime.setHours(alarm.hour, alarm.minute, 0, 0);
      }

      setSourceAlarm(alarm);
      setTime(nextTime);
      setPickedScheduleDate(
        alarm.repeatSchedule === 'once' &&
          activeScheduledDate &&
          !Number.isNaN(activeScheduledDate.getTime()) &&
          activeScheduledDate.getTime() > Date.now()
          ? startOfLocalDay(activeScheduledDate)
          : null
      );
      replaceName(alarm.label);
      setUseCaseType(alarm.useCaseType);
      const savedProof = getProof(alarm);
      // Saved with a code or a tag but without a place, it keeps its empty field instead of getting the example.
      setEnteredPlace(getEnteredPlace(alarm) || (savedProof === 'scan' || savedProof === 'tag' ? '' : null));
      setNotes(alarm.notes ?? '');
      setProof(savedProof);
      setTagLink({ tagId: alarm.proofTagId });
      setChecklistItems(alarm.checklistItems ?? []);
      setSoundId(alarm.soundId);
      setExpectedQrPayload(alarm.expectedQrPayload);
      setLinkMode('scan');
      setCodeType(getProofCodeType(alarm));
      setProofCodeCapturedAt(alarm.createdAt);
      setSelectedSavedCodePresetId(null);
      applySocialSettingsToForm(isEditMode ? alarm.socialSettings : undefined);
      setRepeatSchedule(alarm.repeatSchedule);
      setRepeatDays(
        alarm.repeatSchedule === 'custom' && alarm.repeatDays?.length ? alarm.repeatDays : DEFAULT_CUSTOM_REPEAT_DAYS
      );
      // From before there was a choice, so it stays the reminder it has always been.
      setPickedAttention(alarm.attention ?? 'reminder');
      setStillUpMinutes(alarm.stillUpMinutes);
      setWindowChoice({ seconds: String(alarm.gracePeriodSeconds), raisedFrom: null });
      setFittedAttention(null);
    };

    void loadFormData();
  }, [
    isEditMode,
    isFromSetup,
    isReuseMode,
    applySocialSettingsToForm,
    replaceName,
    params.alarmId,
    params.prefillAttention,
    params.prefillCircleId,
    params.prefillGracePeriodSeconds,
    params.prefillLabel,
    params.prefillRepeatDays,
    params.prefillRepeatSchedule,
    params.prefillTime,
    params.prefillUseCaseType,
  ]);

  useEffect(() => {
    return () => {
      if (scannerTimeoutRef.current) {
        clearTimeout(scannerTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (nameFocusRequest === 0 || activeStep !== 1 || expandedField !== 'name') {
      return;
    }

    const frame = requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });

    return () => cancelAnimationFrame(frame);
  }, [activeStep, expandedField, nameFocusRequest]);

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const listener = Keyboard.addListener('keyboardDidShow', ({ endCoordinates }) => {
      const input = TextInput.State.currentlyFocusedInput();
      // The scroll responder uses screen coordinates. Leave room for Done and field help.
      const clearance = 116;
      input?.measureInWindow((_, y, __, height) => {
        if (y + height > endCoordinates.screenY - clearance) {
          scrollViewRef.current?.scrollResponderScrollNativeHandleToKeyboard(input, clearance + safeTop, true);
        }
      });
    });
    return () => listener.remove();
  }, [safeTop, scrollViewRef]);

  const dismissKeyboard = useCallback(() => {
    Keyboard.dismiss();
    nameInputRef.current?.blur();
  }, []);

  const toggleField = useCallback((field: NonNullable<ExpandedField>) => {
    dismissKeyboard();
    setExpandedField((currentField) => (currentField === field ? null : field));
  }, [dismissKeyboard]);

  const focusNameField = useCallback(() => {
    setActiveStep(1);
    setExpandedField('name');
    setNameFocusRequest((currentRequest) => currentRequest + 1);
  }, []);

  const validateDetailsStep = useCallback(() => {
    const nextErrors: FormErrors = {};

    if (!label.trim()) {
      nextErrors.label = 'Give it a name first.';
    }

    const windowError = getWindowError(parsedGracePeriod, attention);
    if (windowError) {
      nextErrors.gracePeriodSeconds = windowError;
      setExpandedField('window');
    }

    const scheduleError = getOneTimeScheduleError();
    if (scheduleError) {
      nextErrors.schedule = scheduleError;
      setExpandedField('schedule');
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors((currentErrors) => ({
        ...currentErrors,
        ...nextErrors,
      }));
      return false;
    }

    return true;
  }, [attention, getOneTimeScheduleError, label, parsedGracePeriod]);

  const handleReturnToDetailsStep = useCallback(() => {
    setActiveStep(1);
    setExpandedField(null);
    setIsScannerVisible(false);
  }, []);

  const handleUseConfirmInstead = useCallback(() => {
    setProof('confirm');
    setErrors((currentErrors) => ({ ...currentErrors, expectedQrPayload: undefined }));
    handleReturnToDetailsStep();
  }, [handleReturnToDetailsStep]);

  // Only intercept an actual attempt to leave an unfinished link-code step.
  // Once saving starts, the success redirect must be allowed to remove this screen.
  usePreventRemove(activeStep === 2 && !isSaving, handleReturnToDetailsStep);

  // Leaving halfway through a save would allow saving the same checkpoint again from setup.
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !isSaving });

    if (!isSaving) {
      return;
    }

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [isSaving, navigation]);

  const handleOpenScanner = useCallback(async () => {
    setLinkMode('scan');
    setScannerPurpose('link');
    setSelectedSavedCodePresetId(null);
    lastScannedPayloadRef.current = null;
    setScannerMessage('');

    if (!permission?.granted) {
      if (permission?.canAskAgain === false) {
        setScannerMessage('Camera access is blocked. Open Settings to scan proof codes for this checkpoint.');
        return;
      }

      const response = await requestPermission();

      if (!response.granted) {
        setScannerMessage('Camera access is required to scan proof codes for this checkpoint.');
        return;
      }
    }

    setIsScannerEnabled(true);
    setIsScannerVisible(true);
  }, [permission?.canAskAgain, permission?.granted, requestPermission]);

  const handleOpenLinkCodeStep = useCallback(() => {
    setActiveStep(2);
    setExpandedField(null);
  }, []);

  const handleClearProofCode = useCallback(() => {
    setExpectedQrPayload('');
    setProofCodeCapturedAt(null);
    setSelectedSavedCodePresetId(null);
    setErrors((currentErrors) => ({
      ...currentErrors,
      expectedQrPayload: undefined,
    }));
    setLinkMode('scan');
    setScannerPurpose('link');
    setScannerMessage('');
  }, []);

  const handleTapTag = useCallback(async () => {
    if (isReadingTag) {
      return;
    }

    haptics.medium();
    setIsReadingTag(true);
    const isSecondTap = Boolean(tagLink.firstTagId);
    const reading = await readTag({
      expectedTagId: tagLink.firstTagId,
      matched: isSecondTap ? 'That’s it. Your tag works.' : 'Got it. Now tap it once more.',
      prompt: isSecondTap ? 'Take your iPhone away, then hold it on the same tag again.' : 'Hold the top of your iPhone on your tag.',
    });
    const nextLink = applyTagTap(tagLink, reading);
    setIsReadingTag(false);
    setTagLink(nextLink);

    if (nextLink.tagId) {
      haptics.success();
      AccessibilityInfo.announceForAccessibility('Tag linked.');
    } else if (nextLink.problem) {
      haptics.error();
    }
  }, [isReadingTag, tagLink]);

  useEffect(() => closeTagSheet, []);

  const handleContinueToLinkCode = useCallback(() => {
    if (!validateDetailsStep()) {
      if (!label.trim()) {
        focusNameField();
      }
      return;
    }

    // Only an explicit scan requests camera access. Notifications wait until save.
    handleOpenLinkCodeStep();
  }, [focusNameField, handleOpenLinkCodeStep, label, validateDetailsStep]);

  const handleOpenSavedCodes = useCallback(() => {
    setLinkMode('saved');
    setIsScannerVisible(false);
    setScannerPurpose('link');
    lastScannedPayloadRef.current = null;
    setScannerMessage(savedCodePresets.length > 0 ? 'Choose one saved code below.' : 'No saved codes are available yet.');
  }, [savedCodePresets.length]);

  const handleUseSavedProofCode = useCallback((preset: CheckpointPreset) => {
    setLinkMode('saved');
    setCodeType(getProofCodeType(preset));
    setExpectedQrPayload(preset.expectedQrPayload);
    setProofCodeCapturedAt(preset.createdAt);
    setSelectedSavedCodePresetId(preset.id);
    setIsScannerVisible(false);
    setScannerPurpose('link');
    lastScannedPayloadRef.current = null;
    setScannerMessage(`Using saved code from ${preset.label}.`);
    setErrors((currentErrors) => ({
      ...currentErrors,
      expectedQrPayload: undefined,
    }));
  }, []);

  const handleMakeCode = useCallback(() => {
    setLinkMode('make');
    setIsScannerVisible(false);
    setScannerPurpose('link');
    setScannerMessage('');
    lastScannedPayloadRef.current = null;

    // Making another would leave an already printed sticker useless.
    if (isMadeCode(expectedQrPayload)) {
      return;
    }

    haptics.success();
    setExpectedQrPayload(createMadeCode());
    setCodeType('qr');
    setProofCodeCapturedAt(new Date().toISOString());
    setSelectedSavedCodePresetId(null);
    setErrors((currentErrors) => ({
      ...currentErrors,
      expectedQrPayload: undefined,
    }));
  }, [expectedQrPayload]);

  const stickerLabel = placeObject.trim() || label.trim() || 'Checkpoint';
  const [isPreparingSticker, setIsPreparingSticker] = useState(false);

  const handleSticker = useCallback(
    async (action: 'print' | 'share') => {
      setIsPreparingSticker(true);

      try {
        await (action === 'print' ? printSticker : shareSticker)(expectedQrPayload.trim(), stickerLabel);
      } catch {
        haptics.error();
        void alert({
          title: action === 'print' ? 'Couldn’t print' : 'Couldn’t share',
          description: 'The sticker could not be prepared. Your code is still linked to this checkpoint.',
          tone: 'warning',
        });
      } finally {
        setIsPreparingSticker(false);
      }
    },
    [alert, expectedQrPayload, stickerLabel]
  );

  const handleOpenTestScanner = useCallback(async () => {
    if (!expectedQrPayload.trim()) {
      setErrors((currentErrors) => ({
        ...currentErrors,
        expectedQrPayload: 'Scan or choose a saved proof code before testing it.',
      }));
      return;
    }

    setScannerPurpose('test');
    lastScannedPayloadRef.current = null;
    setScannerMessage('Scan the saved QR code or barcode once to verify it matches this checkpoint.');

    if (!permission?.granted) {
      if (permission?.canAskAgain === false) {
        setScannerMessage('Camera access is blocked. Open Settings to test this proof code.');
        return;
      }

      const response = await requestPermission();

      if (!response.granted) {
        setScannerMessage('Camera access is required to scan and test this proof code.');
        return;
      }
    }

    setIsScannerEnabled(true);
    setIsScannerVisible(true);
  }, [expectedQrPayload, permission?.canAskAgain, permission?.granted, requestPermission]);

  const handleCameraFallbackAction = useCallback(async () => {
    if (permission?.canAskAgain === false) {
      await Linking.openSettings().catch(() => null);
      return;
    }

    const response = await requestPermission();

    if (!response.granted) {
      setScannerMessage('Camera is still unavailable. Allow camera access to scan a QR code or barcode.');
      return;
    }

    setScannerMessage(scannerPurpose === 'test' ? 'Camera ready. Scan the saved proof code to verify it.' : '');
    setIsScannerEnabled(true);
    setIsScannerVisible(true);
  }, [permission?.canAskAgain, requestPermission, scannerPurpose]);

  const handleBarcodeScanned = useCallback(
    ({ data, type }: BarcodeScanningResult) => {
      if (!isScannerEnabled) {
        return;
      }

      const scannedAt = Date.now();
      const previousScan = lastScannedPayloadRef.current;

      if (
        previousScan &&
        previousScan.payload === data &&
        previousScan.purpose === scannerPurpose &&
        scannedAt - previousScan.scannedAt < SCAN_DEDUPE_WINDOW_MS
      ) {
        lastScannedPayloadRef.current = { ...previousScan, scannedAt };
        return;
      }

      lastScannedPayloadRef.current = { payload: data, purpose: scannerPurpose, scannedAt };
      setIsScannerEnabled(false);

      if (scannerPurpose === 'test') {
        const didMatch = data.trim() === expectedQrPayload.trim();

        if (didMatch) {
          haptics.success();
        } else {
          haptics.error();
        }
        recordTest(didMatch);
        setScannerMessage(
          didMatch
            ? 'Test scan matched. This code is ready for the live checkpoint.'
            : 'Test scan did not match. The live checkpoint will reject this code.'
        );
        setIsScannerVisible(false);

        if (scannerTimeoutRef.current) {
          clearTimeout(scannerTimeoutRef.current);
        }

        scannerTimeoutRef.current = setTimeout(() => {
          setIsScannerEnabled(true);
        }, 500);

        return;
      }

      haptics.success();
      const scannedType = type === 'qr' ? 'qr' : 'barcode';
      setExpectedQrPayload(data);
      setCodeType(scannedType);
      setProofCodeCapturedAt(new Date().toISOString());
      setSelectedSavedCodePresetId(null);
      setErrors((currentErrors) => ({
        ...currentErrors,
        expectedQrPayload: undefined,
      }));
      setScannerMessage(scannedType === 'barcode' ? 'Barcode linked.' : 'QR code linked.');
      setIsScannerVisible(false);

      if (scannerTimeoutRef.current) {
        clearTimeout(scannerTimeoutRef.current);
      }

      scannerTimeoutRef.current = setTimeout(() => {
        setIsScannerEnabled(true);
      }, 500);
    },
    [expectedQrPayload, isScannerEnabled, recordTest, scannerPurpose]
  );

  const handleCancel = useCallback(() => {
    if (saveInFlightRef.current) {
      return;
    }

    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace(returnTo);
  }, [returnTo, router]);

  const handleSocialModeChange = useCallback(
    (nextMode: SocialMode) => {
      setSocialMode(nextMode);

      if (nextMode === 'private') {
        setSelectedCircleId(null);
        setShareSuccesses(false);
        setShareMisses(false);
        return;
      }

      setSelectedCircleId((currentCircleId) => currentCircleId ?? socialCircles[0]?.id ?? null);
    },
    [socialCircles]
  );

  const handleShareMissesToggle = useCallback(() => {
    setShareMisses((currentValue) => !currentValue);
  }, []);

  const handleShareSuccessesToggle = useCallback(() => {
    setShareSuccesses((currentValue) => !currentValue);
  }, []);

  const handleAddChecklistItem = useCallback(
    (rawLabel: string) => {
      const nextLabel = rawLabel.trim().slice(0, MAX_CHECKLIST_ITEM_LENGTH);
      const isDuplicate = checklistItems.some(
        (item) => item.label.toLocaleLowerCase() === nextLabel.toLocaleLowerCase()
      );

      if (!nextLabel || isDuplicate || checklistItems.length >= MAX_CHECKLIST_ITEMS) {
        return false;
      }

      setChecklistItems([...checklistItems, { id: createChecklistItemId(), label: nextLabel }]);
      return true;
    },
    [checklistItems]
  );

  const handleRemoveChecklistItem = useCallback((itemId: string) => {
    setChecklistItems((currentItems) => currentItems.filter((item) => item.id !== itemId));
  }, []);

  const handleMoveChecklistItemUp = useCallback((itemId: string) => {
    setChecklistItems((currentItems) => {
      const index = currentItems.findIndex((item) => item.id === itemId);

      if (index <= 0) {
        return currentItems;
      }

      const nextItems = [...currentItems];
      [nextItems[index - 1], nextItems[index]] = [nextItems[index], nextItems[index - 1]];
      return nextItems;
    });
  }, []);

  const handleSave = useCallback(async () => {
    // State updates do not disable the button until React renders again. Guard the
    // mutation synchronously so rapid presses cannot create two checkpoints.
    if (saveInFlightRef.current) {
      return;
    }

    saveInFlightRef.current = true;

    const trimmedLabel = label.trim();
    const trimmedPlaceObject = placeObject.trim();
    const trimmedNotes = notes.trim();
    const trimmedExpectedQrPayload = expectedQrPayload.trim();
    const savedChecklistItems = normalizeChecklistItems(checklistItems);
    const gracePeriod = Number.parseInt(gracePeriodSeconds, 10);
    const nextErrors: FormErrors = {};

    if (!trimmedLabel) {
      nextErrors.label = 'Give it a name first.';
    }

    if (isScanCompletion && !trimmedExpectedQrPayload) {
      nextErrors.expectedQrPayload = 'Scan or choose the exact code this checkpoint should accept.';
    }

    if (isTagCompletion && !tagLink.tagId) {
      saveInFlightRef.current = false;
      setActiveStep(2);
      return;
    }

    const windowError = getWindowError(gracePeriod, attention);
    if (windowError) {
      nextErrors.gracePeriodSeconds = windowError;
    }

    const scheduleError = getOneTimeScheduleError();
    if (scheduleError) {
      nextErrors.schedule = scheduleError;
    }

    if (Object.keys(nextErrors).length > 0) {
      saveInFlightRef.current = false;
      haptics.warning();
      setErrors(nextErrors);
      if (nextErrors.label || nextErrors.gracePeriodSeconds || nextErrors.schedule) {
        setActiveStep(1);
        if (nextErrors.schedule && !nextErrors.label) {
          setExpandedField('schedule');
        } else if (nextErrors.gracePeriodSeconds && !nextErrors.label) {
          setExpandedField('window');
        }
      } else if (nextErrors.expectedQrPayload) {
        setActiveStep(2);
      }
      if (nextErrors.label) {
        focusNameField();
      }
      return;
    }

    setErrors({});
    setIsSaving(true);

    let scheduledAlarmId: string | undefined;
    let scheduledNotificationIds: string[] | undefined;
    let didNavigateAway = false;

    try {
      const store = await readAlarmStore();
      // Another alarm may have arrived from the account while this form was open.
      const newCrowding = isAlarmChosen
        ? readCrowding({ ...start, id: start.id ?? newAlarmIdRef.current ?? undefined }, store.alarms, alarmAccess)
        : null;

      if (newCrowding) {
        setSavedAlarms(store.alarms);
        setActiveStep(1);
        await alert({
          title: 'Only a reminder fits here now',
          description: newCrowding.reason,
          icon: 'notifications-outline',
        });
        return;
      }

      const asked = await askToReach(attention);
      setNotificationPermissionState(
        await getNotificationPermissionState().catch(
          () => (asked.reach === 'nothing' ? 'denied' : notificationPermissionState) as NotificationPermissionState
        )
      );

      if (asked.reach === 'nothing' && !isAlarmChosen) {
        const openSettings = await confirm({
          title: 'Turn on notifications',
          description: 'Enable notifications in Settings, then return here to save this checkpoint.',
          confirmLabel: 'Open Settings',
          cancelLabel: 'Not now',
          icon: 'notifications-outline',
        });
        if (openSettings) void openNotificationSettingsAsync().catch(() => null);
        return;
      }

      // Now, not at 7 in the morning. A no still saves, because there is a button to hold instead.
      const didRefuseSteps = asksForSteps && (await requestSteps()) === 'denied';

      if (!newAlarmIdRef.current) {
        newAlarmIdRef.current = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      }

      // Keep one stable identity for this screen's creation attempt. If a later
      // navigation regression retries the save, persistence can update the same
      // checkpoint instead of inserting another one.
      const alarmId = isEditMode && sourceAlarm ? sourceAlarm.id : newAlarmIdRef.current;
      const nextSocialSettings = buildAlarmSocialSettings({
        selectedCircleId,
        shareMisses,
        shareSuccesses,
        socialMode,
      });
      const baseAlarm: Alarm = {
        id: alarmId,
        hour: time.getHours(),
        minute: time.getMinutes(),
        label: trimmedLabel,
        useCaseType,
        placeObject: trimmedPlaceObject || trimmedLabel,
        notes: trimmedNotes || undefined,
        ...getProofFields(proof, tagLink.tagId),
        expectedQrPayload: isScanCompletion ? trimmedExpectedQrPayload : '',
        proofCodeType: isScanCompletion ? codeType : undefined,
        checklistItems: savedChecklistItems,
        soundId,
        // Where nobody was asked, what was saved before stays, also when that is nothing.
        attention: canChooseAttention ? attention : sourceAlarm?.attention,
        stillUpMinutes,
        repeatSchedule,
        repeatDays: repeatSchedule === 'custom' ? repeatDays : undefined,
        timezone: getDeviceTimezone(),
        scheduleRevision: isEditMode && sourceAlarm ? sourceAlarm.scheduleRevision + 1 : 1,
        gracePeriodSeconds: gracePeriod,
        isActive: true,
        createdAt: isEditMode && sourceAlarm ? sourceAlarm.createdAt : new Date().toISOString(),
        socialSettings: nextSocialSettings,
        lastOutcome: undefined,
      };

      const oneTimeRun =
        repeatSchedule === 'once' ? combineDateAndTime(scheduleDate, time).toISOString() : undefined;
      const scheduled =
        asked.reach === 'nothing'
          ? null
          : await scheduleAlarmNotificationAsync(baseAlarm, oneTimeRun ? { scheduledFor: oneTimeRun } : undefined);
      scheduledAlarmId = alarmId;
      scheduledNotificationIds = scheduled?.notificationIds;

      if (isEditMode && sourceAlarm?.notificationIds) {
        // An alarm that didn't change keeps its rings, and those are in use.
        await cancelAlarmNotificationAsync(
          sourceAlarm.notificationIds.filter((id) => !scheduledNotificationIds?.includes(id))
        );
      }

      const nextAlarm: Alarm = {
        ...baseAlarm,
        notificationIds: scheduled?.notificationIds,
        notificationRegistrations: scheduled?.notificationRegistrations,
        scheduledFor:
          scheduled?.scheduledFor ??
          oneTimeRun ??
          createNextAlarmDateForSchedule(
            baseAlarm.hour,
            baseAlarm.minute,
            getRepeatRule({ repeatSchedule, repeatDays })
          ).toISOString(),
        notificationStrategyKey: scheduled?.strategyKey,
      };

      if (isEditMode && sourceAlarm) {
        await updateAlarm(nextAlarm);
      } else {
        await saveNewAlarm(nextAlarm);
        await trackAnalyticsEvent('recurring_checkpoint_saved', {
          useCaseType,
          repeatSchedule,
          gracePeriodSeconds: gracePeriod,
          completionMethod: nextAlarm.completionMethod,
          checklistItemCount: savedChecklistItems?.length ?? 0,
          creationCountBeforeSave: store.lifetimeAlarmCreations,
          source: isReuseMode ? 'reuse' : 'new',
          socialMode: nextSocialSettings ? 'circle' : 'private',
        });
      }

      if (isFromSetup) {
        await trackAnalyticsEvent('use_case_selected', { source: 'onboarding', useCaseType });
        await finishOnboarding({ isSignedIn: Boolean(user) }).catch(() => null);
      }

      const exactAlarmAccess = await getExactAlarmAccessState();
      const omittedKinds: AlarmNotificationKind[] = scheduled?.omittedKinds ?? [];
      // iOS can refuse an alarm that it allowed the app to set.
      const isRinging = hasRing(scheduled);
      const missingExtras = [
        omittedKinds.includes('urgency') ? 'last call' : null,
        omittedKinds.includes('readiness') ? 'evening prep' : null,
      ].filter((name) => name !== null);
      const warnings = [
        exactAlarmAccess === 'inexact'
          ? 'Exact timing is off, so reminders may arrive late. Turn it on in the You tab, under Notifications.'
          : null,
        asked.reach === 'alarm' && !isRinging
          ? scheduled?.isNothingSet
            ? 'The alarm couldn’t be set, and notifications are off, so nothing can reach you yet. Allow notifications in Settings, and this comes as a reminder.'
            : 'The alarm couldn’t be set, so this comes as a normal notification for now.'
          : null,
        omittedKinds.includes('ring')
          ? 'Your phone has no room for more alarms, so this one may ring less often.'
          : null,
        missingExtras.length > 0
          ? `Your phone’s notification limit is reached, so this checkpoint has no ${missingExtras.join(' or ')}.`
          : null,
        didRefuseSteps ? getWalkFallbackNote('denied') : null,
      ].filter((warning) => warning !== null);

      if (warnings.length > 0) {
        await alert({
          title: 'Checkpoint saved with a warning',
          description: warnings.join(' '),
          icon: 'notifications-outline',
          tone: 'warning',
        });
      }

      if (isAlarmChosen) {
        await explainRefusal(asked);
      }

      // Closing this form while it saves uncovers setup, which still has to make way for Today.
      if (!isFromSetup && !navigation.isFocused()) return;
      didNavigateAway = true;
      const receipt = {
        savedCheckpoint: nextAlarm.id,
        offerAlarmTest: isRinging && (isFromSetup || asked.didAllowAlarms) ? '1' : undefined,
      };
      if (isFromSetup) {
        leaveSetup(
          router,
          (await readPendingCircleInvite()) ? '/circles' : { pathname: '/', params: receipt }
        );
      } else if (returnTo === '/') {
        router.dismissTo({ pathname: returnTo, params: receipt });
      } else if (returnTo === '/alarms') {
        router.dismissTo({ pathname: returnTo, params: { savedCheckpoint: nextAlarm.id } });
      } else {
        router.dismissTo(returnTo);
      }
    } catch (error) {
      // By checkpoint, because an alarm has rings to remove as well.
      if (scheduledAlarmId) {
        await cancelAlarmNotificationsForAlarmAsync(scheduledAlarmId, scheduledNotificationIds).catch(() => null);
      }

      const errorMessage = error instanceof Error ? error.message : 'The checkpoint could not be saved right now.';

      await alert({
        description: errorMessage,
        icon: 'cloud-offline-outline',
        title: 'Checkpoint not saved',
        tone: 'warning',
      });
    } finally {
      saveInFlightRef.current = false;
      if (!didNavigateAway) {
        setIsSaving(false);
      }
    }
  }, [
    alarmAccess,
    alert,
    askToReach,
    asksForSteps,
    attention,
    canChooseAttention,
    confirm,
    checklistItems,
    codeType,
    expectedQrPayload,
    explainRefusal,
    focusNameField,
    getOneTimeScheduleError,
    gracePeriodSeconds,
    isAlarmChosen,
    isEditMode,
    isFromSetup,
    isReuseMode,
    isScanCompletion,
    isTagCompletion,
    label,
    notes,
    notificationPermissionState,
    placeObject,
    proof,
    repeatDays,
    repeatSchedule,
    requestSteps,
    returnTo,
    router,
    navigation,
    scheduleDate,
    selectedCircleId,
    shareMisses,
    shareSuccesses,
    socialMode,
    soundId,
    stillUpMinutes,
    sourceAlarm,
    start,
    tagLink.tagId,
    time,
    useCaseType,
    user,
  ]);

  const isSettingUp = isFirstCheckpoint && !isEditMode;

  useEffect(() => {
    if (isSettingUp) {
      void trackAnalyticsEvent('setup_step_viewed', { step: SETUP_STEP_BY_CREATE_STEP[activeStep] });
    }
  }, [activeStep, isSettingUp]);

  const totalSteps = isScanCompletion || isTagCompletion ? 2 : 1;
  const hasCheckpointName = label.trim().length > 0;
  const linkStepTitle = isTagCompletion ? 'Your tag' : 'Proof code';
  const stepProgressLabel = activeStep === 2 ? linkStepTitle : 'Schedule';
  const stepStageName = activeStep === 2
    ? isTagCompletion ? (tagLink.tagId ? 'Tag linked' : 'Tap it twice') : hasLinkedProofCode ? 'Code linked' : 'Choose a code'
    : totalSteps > 1 ? `Next · ${linkStepTitle}`
    : hasCheckpointName && canSaveCheckpoint ? 'Ready to save' : 'Details';

  // Each step mounts its own scroll view. Reset it after native layout, once
  // per phase, so later keyboard and disclosure layouts keep their position.
  const laidOutStep = useRef<CreateStep | null>(null);
  const handleStepLayout = useCallback(() => {
    if (laidOutStep.current === activeStep) return;
    laidOutStep.current = activeStep;
    const scroll = scrollViewRef.current;
    requestAnimationFrame(() => {
      if (!scroll || scroll !== scrollViewRef.current) return;
      scroll.scrollTo({ y: 0, animated: false });
      AccessibilityInfo.announceForAccessibility(`${stepProgressLabel}. ${stepStageName}.`);
    });
  }, [activeStep, scrollViewRef, stepProgressLabel, stepStageName]);

  const stepProgress = (
    <CreateStepProgress
      current={activeStep}
      label={stepProgressLabel}
      stageName={stepStageName}
      total={totalSteps}
    />
  );

  const blocked = canSaveCheckpoint && reach === 'nothing' && !isAlarmChosen;
  if (blocked) {
    footerButtonLabel = 'Open Settings';
    footerHelperCopy = 'Allow notifications in Settings, then come back to save your reminder.';
  } else if (canSaveCheckpoint && reach === 'reminder' && notificationPermissionState === 'provisional') {
    footerHelperCopy = 'Notifications are delivered quietly. Enable alerts in Settings for sound.';
  }

  return (
    <View style={styles.createRoot}>
      <AppScreen
        key={activeStep}
        contentStyle={styles.screenContent}
        footer={
          activeStep === 2 && shouldShowCameraFallback && scannerPurpose !== 'test' && !hasLinkedProofCode ? null : (
            <View style={styles.bottomFooter}>
              {keyboardVisible ? (
                <FlowFooterButton label="Done" onPress={dismissKeyboard} />
              ) : <>
              {timingBlocked && !blocked ? (
                <Pressable accessibilityRole="button" onPress={() => void openExactAlarmSettingsAsync()}>
                  <Text style={[styles.footerHelperText, { color: colors.accent }]}>Reminders may arrive late. Fix exact timing</Text>
                </Pressable>
              ) : null}
              <FlowFooterButton
                busy={isSaving}
                busyLabel="Saving"
                icon={blocked || canSaveCheckpoint || activeStep !== 2 ? undefined : isTagCompletion ? 'radio-outline' : 'scan'}
                label={footerButtonLabel}
                onPress={
                  blocked ? () => void openNotificationSettingsAsync() : activeStep === 2
                    ? canSaveCheckpoint
                      ? handleSave
                      : () => void (isTagCompletion ? handleTapTag() : handleOpenScanner())
                    : shouldSaveFromDetailsStep
                      ? handleSave
                      : handleContinueToLinkCode
                }
              />
              {footerHelperCopy ? (
                <View style={styles.footerHelper}>
                  <Text style={[styles.footerHelperText, { color: colors.textSoft }]}>{footerHelperCopy}</Text>
                </View>
              ) : null}
              </>}
            </View>
          )
        }
        keyboardAware
        scrollProps={{
          contentInsetAdjustmentBehavior: 'never',
          onLayout: handleStepLayout,
          onScrollBeginDrag: () => releaseScroll.current?.(),
          keyboardDismissMode: Platform.OS === 'ios' ? 'interactive' : 'on-drag',
        }}
        scrollRef={scrollViewRef}>
      <FlowTopBar
        leftAccessibilityLabel={
          activeStep === 2
            ? 'Back to create checkpoint'
            : isFromSetup
              ? 'Back to first checkpoint'
              : 'Close create checkpoint'
        }
        leftIcon={activeStep === 1 && !isFromSetup ? 'close' : 'chevron-back'}
        onLeftPress={activeStep === 1 ? handleCancel : handleReturnToDetailsStep}
        subtitle={
          activeStep !== 2
            ? undefined
            : isTagCompletion ? 'The tag you’ll tap to check in.' : 'Choose the code that proves completion.'
        }
        title={activeStep === 2 ? linkStepTitle : isEditMode ? 'Edit checkpoint' : 'New checkpoint'}
      />

      {totalSteps > 1 && activeStep !== 1 ? stepProgress : null}

      {activeStep === 1 ? (
        <CreateDetailsStep
          scrollRef={scrollViewRef}
          releaseScrollRef={releaseScroll}
          showStepProgress={totalSteps > 1}
          stepProgress={stepProgress}
          alarmBlockedReason={crowding.reason}
          alarmBlockedNote={crowding.noteText}
          attention={attention}
          canChooseAttention={canChooseAttention}
          checklistItems={checklistItems}
          colors={colors}
          canTapTag={isTagReaderAvailable()}
          hasLinkedTag={Boolean(tagLink.tagId)}
          proof={proof}
          savedProof={sourceAlarm ? getProof(sourceAlarm) : null}
          stepAccess={stepAccess}
          errors={errors}
          expandedField={expandedField}
          formattedTime={formattedTime}
          gracePeriodSeconds={gracePeriodSeconds}
          gracePreviewSeconds={gracePreviewSeconds}
          guidedFirstRun={isFirstCheckpoint && !params.prefillCircleId}
          isForCircle={Boolean(params.prefillCircleId)}
          label={label}
          key={nameRevision}
          nameInputRef={nameInputRef}
          proofCodeVerifiedAt={proofCodeVerifiedAt}
          hasLinkedProofCode={hasLinkedProofCode}
          notes={notes}
          onAddChecklistItem={handleAddChecklistItem}
          onAttentionChange={setPickedAttention}
          areNotificationsOff={notificationPermissionState !== 'granted'}
          onStillUpChange={setStillUpMinutes}
          stillUpMinutes={stillUpMinutes}
          onProofChange={setProof}
          onDismissKeyboard={dismissKeyboard}
          onExpectedCodePress={handleContinueToLinkCode}
          onFieldToggle={toggleField}
          onMoveChecklistItemUp={handleMoveChecklistItemUp}
          onRemoveChecklistItem={handleRemoveChecklistItem}
          onGracePeriodChange={(nextValue) => {
            setWindowChoice({ seconds: nextValue, raisedFrom: null });
            setErrors((currentErrors) => ({ ...currentErrors, gracePeriodSeconds: undefined }));
          }}
          onOpenAccount={() => router.push('/account')}
          onOpenCircles={() => router.push('/circles')}
          onLabelChange={(nextValue) => {
            setLabel(nextValue);
            setErrors((currentErrors) => ({ ...currentErrors, label: undefined }));
          }}
          onNameFocus={() => setExpandedField(null)}
          onNotesChange={setNotes}
          globalSoundId={globalSoundId}
          onSoundChange={setSoundId}
          soundId={soundId}
          onPlaceObjectChange={setEnteredPlace}
          onQuickTimeSelect={handleQuickTimeSelect}
          onRepeatScheduleChange={(nextValue) => {
            setRepeatSchedule(nextValue);
            setErrors((currentErrors) => ({ ...currentErrors, schedule: undefined }));
          }}
          onRepeatDayToggle={handleRepeatDayToggle}
          onScheduleDateChange={handleScheduleDateChange}
          onSelectedCircleChange={(id) => {
            if (id !== selectedCircleId) {
              setShareMisses(false);
              setShareSuccesses(false);
              setSelectedCircleId(id);
            }
          }}
          onShareMissesToggle={handleShareMissesToggle}
          onShareSuccessesToggle={handleShareSuccessesToggle}
          onSocialModeChange={handleSocialModeChange}
          onTemplateSelect={(nextUseCaseType) => {
            const defaults = getCheckpointTemplateDefaults(nextUseCaseType);
            setUseCaseType(defaults.useCaseType);
            setRepeatSchedule(defaults.repeatSchedule === 'once' ? 'daily' : defaults.repeatSchedule);
            setWindowChoice({
              seconds: String(isFirstCheckpoint ? FIRST_RUN_GRACE_SECONDS : defaults.gracePeriodSeconds),
              raisedFrom: null,
            });
            setFittedAttention(null);
            // Follow the new routine's suggestion unless this checkpoint already has its own way to finish.
            if (
              !isEditMode &&
              !hasLinkedProofCode &&
              !tagLink.tagId &&
              proof === getDefaultProof(useCaseType, { canWalk: stepAccess !== 'unavailable' })
            ) {
              setProof(getDefaultProof(nextUseCaseType, { canWalk: stepAccess !== 'unavailable' }));
            }
            if (!label.trim() || label === selectedTemplate.defaultLabel) {
              replaceName(defaults.label);
            }
            if (!placeObject.trim()) {
              setEnteredPlace(null);
            }
            setErrors((currentErrors) => ({ ...currentErrors, gracePeriodSeconds: undefined }));
          }}
          placeObject={placeObject}
          repeatDays={repeatDays}
          repeatSchedule={repeatSchedule}
          scheduleDate={scheduleDate}
          scheduleDateLabel={scheduleDateLabel}
          selectedTemplate={selectedTemplate}
          selectedCircleId={selectedCircleId}
          shareMisses={shareMisses}
          shareSuccesses={shareSuccesses}
          socialCircles={socialCircles}
          socialCirclesError={socialCirclesError}
          socialMode={socialMode}
          socialSessionState={{
            configured: isSocialConfigured,
            isLoading:
              isSocialSessionLoading ||
              isLoadingSocialCircles ||
              (isProfileUnavailable && isProfileLoading),
            isProfileComplete,
            isProfileUnavailable,
            onRetryProfile: () => {
              void refreshProfile();
            },
            signedIn: Boolean(user?.id),
          }}
          showsAlarmAccessNote={isAlarmChosen && alarmAccess === 'denied'}
          time={time}
          windowRaisedFrom={windowChoice.raisedFrom}
        />
      ) : isTagCompletion ? (
        <TagLinkStep link={tagLink} onClear={() => setTagLink({})} onUseConfirmInstead={handleUseConfirmInstead} />
      ) : (
        <LinkCodeStep
          codeType={codeType}
          cameraFallbackActionLabel={cameraFallbackActionLabel}
          cameraFallbackTitle={cameraFallbackTitle}
          colors={colors}
          error={errors.expectedQrPayload}
          expectedQrPayload={expectedQrPayload}
          isScannerEnabled={isScannerEnabled}
          isScannerVisible={isScannerVisible}
          linkMode={linkMode}
          savedCodePresets={savedCodePresets}
          selectedSavedCodePresetId={selectedSavedCodePresetId}
          onBarcodeScanned={handleBarcodeScanned}
          onCameraFallbackAction={handleCameraFallbackAction}
          onClearCode={handleClearProofCode}
          isPreparingSticker={isPreparingSticker}
          onHideScanner={() => setIsScannerVisible(false)}
          onMakeCode={handleMakeCode}
          onSticker={(action) => void handleSticker(action)}
          stickerLabel={stickerLabel}
          onOpenSavedCodes={handleOpenSavedCodes}
          onOpenScanner={handleOpenScanner}
          onEndPractice={() => {
            setIsScannerVisible(false);
            setScannerPurpose('link');
            setScannerMessage('');
          }}
          onScannerLayout={(y) => scrollViewRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: false })}
          onOpenTestScanner={handleOpenTestScanner}
          onUseConfirmInstead={handleUseConfirmInstead}
          onUseSavedCode={handleUseSavedProofCode}
          permissionGranted={Boolean(permission?.granted)}
          proofCodeCapturedAt={proofCodeCapturedAt}
          proofCodeVerifiedAt={proofCodeVerifiedAt}
          scannerMessage={scannerMessage}
          scannerPurpose={scannerPurpose}
          shouldShowCameraFallback={shouldShowCameraFallback}
        />
      )}
      </AppScreen>
    </View>
  );
}

function CreateDetailsStep({
  canTapTag,
  hasLinkedTag,
  onProofChange,
  proof,
  savedProof,
  stepAccess,
  scrollRef,
  releaseScrollRef,
  showStepProgress,
  stepProgress,
  alarmBlockedNote,
  alarmBlockedReason,
  attention,
  canChooseAttention,
  checklistItems,
  colors,
  errors,
  expandedField,
  formattedTime,
  gracePeriodSeconds,
  gracePreviewSeconds,
  globalSoundId,
  guidedFirstRun = false,
  isForCircle,
  hasLinkedProofCode,
  label,
  nameInputRef,
  notes,
  onAddChecklistItem,
  onAttentionChange,
  areNotificationsOff,
  onStillUpChange,
  stillUpMinutes = 0,
  onDismissKeyboard,
  onExpectedCodePress,
  onFieldToggle,
  onMoveChecklistItemUp,
  onRemoveChecklistItem,
  onGracePeriodChange,
  onOpenAccount,
  onOpenCircles,
  onLabelChange,
  onNameFocus,
  onNotesChange,
  onPlaceObjectChange,
  onQuickTimeSelect,
  onRepeatDayToggle,
  onRepeatScheduleChange,
  onScheduleDateChange,
  onSelectedCircleChange,
  onShareMissesToggle,
  onShareSuccessesToggle,
  onSocialModeChange,
  onSoundChange,
  onTemplateSelect,
  placeObject,
  proofCodeVerifiedAt,
  repeatDays,
  repeatSchedule,
  scheduleDate,
  scheduleDateLabel,
  selectedCircleId,
  selectedTemplate,
  shareMisses,
  shareSuccesses,
  showsAlarmAccessNote,
  socialCircles,
  socialCirclesError,
  socialMode,
  socialSessionState,
  soundId,
  time,
  windowRaisedFrom,
}: {
  /** The reason, also while it slides away. */
  alarmBlockedNote: string;
  /** Why only a reminder is possible at this time. Empty when an alarm is too. */
  alarmBlockedReason: string;
  attention: CheckpointAttention;
  /** False on phones that can’t ring. */
  canChooseAttention: boolean;
  checklistItems: ChecklistItem[];
  colors: ReturnType<typeof getAppColors>;
  canTapTag: boolean;
  hasLinkedTag: boolean;
  onProofChange: (value: CheckpointProof) => void;
  proof: CheckpointProof;
  /** How the checkpoint being edited or copied is finished. It stays a choice, also on a phone that can't do it. */
  savedProof: CheckpointProof | null;
  stepAccess: StepAccess;
  errors: FormErrors;
  scrollRef: AnimatedRef<ScrollViewInstance>;
  /** Filled in here, called when the user starts to drag the page. */
  releaseScrollRef: RefObject<(() => void) | null>;
  showStepProgress: boolean;
  stepProgress: ReactNode;
  expandedField: ExpandedField;
  formattedTime: string;
  gracePeriodSeconds: string;
  gracePreviewSeconds: number;
  globalSoundId: NotificationSoundId;
  guidedFirstRun?: boolean;
  /** Opened to add a checkpoint to a circle: show who sees it first. */
  isForCircle: boolean;
  hasLinkedProofCode: boolean;
  label: string;
  nameInputRef: RefObject<TextInputInstance | null>;
  notes: string;
  onAddChecklistItem: (label: string) => boolean;
  onAttentionChange: (value: CheckpointAttention) => void;
  areNotificationsOff: boolean;
  onStillUpChange: (value: StillUpMinutes) => void;
  stillUpMinutes?: StillUpMinutes;
  onDismissKeyboard: () => void;
  onExpectedCodePress: () => void;
  onFieldToggle: (field: NonNullable<ExpandedField>) => void;
  onMoveChecklistItemUp: (itemId: string) => void;
  onRemoveChecklistItem: (itemId: string) => void;
  onGracePeriodChange: (value: string) => void;
  onOpenAccount: () => void;
  onOpenCircles: () => void;
  onLabelChange: (value: string) => void;
  onNameFocus: () => void;
  onNotesChange: (value: string) => void;
  onPlaceObjectChange: (value: string) => void;
  onQuickTimeSelect: (date: Date, options?: { relative?: boolean }) => void;
  onRepeatDayToggle: (day: RepeatWeekday) => void;
  onRepeatScheduleChange: (value: RepeatSchedule) => void;
  onScheduleDateChange: (date: Date) => void;
  onSelectedCircleChange: (value: string) => void;
  onShareMissesToggle: () => void;
  onShareSuccessesToggle: () => void;
  onSocialModeChange: (value: SocialMode) => void;
  onSoundChange: (value: NotificationSoundId | undefined) => void;
  onTemplateSelect: (value: UseCaseType) => void;
  placeObject: string;
  proofCodeVerifiedAt: string | null;
  repeatDays: RepeatWeekday[];
  repeatSchedule: RepeatSchedule;
  scheduleDate: Date;
  scheduleDateLabel: string;
  selectedCircleId: string | null;
  selectedTemplate: ReturnType<typeof getCheckpointTemplate>;
  shareMisses: boolean;
  shareSuccesses: boolean;
  /** An alarm was chosen, and iOS doesn't allow them. */
  showsAlarmAccessNote: boolean;
  socialCircles: SocialCircleSummary[];
  socialCirclesError: string;
  socialMode: SocialMode;
  socialSessionState: {
    configured: boolean;
    isLoading: boolean;
    isProfileComplete: boolean;
    isProfileUnavailable: boolean;
    onRetryProfile: () => void;
    signedIn: boolean;
  };
  soundId: NotificationSoundId | undefined;
  time: Date;
  /** The seconds it had before choosing an alarm made it longer. */
  windowRaisedFrom: string | null;
}) {
  const largeText = useWindowDimensions().fontScale >= 1.3;
  const canAskStillUp = useCanAskStillUp();
  const [initialName] = useState(label);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const { headroomStyle, report: reportDisclosure } = useDisclosureScroll(scrollRef, releaseScrollRef);
  const [isDateCalendarVisible, setIsDateCalendarVisible] = useState(false);
  const timeButton = useRef<ViewInstance>(null);
  const [isTimePickerVisible, setIsTimePickerVisible] = useState(false);
  const colorScheme = useColorScheme();
  const today = startOfLocalDay(new Date());
  const tomorrow = addLocalDays(today, 1);
  const maximumScheduleDate = addLocalDays(today, MAX_ONE_TIME_DAYS_AHEAD);
  const isCustomScheduleDate = !isSameLocalDay(scheduleDate, today) && !isSameLocalDay(scheduleDate, tomorrow);
  const activeRepeatDays = getRepeatRuleDays(getRepeatRule({ repeatSchedule, repeatDays }));
  // Keeps the day buttons as they were while they slide away for a one-time checkpoint.
  const [lastRepeatDays, setLastRepeatDays] = useState(activeRepeatDays);
  if (activeRepeatDays && activeRepeatDays.join() !== lastRepeatDays?.join()) setLastRepeatDays(activeRepeatDays);
  const shownRepeatDays = activeRepeatDays ?? lastRepeatDays ?? [];
  // The iOS inline calendar stays open after a pick on purpose: unmounting it in
  // the same tap leaves the recycled native view with a stale selection (its
  // date prop never catches up), so the next open could not re-pick that day.
  // It closes via the Today/Tomorrow chips or by tapping the date chip again.
  const handleScheduleDatePicked = (event: DateTimePickerEvent, selectedDate?: Date) => {
    if (event.type !== 'set' || !selectedDate) {
      return;
    }
    onScheduleDateChange(selectedDate);
  };
  const openTimePicker = () => {
    Keyboard.dismiss();
    haptics.selection();

    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        mode: 'time',
        onChange: (event, selectedTime) => {
          if (event.type === 'set' && selectedTime) {
            onQuickTimeSelect(selectedTime);
          }
        },
        value: time,
      });
      return;
    }

    setIsTimePickerVisible(true);
  };
  const openScheduleDatePicker = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        maximumDate: maximumScheduleDate,
        minimumDate: today,
        mode: 'date',
        onChange: handleScheduleDatePicked,
        value: scheduleDate,
      });
      return;
    }
    setIsDateCalendarVisible((isVisible) => !isVisible);
  };
  const startNoun = canChooseAttention && attention === 'alarm' ? 'alarm' : 'reminder';
  // Alarms use the bundled alarm tone. This one is only for reminders.
  const showsSound = startNoun === 'reminder' || showsAlarmAccessNote;
  const minGraceSeconds = getMinGraceSeconds(attention);
  const raisedNote =
    windowRaisedFrom === null
      ? ''
      : `Now ${formatGracePeriodLabel(minGraceSeconds)} instead of ${formatGracePeriodLabel(
          Number.parseInt(windowRaisedFrom, 10)
        )}, so the alarm can ring again.`;
  const windowNote = startNoun === 'alarm' && !showsAlarmAccessNote && getRepeatRingOffsets(gracePreviewSeconds).length
    ? 'If you leave an alarm on screen, the next one may be silent. Tap Stop to allow another ring.'
    : raisedNote;
  // The routine's suggested way to finish comes first.
  const canWalk = stepAccess !== 'unavailable';
  const suggestedProof = getDefaultProof(selectedTemplate.id, { canWalk });
  const proofOptions = [suggestedProof, ...PROOF_ORDER.filter((option) => option !== suggestedProof)].filter(
    (option) =>
      option === savedProof || (option === 'walk' ? canWalk : option === 'tag' ? canTapTag : true)
  );
  const needsLink = proof === 'scan' || proof === 'tag';
  const isLinked = proof === 'tag' ? hasLinkedTag : hasLinkedProofCode;
  const isCodeTested = proof === 'scan' && Boolean(proofCodeVerifiedAt);
  const walkNote =
    getWalkFallbackNote(stepAccess) ??
    'Keep your phone with you. Steps count from the start, also while it’s locked. If it can’t count them, you’ll hold a button instead.';
  const selectedCircleName = findCircleName(socialCircles, selectedCircleId ?? undefined);
  const accountabilityValue =
    socialMode === 'circle' && selectedCircleId && (shareMisses || shareSuccesses)
      ? selectedCircleName ?? 'Shared circle'
      : 'Private';
  const accountabilityDescription =
    socialMode === 'circle' && selectedCircleId && (shareMisses || shareSuccesses)
      ? getSharedOutcomeLabel({ circleId: selectedCircleId, shareMisses, shareSuccesses })
      : 'Not shared';
  const accountabilityRow = (
    <CreateFieldRow
      description={accountabilityDescription}
      expanded={expandedField === 'accountability'}
      onPress={() => onFieldToggle('accountability')}
      title="Accountability"
      value={accountabilityValue}>
      <AccountabilityEditor
        circles={socialCircles}
        colors={colors}
        error={socialCirclesError}
        onOpenAccount={onOpenAccount}
        onOpenCircles={onOpenCircles}
        onSelectedCircleChange={onSelectedCircleChange}
        onShareMissesToggle={onShareMissesToggle}
        onShareSuccessesToggle={onShareSuccessesToggle}
        onSocialModeChange={onSocialModeChange}
        selectedCircleId={selectedCircleId}
        sessionState={socialSessionState}
        shareMisses={shareMisses}
        shareSuccesses={shareSuccesses}
        socialMode={socialMode}
      />
    </CreateFieldRow>
  );

  const form = (
    <Animated.View style={[styles.detailsLayout, headroomStyle]}>
      <View>
        {/* Choosing a code adds a step while this form is in use, so it must not push the form down. */}
        <DisclosureContent expanded={showStepProgress} keepsPlaceBelow>
          <View style={styles.stepProgressBlock}>{stepProgress}</View>
        </DisclosureContent>
        <View style={styles.detailsLayout}>
          <View style={styles.nameSection}>
            <AppInput
              autoCapitalize="sentences"
              error={errors.label}
              accessibilityLabel="Checkpoint name"
              maxLength={MAX_CHECKPOINT_NAME_LENGTH}
              onChangeText={onLabelChange}
              onFocus={() => {
                onNameFocus();
                setShowMoreOptions(false);
              }}
              placeholder="Checkpoint name"
              variant="title"
              ref={nameInputRef}
              defaultValue={initialName}
              autoCorrect={false}
              onEndEditing={(event) => onLabelChange(event.nativeEvent.text)}
            />
          </View>
        </View>
      </View>

      <View style={styles.timeSection}>
        <Pressable
          ref={timeButton}
          accessibilityHint="Opens the time picker"
          accessibilityLabel={`Time, ${formattedTime}`}
          accessibilityRole="button"
          onPress={openTimePicker}
          style={({ pressed }) => [styles.timeButton, pressed && styles.pressed]}>
          <RollingClock color={colors.text} kerned maxFontScale={1.1} size={formattedTime.length > 5 ? 84 : 92}>
            {formattedTime}
          </RollingClock>
          <TimeGlyph minutes={time.getHours() * 60 + time.getMinutes()} size={62} />
        </Pressable>
        <ScrollView
          contentContainerStyle={styles.quickTimeRow}
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          style={styles.quickTimeScroll}>
          {QUICK_TIME_PRESETS.map((preset) => {
            const isSelected =
              preset.kind === 'fixed' &&
              time.getHours() === preset.hour &&
              time.getMinutes() === preset.minute;
            const isRelative = preset.kind === 'relative';
            const presetLabel = isRelative ? preset.label : new Date(2000, 0, 1, preset.hour, preset.minute)
              .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

            return (
              <Pressable
                accessibilityLabel={
                  preset.kind === 'relative'
                    ? `Set time to ${preset.offsetMinutes} minutes from now`
                    : `Set time to ${presetLabel}`
                }
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                key={preset.id}
                onPress={() => {
                  Keyboard.dismiss();
                  haptics.selection();
                  if (preset.kind === 'relative') {
                    const nextDate = new Date(Date.now() + preset.offsetMinutes * 60_000);
                    nextDate.setSeconds(0, 0);
                    onQuickTimeSelect(nextDate, { relative: true });
                  } else {
                    const nextDate = new Date(time);
                    nextDate.setHours(preset.hour, preset.minute, 0, 0);
                    onQuickTimeSelect(nextDate);
                  }
                }}
                style={({ pressed }) => [styles.quickTime, pressed && styles.pressed]}>
                <Text
                  style={[
                    styles.quickTimeLabel,
                    {
                      color: isSelected ? colors.text : colors.textSoft,
                      fontWeight: isSelected ? '600' : '500',
                    },
                  ]}>
                  {presetLabel}
                </Text>
                <View
                  style={[styles.quickTimeIndex, { backgroundColor: isSelected ? colors.accent : 'transparent' }]}
                />
              </Pressable>
            );
          })}
        </ScrollView>
        {errors.schedule ? (
          <View
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            style={[styles.scheduleErrorBanner, { backgroundColor: colors.dangerSurface }]}>
            <Text style={[styles.errorText, styles.scheduleErrorText, { color: colors.danger }]}>{errors.schedule}</Text>
          </View>
        ) : null}
        {Platform.OS === 'android' ? null : (
          <DateTimeSheet
            returnFocusRef={timeButton}
            confirmLabel="Set time"
            mode="time"
            onClose={() => setIsTimePickerVisible(false)}
            onConfirm={(nextTime) => {
              setIsTimePickerVisible(false);
              onQuickTimeSelect(nextTime);
            }}
            title="Time"
            value={time}
            visible={isTimePickerVisible}
          />
        )}
      </View>

      {canChooseAttention ? (
        <View>
          <AttentionPicker alarmBlockedReason={alarmBlockedReason} onChange={onAttentionChange} value={attention} />
          <DisclosureContent expanded={alarmBlockedReason !== ''}>
            <View style={styles.attentionNote}>
              <AlarmCrowdedNote text={alarmBlockedNote} />
            </View>
          </DisclosureContent>
          <DisclosureContent expanded={showsAlarmAccessNote}>
            <View style={styles.attentionNote}>
              <AlarmAccessNote />
            </View>
          </DisclosureContent>
          <DisclosureContent expanded={canAskStillUp && attention === 'alarm'}>
            <View style={styles.stillUp}>
              <Text accessibilityRole="header" style={[styles.stillUpTitle, { color: colors.text }]}>
                Check I’m still up
              </Text>
              <View style={styles.optionGrid}>
                {STILL_UP_CHOICES.map((minutes) => (
                  <OptionChip
                    key={minutes}
                    onPress={() => onStillUpChange(minutes)}
                    selected={stillUpMinutes === minutes}
                    style={[styles.stillUpChip, largeText && { flexBasis: '40%' }]}
                    title={getStillUpChoiceLabel(minutes)}
                  />
                ))}
              </View>
              <Text style={[styles.stillUpHelp, { color: colors.textSoft }]}>
                {describeStillUpChoice(stillUpMinutes, areNotificationsOff)}
              </Text>
            </View>
          </DisclosureContent>
        </View>
      ) : null}

      <View style={[styles.fieldList, { borderTopColor: colors.line }]}>
        {isForCircle ? accountabilityRow : null}
        <CreateFieldRow
          description={repeatSchedule === 'once' ? 'Runs once on the day you pick' : 'Which days this runs'}
          expanded={expandedField === 'schedule'}
          onPress={() => onFieldToggle('schedule')}
          title="Repeat"
          value={repeatSchedule === 'once' ? scheduleDateLabel : getRepeatLabel(repeatSchedule, repeatDays)}>
          <View>
            <View style={styles.optionGrid}>
              {REPEAT_OPTIONS.map((option) => (
                <OptionChip
                  key={option.value}
                  onPress={() => onRepeatScheduleChange(option.value)}
                  selected={repeatSchedule === option.value}
                  style={largeText ? { flexBasis: '100%' } : styles.repeatOptionChip}
                  title={option.label}
                />
              ))}
            </View>
            <DisclosureContent expanded={Boolean(activeRepeatDays)}>
              <View style={styles.editorBlock}>
                <Text style={[styles.editorLabel, { color: colors.textSoft }]}>On these days</Text>
                <View accessibilityRole="toolbar" style={[styles.weekdayRow, largeText && { flexWrap: 'wrap', justifyContent: 'flex-start' }]}>
                  {DISPLAY_WEEKDAY_ORDER.map((day) => {
                    const isOn = shownRepeatDays.includes(day);
                    const isLastOn = isOn && shownRepeatDays.length === 1;

                    return (
                      <Pressable
                        accessibilityHint={isLastOn ? 'At least one day stays selected' : undefined}
                        accessibilityLabel={WEEKDAY_FULL_NAMES[day]}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: isOn, disabled: isLastOn }}
                        key={day}
                        onPress={() => {
                          if (isLastOn) {
                            haptics.warning();
                            return;
                          }

                          Keyboard.dismiss();
                          haptics.selection();
                          onRepeatDayToggle(day);
                        }}
                        style={({ pressed }) => [
                          styles.weekdayToggle,
                          largeText && { flex: 0, width: 46, height: 46 },
                          {
                            backgroundColor: isOn ? colors.primary : colors.card,
                          },
                          pressed && styles.pressed,
                        ]}>
                        <Text maxFontSizeMultiplier={1.6} style={[styles.weekdayToggleText, { color: isOn ? colors.primaryText : colors.text }]}>
                          {WEEKDAY_TOGGLE_LETTERS[day]}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </DisclosureContent>
            <DisclosureContent expanded={repeatSchedule === 'once'}>
              <View style={styles.editorBlock}>
                <Text style={[styles.editorLabel, { color: colors.textSoft }]}>Date</Text>
                <View style={styles.optionGrid}>
                  <OptionChip
                    onPress={() => {
                      setIsDateCalendarVisible(false);
                      onScheduleDateChange(today);
                    }}
                    selected={isSameLocalDay(scheduleDate, today)}
                    title="Today"
                  />
                  <OptionChip
                    onPress={() => {
                      setIsDateCalendarVisible(false);
                      onScheduleDateChange(tomorrow);
                    }}
                    selected={isSameLocalDay(scheduleDate, tomorrow)}
                    title="Tomorrow"
                  />
                  <OptionChip
                    onPress={openScheduleDatePicker}
                    selected={isCustomScheduleDate}
                    title={isCustomScheduleDate ? scheduleDateLabel : 'Pick date…'}
                  />
                </View>
              </View>
              {Platform.OS === 'ios' ? (
                <DisclosureContent expanded={isDateCalendarVisible}>
                  <DateTimePicker
                    accentColor={colors.primary}
                    display="inline"
                    maximumDate={maximumScheduleDate}
                    minimumDate={today}
                    mode="date"
                    onChange={handleScheduleDatePicked}
                    themeVariant={colorScheme === 'dark' ? 'dark' : 'light'}
                    value={scheduleDate}
                  />
                </DisclosureContent>
              ) : null}
            </DisclosureContent>
          </View>
        </CreateFieldRow>

        <CreateFieldRow
          description={
            needsLink
              ? `How long you have to reach the ${proof === 'tag' ? 'tag' : 'code'} after the ${startNoun}`
              : `How long you have to check in after the ${startNoun}`
          }
          expanded={expandedField === 'window'}
          note={windowNote}
          onPress={() => onFieldToggle('window')}
          title="Time to check in"
          value={formatGracePeriodLabel(gracePreviewSeconds || 0)}>
          <View style={styles.optionGrid}>
            {GRACE_PRESET_OPTIONS.filter((option) => option.value >= minGraceSeconds).map((option) => (
              <OptionChip
                key={option.value}
                onPress={() => onGracePeriodChange(String(option.value))}
                selected={Number.parseInt(gracePeriodSeconds, 10) === option.value}
                title={option.label}
              />
            ))}
          </View>
          <AppInput
            error={errors.gracePeriodSeconds}
            helper={attention === 'alarm' ? 'Minimum 300 seconds (5 min)' : 'Minimum 15 seconds'}
            keyboardType="number-pad"
            label="Custom seconds"
            onChangeText={onGracePeriodChange}
            placeholder="600"
            value={gracePeriodSeconds}
          />
        </CreateFieldRow>

        <CreateFieldRow
          // The other rows have no full stop, and VoiceOver adds one.
          description={PROOF_OPTIONS[proof].description.replace(/\.$/, '')}
          expanded={expandedField === 'completion'}
          onPress={() => onFieldToggle('completion')}
          title="How you finish"
          value={PROOF_OPTIONS[proof].title}>
          <View>
            <OptionCards
              label="How you finish"
              onChange={onProofChange}
              options={proofOptions.map((value) => ({ value, ...PROOF_OPTIONS[value] }))}
              value={proof}
            />
            <DisclosureContent expanded={proof === 'walk'}>
              <View style={styles.editorBlock}>
                <Text style={[styles.completionCautionText, { color: colors.textSoft }]}>{walkNote}</Text>
                {stepAccess === 'denied' ? (
                  <AppButton
                    label="Open Settings"
                    onPress={() => void Linking.openSettings().catch(() => null)}
                    size="compact"
                    variant="secondary"
                  />
                ) : null}
              </View>
            </DisclosureContent>
            <DisclosureContent expanded={proof === 'tag' && !canTapTag}>
              <View style={styles.editorBlock}>
                <Text style={[styles.completionCautionText, { color: colors.textSoft }]}>{TAG_FALLBACK_NOTE}</Text>
              </View>
            </DisclosureContent>
            <DisclosureContent expanded={proof === 'confirm' && Boolean(selectedTemplate.confirmCaution)}>
              <View style={styles.editorBlock}>
                <View style={[styles.completionCaution, { backgroundColor: colors.warningSurface }]}>
                  <Text style={[styles.completionCautionText, { color: colors.textSoft }]}>
                    {selectedTemplate.confirmCaution} You will hold the button to confirm.
                  </Text>
                </View>
              </View>
            </DisclosureContent>
          </View>
        </CreateFieldRow>

        <DisclosureContent expanded={needsLink}>
          <CreateFieldRow
            description={
              isLinked
                ? isCodeTested
                  ? 'Tested and ready'
                  : 'Ready to use'
                : proof === 'tag' ? 'Tap the tag you want to use' : 'Scan any code'
            }
            expanded={false}
            onPress={() => {
              onDismissKeyboard();
              onExpectedCodePress();
            }}
            title={proof === 'tag' ? 'Your tag' : 'Proof code'}
            value={isLinked ? (isCodeTested ? 'Tested' : 'Linked') : 'Add'}
          />
        </DisclosureContent>

        <CreateFieldRow
          description="Things to tick off before you finish"
          expanded={expandedField === 'checklist'}
          onPress={() => onFieldToggle('checklist')}
          title="Checklist"
          value={
            checklistItems.length > 0
              ? `${checklistItems.length} item${checklistItems.length === 1 ? '' : 's'}`
              : 'Optional'
          }>
          <ChecklistEditor
            colors={colors}
            items={checklistItems}
            onAdd={onAddChecklistItem}
            onMoveUp={onMoveChecklistItemUp}
            onRemove={onRemoveChecklistItem}
            suggestions={selectedTemplate.checklistSuggestions}
          />
        </CreateFieldRow>
      </View>

      <MoreOptionsDisclosure
        expanded={showMoreOptions}
        onToggle={() => {
          onDismissKeyboard();
          setShowMoreOptions((currentValue) => !currentValue);
        }}
        subtitle={
          `Category, ${showsSound ? 'sound, ' : ''}${guidedFirstRun || isForCircle ? '' : 'sharing, '}location, and notes`
        }>
        <View>
          <CreateFieldRow
            description="Sets the suggestions you see"
            expanded={expandedField === 'category'}
            onPress={() => onFieldToggle('category')}
            title="Category"
            value={selectedTemplate.title}>
            <View style={styles.optionGrid}>
              {CHECKPOINT_TEMPLATES.map((template) => (
                <OptionChip
                  key={template.id}
                  onPress={() => onTemplateSelect(template.id)}
                  selected={template.id === selectedTemplate.id}
                  title={template.shortTitle}
                />
              ))}
            </View>
          </CreateFieldRow>

          {showsSound ? (
            <CreateFieldRow
              description="Just for this checkpoint"
              expanded={expandedField === 'sound'}
              onPress={() => onFieldToggle('sound')}
              title="Sound"
              value={soundId ? getNotificationSoundOption(soundId).label : 'Same as the rest'}>
              <SoundscapePicker inheritFrom={globalSoundId} onChange={onSoundChange} value={soundId} />
            </CreateFieldRow>
          ) : null}

          {!guidedFirstRun && !isForCircle ? accountabilityRow : null}

          <CreateFieldRow
            description={proof === 'scan' ? 'Where the proof code lives' : proof === 'tag' ? 'Where the tag is' : 'Where you do it'}
            expanded={expandedField === 'place'}
            onPress={() => onFieldToggle('place')}
            title="Place or object"
            value={placeObject.trim() || 'Optional'}>
            <AppInput
              autoCapitalize="words"
              label="Place or object"
              onChangeText={onPlaceObjectChange}
              placeholder="Mailbox, front door..."
              value={placeObject}
            />
          </CreateFieldRow>

          <CreateFieldRow
            description="Anything useful to remember"
            expanded={expandedField === 'notes'}
            onPress={() => onFieldToggle('notes')}
            title="Notes"
            value={notes.trim() ? 'Added' : 'Optional'}>
            <AppInput
              label="Notes"
              multiline
              onChangeText={onNotesChange}
              placeholder="Outside by the front entrance."
              value={notes}
            />
          </CreateFieldRow>
        </View>
      </MoreOptionsDisclosure>
    </Animated.View>
  );

  return <DisclosureReport.Provider value={reportDisclosure}>{form}</DisclosureReport.Provider>;
}

function LinkCodeStep({
  codeType,
  cameraFallbackActionLabel,
  cameraFallbackTitle,
  colors,
  error,
  expectedQrPayload,
  isPreparingSticker,
  isScannerEnabled,
  isScannerVisible,
  linkMode,
  savedCodePresets,
  selectedSavedCodePresetId,
  onBarcodeScanned,
  onCameraFallbackAction,
  onClearCode,
  onHideScanner,
  onMakeCode,
  onOpenSavedCodes,
  onOpenScanner,
  onEndPractice,
  onScannerLayout,
  onOpenTestScanner,
  onSticker,
  onUseConfirmInstead,
  onUseSavedCode,
  permissionGranted,
  proofCodeCapturedAt,
  proofCodeVerifiedAt,
  scannerMessage,
  scannerPurpose,
  shouldShowCameraFallback,
  stickerLabel,
}: {
  codeType: AlarmProofCodeType;
  cameraFallbackActionLabel: string;
  cameraFallbackTitle: string;
  colors: ReturnType<typeof getAppColors>;
  error?: string;
  expectedQrPayload: string;
  isScannerEnabled: boolean;
  isScannerVisible: boolean;
  linkMode: LinkMode;
  savedCodePresets: CheckpointPreset[];
  selectedSavedCodePresetId: string | null;
  onBarcodeScanned: (result: BarcodeScanningResult) => void;
  onCameraFallbackAction: () => void;
  onClearCode: () => void;
  isPreparingSticker: boolean;
  onHideScanner: () => void;
  onMakeCode: () => void;
  onSticker: (action: 'print' | 'share') => void;
  stickerLabel: string;
  onOpenSavedCodes: () => void;
  onOpenScanner: () => void;
  onEndPractice: () => void;
  onScannerLayout: (y: number) => void;
  onOpenTestScanner: () => void;
  onUseConfirmInstead: () => void;
  onUseSavedCode: (preset: CheckpointPreset) => void;
  permissionGranted: boolean;
  proofCodeCapturedAt: string | null;
  proofCodeVerifiedAt: string | null;
  scannerMessage: string;
  scannerPurpose: ScannerPurpose;
  shouldShowCameraFallback: boolean;
}) {
  const [isTorchEnabled, setIsTorchEnabled] = useState(false);
  const [walkingTo, setWalkingTo] = useState('');
  const walking = Boolean(walkingTo && walkingTo === expectedQrPayload);
  useEffect(() => setWalkingTo(''), [expectedQrPayload, proofCodeVerifiedAt]);
  const selectedSavedCodePreset = savedCodePresets.find((preset) => preset.id === selectedSavedCodePresetId) ?? null;
  const isMade = isMadeCode(expectedQrPayload);

  useEffect(() => {
    if (!isScannerVisible) {
      setIsTorchEnabled(false);
    }
  }, [isScannerVisible]);

  return (
    <>
      {shouldShowCameraFallback && scannerPurpose !== 'test' ? (
        <FlowPanel tone="warning">
          <Text accessibilityRole="alert" style={[TextPresets.label, { color: colors.text }]}>{cameraFallbackTitle}</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Enable camera access to scan, or check in without a code.
          </Text>
          <AppButton label={cameraFallbackActionLabel} onPress={onCameraFallbackAction} size="compact" />
          <AppButton label="Just confirm for now" onPress={onUseConfirmInstead} size="compact" variant="secondary" />
        </FlowPanel>
      ) : null}
      <View style={[styles.linkModeList, { borderTopColor: colors.line }]}>
        <LinkModeTile
          glyph="scan-outline"
          label="Scan any code"
          onPress={onOpenScanner}
          selected={linkMode === 'scan'}
        />
        <LinkModeTile
          glyph="bookmark-outline"
          label="Use saved code"
          onPress={onOpenSavedCodes}
          selected={linkMode === 'saved'}
        />
        <LinkModeTile
          glyph="print-outline"
          label="Make a code"
          onPress={onMakeCode}
          selected={linkMode === 'make'}
        />
      </View>

      {linkMode === 'saved' ? (
        <FlowPanel>
          <FlowSectionLabel>Saved codes</FlowSectionLabel>
          {savedCodePresets.length > 0 ? savedCodePresets.map((preset) => {
            const isSelected = selectedSavedCodePresetId === preset.id;

            return (
              <FlowListRow
                grouped
                key={preset.id}
                description={`${buildSavedCodeId(preset.expectedQrPayload)} · Last used ${new Date(
                  preset.lastUsedAt
                ).toLocaleDateString([], {
                  month: 'short',
                  day: 'numeric',
                })}`}
                leading={
                  <Ionicons
                    color={isSelected ? colors.success : colors.primary}
                    name={isSelected ? 'checkmark-circle' : 'bookmark-outline'}
                    size={20}
                  />
                }
                onPress={() => onUseSavedCode(preset)}
                statusLabel={isSelected ? 'Selected' : 'Use'}
                statusTone={isSelected ? 'success' : 'default'}
                title={preset.label}
              />
            );
          }) : (
            <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
              Saved codes appear after you save a checkpoint with a scanned QR code or barcode.
            </Text>
          )}
        </FlowPanel>
      ) : null}

      {isScannerVisible ? (
        <View onLayout={event => onScannerLayout(event.nativeEvent.layout.y)}>
          <FlowPanel style={styles.scannerPanel}>
            <View style={styles.scannerHeader}>
              <View style={styles.scannerCopy}>
                <Text style={[TextPresets.label, { color: colors.text }]}>
                  {scannerPurpose === 'test' ? 'Test scan' : 'Scan any code'}
                </Text>
                <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
                  {SCANNER_DISTANCE_HINT}
                </Text>
              </View>
              <View style={styles.scannerActions}>
                {permissionGranted ? (
                  <AppIconButton
                    accessibilityHint={isTorchEnabled ? 'Turns the flashlight off' : 'Turns the flashlight on'}
                    accessibilityLabel={isTorchEnabled ? 'Turn flash off' : 'Turn flash on'}
                    icon={isTorchEnabled ? 'flash' : 'flash-outline'}
                    onPress={() => setIsTorchEnabled((currentValue) => !currentValue)}
                    size="compact"
                    variant="ghost"
                  />
                ) : null}
                <AppIconButton
                  accessibilityHint="Closes the camera preview"
                  accessibilityLabel="Hide scanner"
                  icon="close"
                  onPress={onHideScanner}
                  size="compact"
                  variant="ghost"
                />
              </View>
            </View>
            {permissionGranted ? (
              <ProofCodeCamera
                key={scannerPurpose}
                barcodeTypes={PROOF_CODE_BARCODE_TYPES}
                enableTorch={isTorchEnabled}
                onBarcodeScanned={isScannerEnabled ? onBarcodeScanned : undefined}
                style={styles.camera}
              />
            ) : null}
          </FlowPanel>
        </View>
      ) : null}

      <FlowPanel>
        {expectedQrPayload ? (
          <View style={styles.codePreview}>
            <View style={styles.codePreviewHeader}>
              <StatusPill
                label={proofCodeVerifiedAt ? 'Tested' : selectedSavedCodePreset ? 'Saved code' : 'Saved'}
                tone="success"
              />
              <AppIconButton
                accessibilityHint="Removes the linked proof code from this checkpoint"
                accessibilityLabel="Clear saved code"
                icon="trash-outline"
                onPress={onClearCode}
                size="compact"
                variant="danger"
              />
            </View>
            {isMade ? (
              <>
                <MadeCodeImage payload={expectedQrPayload.trim()} />
                <Text style={[TextPresets.label, styles.stickerLabel, { color: colors.text }]}>{stickerLabel}</Text>
              </>
            ) : (
              <View style={[styles.linkedCodeIcon, { backgroundColor: colors.panelMuted }]}>
                <Ionicons
                  color={colors.text}
                  name={codeType === 'barcode' ? 'barcode-outline' : 'qr-code-outline'}
                  size={44}
                />
              </View>
            )}
            <Text style={[styles.codeId, { color: colors.text }]}>ID: {buildSavedCodeId(expectedQrPayload)}</Text>
            <Text style={[styles.codeTimestamp, { color: colors.textSoft }]}>
              {selectedSavedCodePreset
                ? `Picked from ${selectedSavedCodePreset.label}`
                : proofCodeCapturedAt
                ? `Created ${new Date(proofCodeCapturedAt).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}`
                : getLinkModeLabel(linkMode, codeType)}
            </Text>
            {isMade ? (
              <>
                <View style={styles.stickerActions}>
                  <AppButton
                    disabled={isPreparingSticker}
                    icon="print-outline"
                    label="Print sticker"
                    onPress={() => onSticker('print')}
                    size="compact"
                  />
                  <AppButton
                    disabled={isPreparingSticker}
                    icon="share-outline"
                    label="Share"
                    onPress={() => onSticker('share')}
                    size="compact"
                    variant="secondary"
                  />
                </View>
                <Text style={[TextPresets.body, styles.smallBody, styles.stickerLabel, { color: colors.textSoft }]}>
                  Stick it where the routine happens. A photo of it would scan too, so it only helps if you go to it.
                </Text>
              </>
            ) : null}
          </View>
        ) : (
          <View style={styles.emptyCodePreview}>
            <Text style={[TextPresets.label, { color: colors.text }]}>No code linked yet</Text>
            <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
              Scan a QR code or a barcode, choose a saved one, or make your own to print.
            </Text>
            {error ? <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text> : null}
          </View>
        )}
        {!expectedQrPayload ? (
          <>
            <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
              No code nearby? Any barcode works, like the one on your toothpaste. You can also make a code to print,
              or add one later.
            </Text>
            <AppButton
              icon="checkmark-done-outline"
              label="Just confirm for now"
              onPress={onUseConfirmInstead}
              size="compact"
              variant="secondary"
            />
          </>
        ) : null}
      </FlowPanel>

      {expectedQrPayload.trim() ? (
        <View style={styles.testScanGroup}>
          <FlowSectionLabel>Optional practice</FlowSectionLabel>
          <FlowPanel tone="muted">
            <View style={styles.testScanRow}>
              <View style={styles.testScanCopy}>
                <Text style={[styles.testScanTitle, { color: colors.text }]}>Walk to your code</Text>
                <Text style={[styles.testScanDescription, { color: colors.textSoft }]}>
                  {walking ? 'Start where you’ll be when it goes off. Walk to the code and scan it there.'
                    : proofCodeVerifiedAt ? 'This code matched on this device.'
                    : isMade ? 'Print your sticker and place it where the routine happens.'
                    : 'Try reaching the linked code before the first run.'}
                </Text>
              </View>
              <StatusPill label={proofCodeVerifiedAt ? 'Matched' : 'Untested'} tone={proofCodeVerifiedAt ? 'success' : 'default'} />
            </View>
            {walking ? (
              <>
                <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
                  This test won’t save a checkpoint or affect your streak.
                </Text>
                {shouldShowCameraFallback ? (
                  <>
                    <Text accessibilityRole="alert" style={[TextPresets.label, { color: colors.warning }]}>{cameraFallbackTitle}</Text>
                    <AppButton label={cameraFallbackActionLabel} onPress={onCameraFallbackAction} size="compact" />
                  </>
                ) : !isScannerVisible ? (
                  <AppButton label="Test scan" onPress={onOpenTestScanner} size="compact" />
                ) : null}
                <AppButton label="End practice" onPress={() => {
                  setWalkingTo('');
                  onEndPractice();
                }} size="compact" variant="secondary" />
              </>
            ) : (
              <AppButton label={proofCodeVerifiedAt ? 'Practice again' : 'Start practice walk'} onPress={() => setWalkingTo(expectedQrPayload)} size="compact" variant="secondary" />
            )}
          </FlowPanel>
          {error ? <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text> : null}
        </View>
      ) : null}

      <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
        The scanned code must match this code exactly to check in.
      </Text>

      {scannerMessage && !shouldShowCameraFallback ? (
        <Text style={[TextPresets.body, styles.scannerMessage, { color: permissionGranted ? colors.textSoft : colors.danger }]}>
          {scannerMessage}
        </Text>
      ) : null}


    </>
  );
}

function AccountabilityEditor({
  circles,
  colors,
  error,
  onOpenAccount,
  onOpenCircles,
  onSelectedCircleChange,
  onShareMissesToggle,
  onShareSuccessesToggle,
  onSocialModeChange,
  selectedCircleId,
  sessionState,
  shareMisses,
  shareSuccesses,
  socialMode,
}: {
  circles: SocialCircleSummary[];
  colors: ReturnType<typeof getAppColors>;
  error: string;
  onOpenAccount: () => void;
  onOpenCircles: () => void;
  onSelectedCircleChange: (value: string) => void;
  onShareMissesToggle: () => void;
  onShareSuccessesToggle: () => void;
  onSocialModeChange: (value: SocialMode) => void;
  selectedCircleId: string | null;
  sessionState: {
    configured: boolean;
    isLoading: boolean;
    isProfileComplete: boolean;
    isProfileUnavailable: boolean;
    onRetryProfile: () => void;
    signedIn: boolean;
  };
  shareMisses: boolean;
  shareSuccesses: boolean;
  socialMode: SocialMode;
}) {
  const hasCircles = circles.length > 0;
  const canSelectCircle = sessionState.configured && sessionState.signedIn && sessionState.isProfileComplete && hasCircles;

  return (
    <View style={styles.accountabilityEditor}>
      <View style={styles.optionGrid}>
        <OptionChip
          description="Only you can see outcomes"
          onPress={() => onSocialModeChange('private')}
          selected={socialMode === 'private'}
          title="Private"
        />
        <OptionChip
          description={canSelectCircle ? 'Share selected outcomes' : 'Requires a circle'}
          onPress={() => {
            if (canSelectCircle) {
              onSocialModeChange('circle');
            }
          }}
          selected={socialMode === 'circle'}
          title="Circle"
        />
      </View>

      {!sessionState.configured ? (
        <FlowPanel tone="muted">
          <Text style={[TextPresets.label, { color: colors.text }]}>Circles unavailable</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Private checkpoints still work. Add backend configuration before sharing outcomes.
          </Text>
        </FlowPanel>
      ) : sessionState.isLoading ? (
        <FlowPanel tone="muted">
          <SkeletonTextStack lines={2} widths={['64%', '42%']} />
        </FlowPanel>
      ) : !sessionState.signedIn ? (
        <FlowPanel tone="muted">
          <Text style={[TextPresets.label, { color: colors.text }]}>Sign in to share</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Private checkpoint creation is always available.
          </Text>
          <AppButton label="Go to account" onPress={onOpenAccount} size="compact" variant="secondary" />
        </FlowPanel>
      ) : sessionState.isProfileUnavailable ? (
        <FlowPanel tone="warning">
          <Text style={[TextPresets.label, { color: colors.text }]}>Can’t reach your circles</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Check your connection. Private checkpoints still save normally.
          </Text>
          <AppButton label="Retry" onPress={sessionState.onRetryProfile} size="compact" variant="secondary" />
        </FlowPanel>
      ) : !sessionState.isProfileComplete ? (
        <FlowPanel tone="muted">
          <Text style={[TextPresets.label, { color: colors.text }]}>Finish your profile</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Save a display name before sharing checkpoint outcomes.
          </Text>
          <AppButton label="Complete profile" onPress={onOpenAccount} size="compact" variant="secondary" />
        </FlowPanel>
      ) : error ? (
        <FlowPanel tone="warning">
          <Text style={[TextPresets.label, { color: colors.text }]}>Circles did not load</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            {error} Private checkpoints still save normally.
          </Text>
        </FlowPanel>
      ) : !hasCircles ? (
        <FlowPanel tone="muted">
          <Text style={[TextPresets.label, { color: colors.text }]}>No circles yet</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Create or join a circle, then come back to share checkpoint outcomes.
          </Text>
          <AppButton label="Create or join" onPress={onOpenCircles} size="compact" variant="secondary" />
        </FlowPanel>
      ) : null}

      {canSelectCircle && socialMode === 'circle' ? (
        <>
          <View style={styles.circlePickerList}>
            {circles.map((circle) => (
              <FlowListRow
                grouped
                key={circle.id}
                description={`${circle.memberCount} member${circle.memberCount === 1 ? '' : 's'}`}
                leading={
                  <Ionicons
                    color={selectedCircleId === circle.id ? colors.success : colors.primary}
                    name={selectedCircleId === circle.id ? 'checkmark-circle' : 'people-outline'}
                    size={20}
                  />
                }
                onPress={() => onSelectedCircleChange(circle.id)}
                statusLabel={selectedCircleId === circle.id ? 'Selected' : undefined}
                statusTone="success"
                title={circle.name}
              />
            ))}
          </View>

          {selectedCircleId && circles.some(circle => circle.id === selectedCircleId) ? (
            <CircleOutcomeChoices
              key={selectedCircleId}
              circleId={selectedCircleId}
              colors={colors}
              misses={shareMisses}
              clears={shareSuccesses}>
              <View style={styles.optionGrid}>
                <OptionChip
                  description="Tell the circle when this is missed"
                  onPress={onShareMissesToggle}
                  selected={shareMisses}
                  title="Share misses"
                />
                <OptionChip
                  description="Tell the circle when this is cleared"
                  onPress={onShareSuccessesToggle}
                  selected={shareSuccesses}
                  title="Share clears"
                />
              </View>
            </CircleOutcomeChoices>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function ChecklistEditor({
  colors,
  items,
  onAdd,
  onMoveUp,
  onRemove,
  suggestions,
}: {
  colors: ReturnType<typeof getAppColors>;
  items: ChecklistItem[];
  onAdd: (label: string) => boolean;
  onMoveUp: (itemId: string) => void;
  onRemove: (itemId: string) => void;
  suggestions: string[];
}) {
  const [draft, setDraft] = useState('');
  const isFull = items.length >= MAX_CHECKLIST_ITEMS;
  const existingLabels = new Set(items.map((item) => item.label.toLocaleLowerCase()));
  const availableSuggestions = suggestions.filter(
    (suggestion) => !existingLabels.has(suggestion.toLocaleLowerCase())
  );

  const submitDraft = (label: string) => {
    if (onAdd(label)) {
      setDraft('');
    }
  };

  return (
    <View style={styles.checklistEditor}>
      <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
        When it’s time, you tick each item separately before you can finish.
      </Text>

      {items.length > 0 ? (
        <View style={styles.checklistEditorList}>
          {items.map((item, index) => (
            <View
              key={item.id}
              style={[styles.checklistEditorRow, { borderBottomColor: colors.line }]}>
              <Plot size={14} status="upcoming" />
              <Text numberOfLines={1} style={[styles.checklistEditorLabel, { color: colors.text }]}>
                {item.label}
              </Text>
              {index > 0 ? (
                <AppIconButton
                  accessibilityLabel={`Move ${item.label} up`}
                  icon="arrow-up"
                  onPress={() => onMoveUp(item.id)}
                  size="compact"
                  variant="ghost"
                />
              ) : null}
              <AppIconButton
                accessibilityLabel={`Remove ${item.label}`}
                icon="close"
                onPress={() => onRemove(item.id)}
                size="compact"
                variant="ghost"
              />
            </View>
          ))}
        </View>
      ) : null}

      {!isFull && availableSuggestions.length > 0 ? (
        <>
          <Text style={[styles.editorLabel, { color: colors.textSoft }]}>Suggestions</Text>
          <View style={styles.checklistSuggestionRow}>
            {availableSuggestions.map((suggestion) => (
              <Pressable
                accessibilityLabel={`Add ${suggestion}`}
                accessibilityRole="button"
                key={suggestion}
                onPress={() => {
                  onAdd(suggestion);
                }}
                style={({ pressed }) => [
                  styles.checklistSuggestion,
                  { backgroundColor: colors.card },
                  pressed && styles.pressed,
                ]}>
                <Ionicons color={colors.accent} name="add" size={16} />
                <Text style={[styles.checklistSuggestionText, { color: colors.text }]}>{suggestion}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

      {isFull ? (
        <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
          {MAX_CHECKLIST_ITEMS} items is the limit. Short lists are easier to take seriously.
        </Text>
      ) : (
        <View style={styles.checklistAddRow}>
          <AppInput
            containerStyle={styles.checklistAddInput}
            label="Add item"
            maxLength={MAX_CHECKLIST_ITEM_LENGTH}
            onChangeText={setDraft}
            // The last letter or an autocorrection can arrive together with Return.
            onSubmitEditing={(event) => submitDraft(event.nativeEvent.text)}
            placeholder="Keys in pocket"
            returnKeyType="done"
            value={draft}
          />
          <AppButton
            disabled={!draft.trim()}
            label="Add"
            onPress={() => submitDraft(draft)}
            size="compact"
            variant="secondary"
          />
        </View>
      )}
    </View>
  );
}

function CreateFieldRow({
  children,
  description,
  expanded,
  note = '',
  onPress,
  title,
  value,
}: {
  children?: React.ReactNode;
  description: string;
  expanded: boolean;
  /** Something the form changed by itself. Shows with the row open or closed. */
  note?: string;
  onPress: () => void;
  title: string;
  value: string;
}) {
  const colors = getAppColors(useColorScheme());
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale >= 1.3;
  const hasEditor = Boolean(children);
  const row = useRef<ViewInstance>(null);
  const progress = useDisclosureProgress(expanded);
  // Keeps its words while it slides away.
  const [lastNote, setLastNote] = useState(note);
  if (note && note !== lastNote) setLastNote(note);

  useEffect(() => {
    if (note) AccessibilityInfo.announceForAccessibility(`${title}. ${note}`);
  }, [note, title]);

  // The header never changes size. The description opens with the editor and slides up into the
  // space under the title, and the value fades where it stands.
  const headerOverlap = largeText ? 0 : (FIELD_HEADER_HEIGHT - styles.fieldTitle.lineHeight * fontScale) / 2 - 2;
  const valueStyle = useAnimatedStyle(() => ({
    opacity: hasEditor && !largeText ? 1 - progress.get() : 1,
  }));

  return (
    <View ref={row}
      style={[
        styles.fieldCard,
        {
          borderBottomColor: colors.line,
        },
      ]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${description}. ${value}`}
        accessibilityState={{ expanded: hasEditor ? expanded : undefined }}
        onPress={() => {
          Keyboard.dismiss();
          haptics.selection();
          onPress();
        }}
        style={({ pressed }) => [styles.fieldHeader, largeText && styles.fieldHeaderStacked, pressed && styles.disclosurePressed]}>
        <View style={[styles.fieldCopy, largeText && styles.fieldCopyStacked]}>
          <Text style={[styles.fieldTitle, { color: colors.text }]}>{title}</Text>
          {!hasEditor ? (
            <Text style={[styles.fieldDescription, { color: colors.textSoft }]}>{description}</Text>
          ) : null}
        </View>
        <Animated.Text
          numberOfLines={largeText ? undefined : 1}
          style={[
            styles.fieldValue,
            largeText && styles.fieldValueStacked,
            { color: value === 'Optional' ? colors.muted : colors.textSoft },
            valueStyle,
          ]}>
          {value}
        </Animated.Text>
        {hasEditor ? (
          <DisclosureChevron color={colors.muted} expanded={expanded} pointsForwardWhenClosed size={18} />
        ) : (
          <Ionicons color={colors.muted} name="chevron-forward" size={18} />
        )}
      </Pressable>
      <DisclosureContent expanded={Boolean(note)} headerOverlap={headerOverlap}>
        <Text style={[styles.fieldDescription, styles.fieldEditorDescription, styles.fieldNote, { color: colors.textSoft }]}>{lastNote}</Text>
      </DisclosureContent>
      {hasEditor ? (
        <DisclosureContent expanded={expanded} headerOverlap={note ? 0 : headerOverlap} revealRef={row}>
          <Text style={[styles.fieldDescription, styles.fieldEditorDescription, { color: colors.textSoft }]}>
            {description}
          </Text>
          <View style={styles.fieldEditor}>
            {children}
          </View>
        </DisclosureContent>
      ) : null}
    </View>
  );
}

function MoreOptionsDisclosure({
  children,
  expanded,
  onToggle,
  subtitle,
}: {
  children: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  subtitle: string;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View style={styles.moreOptionsBlock}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More options. ${subtitle}`}
        accessibilityState={{ expanded }}
        onPress={() => {
          haptics.selection();
          onToggle();
        }}
        style={({ pressed }) => [styles.moreOptionsButton, { borderBottomColor: colors.line }, pressed && styles.disclosurePressed]}>
        <View style={styles.moreOptionsCopy}>
          <Text style={[styles.moreOptionsTitle, { color: colors.text }]}>More options</Text>
          <Text style={[styles.moreOptionsDescription, { color: colors.textSoft }]}>{subtitle}</Text>
        </View>
        <DisclosureChevron color={colors.muted} expanded={expanded} size={18} />
      </Pressable>
      <DisclosureContent expanded={expanded}>{children}</DisclosureContent>
    </View>
  );
}

type DisclosureChange = {
  /** Scroll by the same amount, so everything below stays where it is. */
  compensate: boolean;
  /** How much taller the form ends up once this change has finished. */
  delta: number;
  node: ViewInstance;
  /** Scroll this into view if it would otherwise open off screen. */
  reveal: boolean;
};

/**
 * Starts once the new content is on screen. Building it can hold up a frame or two, which the
 * motion would otherwise skip. Everything started by one tap begins on the same frame.
 */
function animateDisclosure(value: SharedValue<number>, target: number, onFinish?: (finished?: boolean) => void) {
  scheduleOnUI(() => {
    'worklet';
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        value.set(withTiming(target, disclosureTiming, onFinish));
      });
    });
  });
}

const DisclosureReport = createContext<(change: DisclosureChange) => void>(() => {});

/**
 * Moves the form in the same motion as the sections that open and close. The resting layout is
 * worked out up front, so there is one continuous scroll instead of a correction at the end.
 */
function useDisclosureScroll(
  scrollRef: AnimatedRef<ScrollViewInstance>,
  releaseRef: RefObject<(() => void) | null>
) {
  const { reduceMotion } = useMaterialPreferences();
  const offset = useScrollOffset(scrollRef);
  const position = useSharedValue(0);
  // Spare room under the form while it moves. A scroll view stops at the end of its content, so
  // without this the scroll trails one frame behind a section that is still growing.
  const headroom = useSharedValue(0);
  const headroomStyle = useAnimatedStyle(() => ({ paddingBottom: headroom.get() }));
  const changes = useRef<DisclosureChange[]>([]);
  const keyboardVisible = useKeyboardVisible();
  const restingViewport = useRef(0);
  const report = useCallback((change: DisclosureChange) => {
    changes.current.push(change);
  }, []);

  // A drag takes over from the automatic scroll.
  useEffect(() => {
    releaseRef.current = () => {
      cancelAnimation(position);
      headroom.set(withTiming(0, disclosureTiming));
    };
    return () => { releaseRef.current = null; };
  }, [headroom, position, releaseRef]);

  useAnimatedReaction(
    () => position.get(),
    (y, previous) => {
      if (previous !== null && y !== previous) scrollTo(scrollRef, 0, y, false);
    }
  );

  // Runs after every section in the same commit has reported its change.
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    // A tap on a section also closes the keyboard, so plan for the room there is without it.
    if (!keyboardVisible && !Keyboard.isVisible()) {
      scroll?.measure((_x, _y, _width, height) => { restingViewport.current = height; });
    }
    if (changes.current.length === 0) return;
    const pending = changes.current;
    changes.current = [];
    const content = scroll?.getInnerViewRef();
    if (!scroll || !content) return;

    const viewport = restingViewport.current;
    let contentHeight = 0;
    content.measure((_x, _y, _width, height) => { contentHeight = height; });
    if (viewport === 0 || contentHeight === 0) return;
    contentHeight -= headroom.get();

    const measured = pending.map((change) => {
      let top = 0;
      let height = 0;
      change.node.measureLayout(content, (_x, y, _width, nodeHeight) => {
        top = y;
        height = nodeHeight;
      });
      return { ...change, height, top };
    });
    const from = offset.get();
    let to = measured.reduce((y, change) => (change.compensate ? y + change.delta : y), from);
    const opened = measured.find((change) => change.reveal);
    if (opened) {
      const top = measured.reduce((y, change) => (change.top < opened.top ? y + change.delta : y), opened.top);
      const bottom = top + opened.height + opened.delta;
      // The tapped row stays under the finger while a section above it closes, then the page moves
      // only as far as it takes to fit the section.
      to += top - opened.top;
      to = Math.min(Math.max(to, bottom + Spacing.md - viewport), top - Spacing.md);
    }
    const finalHeight = measured.reduce((height, change) => height + change.delta, contentHeight);
    to = Math.max(0, Math.min(to, finalHeight - viewport));
    if (Math.abs(to - from) < 1) return;

    if (reduceMotion) {
      scroll.scrollTo({ y: to, animated: false });
      return;
    }
    headroom.set(Math.max(0, Math.max(from, to) - (contentHeight - viewport)));
    position.set(from);
    animateDisclosure(position, to, (finished) => {
      'worklet';
      if (finished) headroom.set(0);
    });
  });

  return { headroomStyle, report };
}

/** 0 when closed, 1 when open. Everything in a section moves on this one curve. */
function useDisclosureProgress(expanded: boolean) {
  const { reduceMotion } = useMaterialPreferences();
  const target = expanded ? 1 : 0;
  const progress = useSharedValue(target);

  useLayoutEffect(() => {
    if (reduceMotion) progress.set(target);
    else animateDisclosure(progress, target);
  }, [progress, reduceMotion, target]);

  return progress;
}

function DisclosureContent({
  children,
  expanded,
  headerOverlap = 0,
  keepsPlaceBelow = false,
  revealRef,
}: {
  children: ReactNode;
  expanded: boolean;
  /** How far the open content tucks up under its header. */
  headerOverlap?: number;
  /** For content above what the user is touching: scroll along, so the rest does not move. */
  keepsPlaceBelow?: boolean;
  /** The section to keep in view when this opens. */
  revealRef?: RefObject<ViewInstance | null>;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const report = useContext(DisclosureReport);
  const [keepMounted, setKeepMounted] = useState(expanded);
  const expandedRef = useRef(expanded);
  const clip = useRef<ViewInstance>(null);
  const body = useRef<ViewInstance>(null);
  const progress = useSharedValue(expanded ? 1 : 0);
  const contentHeight = useSharedValue(0);
  const unmountIfClosed = useCallback(() => {
    if (!expandedRef.current) setKeepMounted(false);
  }, []);

  useLayoutEffect(() => {
    if (expandedRef.current === expanded) return;
    expandedRef.current = expanded;
    setKeepMounted(expanded || !reduceMotion);

    // The body always lays out at its full height inside the clip, so it can be measured here,
    // before anything is drawn, and the motion starts in the same frame as the tap.
    let height = 0;
    body.current?.measure((_x, _y, _width, bodyHeight) => { height = bodyHeight; });
    if (height > 0) contentHeight.set(height);
    const distance = (height || contentHeight.get()) - headerOverlap;
    const fraction = progress.get();
    const node = revealRef?.current ?? clip.current;
    if (node) {
      report({
        compensate: keepsPlaceBelow,
        // Without motion the new layout is already in place.
        delta: reduceMotion ? 0 : distance * ((expanded ? 1 : 0) - fraction),
        node,
        reveal: expanded && Boolean(revealRef),
      });
    }

    if (reduceMotion) {
      progress.set(expanded ? 1 : 0);
      return;
    }
    animateDisclosure(progress, expanded ? 1 : 0, (finished) => {
      'worklet';
      if (finished) scheduleOnRN(unmountIfClosed);
    });
  }, [contentHeight, expanded, headerOverlap, keepsPlaceBelow, progress, reduceMotion, report, revealRef, unmountIfClosed]);

  const clipStyle = useAnimatedStyle(() => {
    const fraction = reduceMotion ? 1 : progress.get();
    return {
      // Once open, let the content reflow naturally, including nested disclosures.
      height: fraction === 1 ? 'auto' : contentHeight.get() * fraction,
      marginTop: -headerOverlap * fraction,
    };
  });
  const bodyStyle = useAnimatedStyle(() => ({ opacity: reduceMotion ? 1 : progress.get() }));

  if (!expanded && (reduceMotion || !keepMounted)) return null;

  return (
    <Animated.View
      accessibilityElementsHidden={!expanded}
      importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
      pointerEvents={expanded ? 'box-none' : 'none'}
      ref={clip}
      style={[styles.disclosureClip, clipStyle]}>
      <Animated.View
        onLayout={({ nativeEvent }) => contentHeight.set(nativeEvent.layout.height)}
        pointerEvents="box-none"
        ref={body}
        style={[styles.disclosureBody, bodyStyle]}>
        {children}
      </Animated.View>
    </Animated.View>
  );
}

function DisclosureChevron({
  color,
  expanded,
  pointsForwardWhenClosed = false,
  size,
}: {
  color: string;
  expanded: boolean;
  pointsForwardWhenClosed?: boolean;
  size: number;
}) {
  const { reduceMotion } = useMaterialPreferences();
  const closedRotation = pointsForwardWhenClosed ? (I18nManager.isRTL ? 90 : -90) : 0;
  const openRotation = pointsForwardWhenClosed ? 0 : 180;
  const targetRotation = expanded ? openRotation : closedRotation;
  const rotation = useSharedValue(targetRotation);

  useLayoutEffect(() => {
    if (reduceMotion) rotation.set(targetRotation);
    else animateDisclosure(rotation, targetRotation);
  }, [reduceMotion, rotation, targetRotation]);

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.get()}deg` }],
  }));

  return (
    <Animated.View style={chevronStyle}>
      <Ionicons color={color} name="chevron-down" size={size} />
    </Animated.View>
  );
}

function OptionChip({
  description,
  onPress,
  selected,
  style,
  title,
}: {
  description?: string;
  onPress: () => void;
  selected: boolean;
  style?: StyleProp<ViewStyle>;
  title: string;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        Keyboard.dismiss();
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.optionChip,
        {
          backgroundColor: selected ? colors.primary : colors.card,
        },
        style,
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.optionChipTitle, { color: selected ? colors.primaryText : colors.text }]}>{title}</Text>
      {description ? <Text style={[styles.optionChipDescription, { color: selected ? colors.primaryText : colors.textSoft }]}>{description}</Text> : null}
    </Pressable>
  );
}

function LinkModeTile({
  glyph,
  label,
  onPress,
  selected,
}: {
  glyph: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  selected: boolean;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [styles.linkModeRow, { borderBottomColor: colors.line }, pressed && styles.pressed]}>
      <Ionicons color={colors.text} name={glyph} size={22} />
      <Text style={[styles.linkModeLabel, { color: colors.text, fontWeight: selected ? '600' : '500' }]}>{label}</Text>
      {selected ? <Plot size={16} status="cleared" /> : null}
    </Pressable>
  );
}

/** One index per step, filled as each is done. The same mark the dial uses. */
function CreateStepProgress({
  current,
  label,
  stageName,
  total,
}: {
  current: number;
  label: string;
  stageName: string;
  total: number;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <View
      accessible
      accessibilityLabel={`Step ${current} of ${total}. ${label}. ${stageName}`}
      accessibilityRole="progressbar"
      style={styles.stepProgress}>
      <View style={styles.stepProgressMarks}>
        {Array.from({ length: total }, (_, index) => (
          <Plot key={index} size={16} status={index < current ? 'cleared' : 'upcoming'} />
        ))}
      </View>
      <Text style={[styles.stepProgressLabel, { color: colors.text }]}>{label}</Text>
      <Text style={[styles.stepProgressStage, { color: colors.textSoft }]}>{stageName}</Text>
    </View>
  );
}

const FIELD_HEADER_HEIGHT = 60;

const styles = StyleSheet.create({
  createRoot: {
    flex: 1,
  },
  screenContent: {
    gap: Spacing.xl,
    paddingHorizontal: Gutter,
    paddingTop: Spacing.sm,
  },
  detailsLayout: {
    gap: Spacing.xl,
  },
  disclosureClip: {
    // Both values clip. Natively, only 'scroll' lets the body lay out taller than the clip, so its
    // full height is known while closed. On web that would add scroll bars.
    overflow: Platform.OS === 'web' ? 'hidden' : 'scroll',
  },
  disclosurePressed: {
    opacity: 0.92,
  },
  disclosureBody: {
    flexShrink: 0,
  },
  nameSection: {
    gap: Spacing.sm,
  },
  editorLabel: {
    ...TextPresets.eyebrow,
    fontSize: 14,
    lineHeight: 19,
  },
  moreOptionsBlock: {
    gap: 0,
    marginTop: -Spacing.xl,
  },
  moreOptionsButton: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 72,
    paddingVertical: Spacing.md,
  },
  moreOptionsCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  moreOptionsTitle: {
    ...TextPresets.label,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  moreOptionsDescription: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  fieldCard: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  fieldHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: FIELD_HEADER_HEIGHT,
    paddingVertical: Spacing.md,
  },
  fieldHeaderStacked: {
    flexWrap: 'wrap',
  },
  fieldCopyStacked: {
    flexBasis: '100%',
  },
  fieldCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  fieldTitle: {
    ...TextPresets.label,
    flexShrink: 1,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  fieldDescription: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
  },
  fieldNote: {
    fontWeight: '500',
    paddingBottom: Spacing.md,
  },
  fieldValue: {
    ...TabularType,
    flexShrink: 1,
    fontSize: 17,
    lineHeight: 23,
    maxWidth: '56%',
    textAlign: 'right',
  },
  fieldValueStacked: {
    flex: 1,
    maxWidth: '100%',
    textAlign: 'left',
  },
  attentionNote: {
    paddingTop: Spacing.sm,
  },
  stillUp: {
    gap: Spacing.md,
    paddingTop: Spacing.xl,
  },
  stillUpTitle: {
    ...TextPresets.label,
    fontSize: 17,
    fontWeight: '500',
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  stillUpChip: {
    // All four in one row.
    alignItems: 'center',
    flexBasis: '20%',
    paddingHorizontal: Spacing.xs,
  },
  stillUpHelp: {
    ...TextPresets.body,
    fontSize: 15,
    lineHeight: 20,
  },
  editorBlock: {
    gap: Spacing.md,
    paddingTop: Spacing.md,
  },
  fieldEditorDescription: {
    pointerEvents: 'none',
  },
  fieldEditor: {
    gap: Spacing.md,
    paddingBottom: Spacing.xl,
    paddingTop: Spacing.lg,
  },
  optionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  completionCaution: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    padding: Spacing.md,
  },
  completionCautionText: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
  },
  checklistEditor: {
    gap: Spacing.sm,
  },
  checklistEditorList: {
    gap: Spacing.xs,
  },
  checklistEditorRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 52,
  },
  checklistEditorLabel: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 16,
    fontWeight: '600',
  },
  checklistSuggestionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
  },
  checklistSuggestion: {
    alignItems: 'center',
    borderRadius: Radius.md,
    flexDirection: 'row',
    gap: 4,
    minHeight: 44,
    paddingHorizontal: 14,
  },
  checklistSuggestionText: {
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '500',
  },
  checklistAddRow: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  checklistAddInput: {
    flex: 1,
  },
  optionChip: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    flexBasis: 108,
    flexGrow: 1,
    gap: 2,
    justifyContent: 'center',
    minHeight: 52,
    paddingHorizontal: Spacing.md + 2,
    paddingVertical: Spacing.md,
  },
  repeatOptionChip: {
    // Two per row keeps the four repeat options in a tidy 2×2 grid.
    flexBasis: '40%',
  },
  weekdayRow: {
    flexDirection: 'row',
    gap: Spacing.xs,
    justifyContent: 'space-between',
  },
  weekdayToggle: {
    alignItems: 'center',
    aspectRatio: 1,
    borderCurve: 'continuous',
    borderRadius: Radius.sm,
    flex: 1,
    justifyContent: 'center',
    maxWidth: 46,
  },
  weekdayToggleText: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
  },
  optionChipTitle: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
  },
  optionChipDescription: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
  timeButton: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
    minHeight: 96,
  },
  accountabilityEditor: {
    gap: Spacing.md,
  },
  circlePickerList: {
    gap: Spacing.sm,
  },
  linkModeLabel: {
    ...TextPresets.label,
    flex: 1,
    fontSize: 17,
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  linkModeList: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  linkModeRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.lg,
    minHeight: 60,
    paddingVertical: Spacing.md,
  },
  scannerPanel: {
    gap: Spacing.md,
  },
  scannerHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
  },
  scannerCopy: {
    flex: 1,
    gap: 2,
  },
  scannerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  camera: {
    borderRadius: Radius.lg,
    height: 320,
    overflow: 'hidden',
    width: '100%',
  },
  codePreview: {
    alignItems: 'center',
    gap: Spacing.sm,
  },
  codePreviewHeader: {
    alignItems: 'center',
    alignSelf: 'stretch',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  emptyCodePreview: {
    gap: Spacing.xs,
  },
  stickerLabel: {
    textAlign: 'center',
  },
  stickerActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
    marginTop: 4,
  },
  linkedCodeIcon: {
    alignItems: 'center',
    borderRadius: Radius.md,
    height: 96,
    justifyContent: 'center',
    width: 96,
  },
  codeId: {
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  codeTimestamp: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
  testScanGroup: {
    gap: 7,
  },
  testScanRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  testScanCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  testScanTitle: {
    ...TextPresets.label,
    flexShrink: 1,
    fontSize: 17,
    lineHeight: 22,
  },
  testScanDescription: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 19,
  },
  smallBody: {
    fontSize: 15,
    lineHeight: 21,
  },
  scannerMessage: {
    fontSize: 14,
    lineHeight: 19,
  },
  errorText: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
  },
  scheduleErrorBanner: {
    borderCurve: 'continuous',
    borderRadius: Radius.md,
    padding: Spacing.md,
  },
  scheduleErrorText: {
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'left',
  },
  pressed: {
    opacity: 0.6,
  },
  bottomFooter: {
    gap: Spacing.md,
  },
  stepProgressLabel: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
  },
  stepProgress: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  stepProgressBlock: {
    paddingBottom: Spacing.xl,
  },
  stepProgressMarks: {
    flexDirection: 'row',
    gap: 5,
    marginRight: Spacing.xs,
  },
  stepProgressStage: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
    marginLeft: 'auto',
  },
  quickTimeScroll: {
    flexGrow: 0,
    marginHorizontal: -Gutter,
  },
  quickTimeRow: {
    gap: Spacing.xl,
    paddingHorizontal: Gutter,
  },
  quickTime: {
    justifyContent: 'center',
    minHeight: 44,
  },
  quickTimeLabel: {
    ...TabularType,
    fontSize: 16,
    lineHeight: 21,
  },
  quickTimeIndex: {
    borderRadius: 1,
    bottom: 2,
    height: 3,
    left: 0,
    position: 'absolute',
    width: 14,
  },
  timeSection: {
    gap: Spacing.xs,
  },
  fieldList: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerHelper: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
  },
  footerHelperText: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
    flexShrink: 1,
  },
});
