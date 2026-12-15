import { useMaterialPreferences } from '@/providers/material-preferences';
import { GlassMaterial, GlassSurface } from '@/components/ui/glass-surface';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid, DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { usePreventRemove } from '@react-navigation/native';
import { BarcodeScanningResult, useCameraPermissions } from 'expo-camera';
import { LinearGradient } from 'expo-linear-gradient';
import { type Href, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  I18nManager,
  Keyboard,
  LayoutChangeEvent,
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
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { ProofCodeCamera } from '@/components/proof-code-camera';
import { SoundscapePicker } from '@/components/soundscape-picker';
import { AppButton } from '@/components/ui/app-button';
import { AppIconButton } from '@/components/ui/app-icon-button';
import { AppInput } from '@/components/ui/app-input';
import { AppScreen } from '@/components/ui/app-screen';
import { MadeCodeImage } from '@/components/ui/made-code-image';
import { StatusPill } from '@/components/ui/status-pill';
import { DateTimeSheet } from '@/components/ui/date-time-sheet';
import {
  FlowFooterButton,
  FlowIconBadge,
  FlowListRow,
  FlowPanel,
  FlowSectionLabel,
  FlowTopBar,
} from '@/components/ui/flow-primitives';
import { SkeletonTextStack } from '@/components/ui/skeleton';
import {
  disclosureCloseTiming,
  disclosureOpenTiming,
  settleTiming,
  swipeSpring,
} from '@/constants/motion';
import { ClockType, Fonts, Radius, Spacing, TextPresets, getAppColors, withAlpha } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { trackAnalyticsEvent } from '@/lib/analytics';
import {
  ALARM_RUNTIME_CACHE_MAX_AGE_MS,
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
import { createChecklistItemId, normalizeChecklistItems } from '@/lib/checkpoint-completion';
import { createMadeCode, printSticker, shareSticker } from '@/lib/code-sticker';
import { isMadeCode } from '@/lib/code-sticker-plan';
import { getExactAlarmAccessState } from '@/lib/exact-alarm-access';
import { haptics } from '@/lib/haptics';
import {
  CHECKPOINT_TEMPLATES,
  FIRST_CHECKPOINT_TEMPLATES,
  FIRST_RUN_GRACE_SECONDS,
  formatGracePeriodLabel,
  getCheckpointTemplate,
  getCheckpointTemplateDefaults,
  getEnteredPlace,
} from '@/lib/checkpoint-templates';
import {
  cancelAlarmNotificationAsync,
  ensureNotificationPermissionsAsync,
  getNotificationPermissionState,
  NotificationPermissionState,
  openNotificationSettingsAsync,
  readNotificationPreferences,
  scheduleAlarmNotificationAsync,
} from '@/lib/notifications';
import { NotificationSoundId, getNotificationSoundOption } from '@/lib/notification-sounds';
import { markOnboardingCompleted } from '@/lib/onboarding';
import {
  PROOF_CODE_BARCODE_TYPES,
  QR_BARCODE_TYPES,
  SCANNER_DISTANCE_HINT,
} from '@/lib/scanner-camera';
import {
  SOCIAL_CIRCLES_CACHE_MAX_AGE_MS,
  getCachedMySocialCircles,
  listMySocialCircles,
} from '@/lib/social/circles';
import { findCircleName, getSharedOutcomeLabel } from '@/lib/social/settings';
import { SocialCircleSummary } from '@/lib/social/types';
import { useAppDialog } from '@/providers/app-dialog-provider';
import { useSocialSession } from '@/providers/social-session-provider';
import {
  Alarm,
  AlarmSocialSettings,
  AlarmProofCodeType,
  ChecklistItem,
  CheckpointPreset,
  CompletionMethod,
  MAX_CHECKLIST_ITEMS,
  MAX_CHECKLIST_ITEM_LENGTH,
  MAX_CHECKPOINT_NAME_LENGTH,
  RepeatSchedule,
  RepeatWeekday,
  UseCaseType,
} from '@/types/alarm';

const SCAN_DEDUPE_WINDOW_MS = 3000;
type LinkMode = 'scanQr' | 'scanBarcode' | 'saved' | 'make';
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

type CreateStep = 0 | 1 | 2;

const REPEAT_OPTIONS: { value: RepeatSchedule; label: string; help: string }[] = [
  { value: 'once', label: 'One-time', help: 'Runs once' },
  { value: 'daily', label: 'Daily', help: 'Every day' },
  { value: 'weekdays', label: 'Weekdays', help: 'Mon to Fri' },
  { value: 'custom', label: 'Custom days', help: 'Pick days' },
];

// Starting point the first time someone switches to custom days.
const DEFAULT_CUSTOM_REPEAT_DAYS: RepeatWeekday[] = [1, 3, 5];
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

function getFirstRunUseCaseIcon(id: UseCaseType): keyof typeof Ionicons.glyphMap {
  switch (id) {
    case 'wake_up':
      return 'sunny-outline';
    case 'leave_home':
      return 'exit-outline';
    case 'study_start':
      return 'book-outline';
    case 'workout':
      return 'barbell-outline';
    default:
      return 'flag-outline';
  }
}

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

function createFirstRunTime(useCaseType: UseCaseType = 'custom') {
  const nextTime = new Date();

  switch (useCaseType) {
    case 'wake_up':
      nextTime.setHours(7, 0, 0, 0);
      break;
    case 'leave_home':
      nextTime.setHours(8, 0, 0, 0);
      break;
    case 'study_start':
    case 'deep_work':
      nextTime.setHours(9, 0, 0, 0);
      break;
    case 'workout':
      nextTime.setHours(18, 0, 0, 0);
      break;
    case 'medication':
      nextTime.setHours(9, 0, 0, 0);
      break;
    default:
      nextTime.setHours(nextTime.getHours() + 1, 0, 0, 0);
      break;
  }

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

function getLinkModeLabel(linkMode: LinkMode) {
  switch (linkMode) {
    case 'scanBarcode':
      return 'Scanned barcode';
    case 'saved':
      return 'Saved code';
    case 'make':
      return 'Made here';
    default:
      return 'Scanned QR';
  }
}

function getProofCodeTypeFromLinkMode(linkMode: LinkMode): AlarmProofCodeType {
  return linkMode === 'scanBarcode' ? 'barcode' : 'qr';
}

function getLinkModeFromProofCodeType(proofCodeType?: AlarmProofCodeType): LinkMode {
  return proofCodeType === 'barcode' ? 'scanBarcode' : 'scanQr';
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
  if (socialMode !== 'circle' || !selectedCircleId) {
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
  const { reduceMotion } = useMaterialPreferences();
  const params = useLocalSearchParams<{
    alarmId?: string;
    mode?: string;
    onboardingMode?: string;
    recoveryFocus?: string;
    prefillUseCaseType?: string;
    prefillLabel?: string;
    prefillRepeatSchedule?: string;
    prefillGracePeriodSeconds?: string;
    prefillCircleId?: string;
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
  const [useCaseType, setUseCaseType] = useState<UseCaseType>('custom');
  // Null until someone enters a place of their own.
  const [enteredPlace, setEnteredPlace] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [completionMethod, setCompletionMethod] = useState<CompletionMethod>('confirm');
  const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>([]);
  const [soundId, setSoundId] = useState<NotificationSoundId | undefined>(undefined);
  const [globalSoundId, setGlobalSoundId] = useState<NotificationSoundId>('terracotta-chime');
  const [expectedQrPayload, setExpectedQrPayload] = useState('');
  const [linkMode, setLinkMode] = useState<LinkMode>('scanQr');
  const [proofCodeCapturedAt, setProofCodeCapturedAt] = useState<string | null>(null);
  const [proofCodeVerifiedAt, setProofCodeVerifiedAt] = useState<string | null>(null);
  const [repeatSchedule, setRepeatSchedule] = useState<RepeatSchedule>('once');
  // The custom day set; kept while a preset is selected so switching back restores it.
  const [repeatDays, setRepeatDays] = useState<RepeatWeekday[]>(DEFAULT_CUSTOM_REPEAT_DAYS);
  const [gracePeriodSeconds, setGracePeriodSeconds] = useState('120');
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
  const scrollViewRef = useRef<ScrollView | null>(null);
  const nameInputRef = useRef<TextInput | null>(null);
  const scannerTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScannedPayloadRef = useRef<{ payload: string; purpose: ScannerPurpose; scannedAt: number } | null>(null);
  const saveInFlightRef = useRef(false);
  const newAlarmIdRef = useRef<string | null>(null);
  const [nameFocusRequest, setNameFocusRequest] = useState(0);
  const isEditMode = params.mode === 'edit' && typeof params.alarmId === 'string';
  const isReuseMode = params.mode === 'reuse' && typeof params.alarmId === 'string';
  const isOnboardingConversion = params.onboardingMode === 'convert_demo';
  const returnTo = useMemo(() => normalizeReturnToParam(params.returnTo), [params.returnTo]);
  const selectedTemplate = getCheckpointTemplate(useCaseType);
  const parsedGracePeriod = Number.parseInt(gracePeriodSeconds, 10);
  const gracePreviewSeconds = Number.isFinite(parsedGracePeriod) ? Math.max(parsedGracePeriod, 0) : 0;
  const hasLinkedProofCode = expectedQrPayload.trim().length > 0;
  const isScanCompletion = completionMethod === 'scan';
  // The category's example place only makes sense when there is a code to walk to.
  const placeObject = enteredPlace ?? (isScanCompletion ? selectedTemplate.defaultPlace : '');
  const canSaveCheckpoint = !isScanCompletion || hasLinkedProofCode;
  const shouldSaveFromDetailsStep = activeStep === 1 && canSaveCheckpoint;
  let footerButtonLabel = 'Link proof code';
  let footerHelperCopy = '';

  if (activeStep === 0) {
    footerButtonLabel = 'Choose a starting point';
    footerHelperCopy = 'Pick the routine you want to follow through on.';
  } else if (activeStep === 2) {
    if (!hasLinkedProofCode) {
      footerButtonLabel = 'Link a code';
      footerHelperCopy = 'Scan a QR code or barcode at the real place or object.';
    } else {
      footerButtonLabel = isSaving
        ? isOnboardingConversion
          ? 'Starting practice…'
          : 'Saving…'
        : isEditMode
          ? 'Save changes'
          : isOnboardingConversion
            ? 'Start practice clear'
            : 'Save checkpoint';
      footerHelperCopy = isOnboardingConversion
        ? 'You will clear this checkpoint once now, then keep the daily schedule.'
        : 'Code linked. Save when you are ready.';
    }
  } else if (shouldSaveFromDetailsStep) {
    footerButtonLabel = isOnboardingConversion
      ? (isSaving ? 'Starting practice…' : 'Start practice clear')
      : (isSaving ? 'Saving…' : isEditMode ? 'Save changes' : 'Save checkpoint');
    footerHelperCopy =
      notificationPermissionState === 'denied'
        ? 'Notifications are blocked in Settings. Turn them on before saving.'
        : notificationPermissionState === 'undetermined'
          ? 'We ask for notifications when you save, so the reminder can go live.'
          : `Reminders open the app to ${isScanCompletion ? 'scan' : 'check in'}. Keep notifications on.`;
  } else if (activeStep === 1) {
    footerHelperCopy =
      notificationPermissionState === 'undetermined'
        ? 'Next you will scan a code. Notifications are asked when you save.'
        : '';
  }
  const scheduleDate = useMemo(
    () => pickedScheduleDate ?? getDefaultScheduleDate(time),
    [pickedScheduleDate, time]
  );
  const scheduleDateLabel = formatScheduleDateLabel(scheduleDate);
  const formattedTime = useMemo(
    () =>
      time.toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      }),
    [time]
  );

  const refreshNotificationPermission = useCallback(async () => {
    const nextPermissionState = await getNotificationPermissionState().catch(
      () => 'undetermined' as NotificationPermissionState
    );
    setNotificationPermissionState(nextPermissionState);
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
    scannerMessage &&
      !isScannerVisible &&
      !permission?.granted &&
      (scannerPurpose === 'test' || linkMode === 'scanQr' || linkMode === 'scanBarcode')
  );
  const cameraFallbackTitle = permission?.canAskAgain === false ? 'Camera is blocked' : 'Camera is not ready';
  const cameraFallbackActionLabel = permission?.canAskAgain === false ? 'Open settings' : 'Allow camera';

  const applySocialSettingsToForm = useCallback((settings?: AlarmSocialSettings) => {
    const mode = getSocialSettingsMode(settings);

    setSocialMode(mode);
    setSelectedCircleId(mode === 'circle' ? settings?.circleId ?? null : null);
    setShareSuccesses(mode === 'circle' ? Boolean(settings?.shareSuccesses) : false);
    setShareMisses(mode === 'circle' ? Boolean(settings?.shareMisses) : true);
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
    if (repeatSchedule !== 'once' || isOnboardingConversion) {
      return undefined;
    }

    return combineDateAndTime(scheduleDate, time).getTime() <= Date.now()
      ? 'That time has already passed. Pick a later time or date.'
      : undefined;
  }, [isOnboardingConversion, repeatSchedule, scheduleDate, time]);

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
      void readNotificationPreferences()
        .then((preferences) => setGlobalSoundId(preferences.soundId ?? 'default'))
        .catch(() => null);
      setIsFirstCheckpoint(store.lifetimeAlarmCreations === 0 && store.successHistory.length === 0);
      setErrors({});

      if (!params.alarmId || (!isEditMode && !isReuseMode)) {
        const prefilledTemplate = getCheckpointTemplateDefaults(params.prefillUseCaseType);
        const prefilledGracePeriod = Number.parseInt(params.prefillGracePeriodSeconds ?? '', 10);
        const shouldGuideFirstRun = isOnboardingConversion || store.lifetimeAlarmCreations === 0;
        const hasPrefillUseCase =
          typeof params.prefillUseCaseType === 'string' && params.prefillUseCaseType.length > 0;

        setSourceAlarm(null);
        setUseCaseType(prefilledTemplate.useCaseType);
        setLabel(typeof params.prefillLabel === 'string' ? params.prefillLabel : prefilledTemplate.label);
        setEnteredPlace(null);
        setNotes('');
        setCompletionMethod(prefilledTemplate.completionMethod);
        setChecklistItems([]);
        setSoundId(undefined);
        setExpectedQrPayload('');
        setLinkMode('scanQr');
        setProofCodeCapturedAt(null);
        setProofCodeVerifiedAt(null);
        setSelectedSavedCodePresetId(null);
        applySocialSettingsToForm(
          params.prefillCircleId
            ? { circleId: params.prefillCircleId, shareMisses: true, shareSuccesses: true }
            : undefined
        );
        setRepeatSchedule(normalizeRepeatScheduleParam(params.prefillRepeatSchedule, prefilledTemplate.repeatSchedule));
        setGracePeriodSeconds(
          Number.isFinite(prefilledGracePeriod) && prefilledGracePeriod >= 15
            ? String(prefilledGracePeriod)
            : String(shouldGuideFirstRun ? FIRST_RUN_GRACE_SECONDS : prefilledTemplate.gracePeriodSeconds)
        );
        setTime(shouldGuideFirstRun ? createFirstRunTime(prefilledTemplate.useCaseType) : createInitialTime());
        setPickedScheduleDate(null);
        setActiveStep(shouldGuideFirstRun && !hasPrefillUseCase ? 0 : 1);
        setExpandedField(shouldGuideFirstRun ? 'schedule' : null);
        return;
      }

      const alarm = store.alarms.find((candidate) => candidate.id === params.alarmId) ?? null;
      setActiveStep(1);

      if (!alarm) {
        setSourceAlarm(null);
        setUseCaseType('custom');
        setLabel('');
        setEnteredPlace(null);
        setNotes('');
        setCompletionMethod('confirm');
        setChecklistItems([]);
        setSoundId(undefined);
        setExpectedQrPayload('');
        setLinkMode('scanQr');
        setProofCodeCapturedAt(null);
        setProofCodeVerifiedAt(null);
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
      setLabel(alarm.label);
      setUseCaseType(alarm.useCaseType);
      // A scan checkpoint saved without a place keeps its empty field instead of getting the example.
      setEnteredPlace(getEnteredPlace(alarm) || (alarm.completionMethod === 'scan' ? '' : null));
      setNotes(alarm.notes ?? '');
      setCompletionMethod(alarm.completionMethod);
      setChecklistItems(alarm.checklistItems ?? []);
      setSoundId(alarm.soundId);
      setExpectedQrPayload(alarm.expectedQrPayload);
      setLinkMode(getLinkModeFromProofCodeType(alarm.proofCodeType));
      setProofCodeCapturedAt(alarm.createdAt);
      setProofCodeVerifiedAt(null);
      setSelectedSavedCodePresetId(null);
      applySocialSettingsToForm(alarm.socialSettings);
      setRepeatSchedule(alarm.repeatSchedule);
      setRepeatDays(
        alarm.repeatSchedule === 'custom' && alarm.repeatDays?.length ? alarm.repeatDays : DEFAULT_CUSTOM_REPEAT_DAYS
      );
      setGracePeriodSeconds(String(alarm.gracePeriodSeconds));
    };

    void loadFormData();
  }, [
    isEditMode,
    isOnboardingConversion,
    isReuseMode,
    applySocialSettingsToForm,
    params.alarmId,
    params.prefillCircleId,
    params.prefillGracePeriodSeconds,
    params.prefillLabel,
    params.prefillRepeatSchedule,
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
    const frame = requestAnimationFrame(() => {
      scrollViewRef.current?.scrollTo({ y: 0, animated: !reduceMotion });
    });

    return () => cancelAnimationFrame(frame);
  }, [activeStep, reduceMotion]);

  useEffect(() => {
    if (nameFocusRequest === 0 || activeStep !== 1 || expandedField !== 'name') {
      return;
    }

    const frame = requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });

    return () => cancelAnimationFrame(frame);
  }, [activeStep, expandedField, nameFocusRequest]);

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

  const handleSelectFirstUseCase = useCallback(async (nextUseCaseType: UseCaseType) => {
    const defaults = getCheckpointTemplateDefaults(nextUseCaseType);
    setUseCaseType(defaults.useCaseType);
    setLabel(defaults.label);
    setEnteredPlace(null);
    setCompletionMethod(defaults.completionMethod);
    setChecklistItems([]);
    setRepeatSchedule(defaults.repeatSchedule === 'once' ? 'daily' : defaults.repeatSchedule);
    setGracePeriodSeconds(String(FIRST_RUN_GRACE_SECONDS));
    setTime(createFirstRunTime(defaults.useCaseType));
    setPickedScheduleDate(null);
    setErrors({});
    setActiveStep(1);
    setExpandedField('schedule');
    await trackAnalyticsEvent('use_case_selected', {
      source: 'onboarding',
      useCaseType: defaults.useCaseType,
    });
  }, []);

  const validateDetailsStep = useCallback(() => {
    const nextErrors: FormErrors = {};

    if (!label.trim()) {
      nextErrors.label = 'Enter a checkpoint name.';
    }

    if (Number.isNaN(parsedGracePeriod) || parsedGracePeriod < 15) {
      nextErrors.gracePeriodSeconds = 'Use at least 15 seconds.';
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
  }, [getOneTimeScheduleError, label, parsedGracePeriod]);

  const handleReturnToDetailsStep = useCallback(() => {
    setActiveStep(1);
    setExpandedField(null);
    setIsScannerVisible(false);
  }, []);

  const handleUseConfirmInstead = useCallback(() => {
    setCompletionMethod('confirm');
    setErrors((currentErrors) => ({ ...currentErrors, expectedQrPayload: undefined }));
    handleReturnToDetailsStep();
  }, [handleReturnToDetailsStep]);

  const handleReturnFromDetailsStep = useCallback(() => {
    if (isOnboardingConversion || isFirstCheckpoint) {
      setActiveStep(0);
      setExpandedField(null);
      return;
    }

    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace(returnTo);
  }, [isFirstCheckpoint, isOnboardingConversion, returnTo, router]);

  // Only intercept an actual attempt to leave an unfinished link-code step.
  // Once saving starts, the success redirect must be allowed to remove this screen.
  usePreventRemove(activeStep === 2 && !isSaving, handleReturnToDetailsStep);

  const handleOpenScanner = useCallback(async (mode: Extract<LinkMode, 'scanQr' | 'scanBarcode'>) => {
    setLinkMode(mode);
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

    if (!expectedQrPayload.trim()) {
      void handleOpenScanner(linkMode === 'scanBarcode' ? 'scanBarcode' : 'scanQr');
    }
  }, [expectedQrPayload, handleOpenScanner, linkMode]);

  const handleClearProofCode = useCallback(() => {
    setExpectedQrPayload('');
    setProofCodeCapturedAt(null);
    setProofCodeVerifiedAt(null);
    setSelectedSavedCodePresetId(null);
    setErrors((currentErrors) => ({
      ...currentErrors,
      expectedQrPayload: undefined,
    }));
    void handleOpenScanner('scanQr');
  }, [handleOpenScanner]);

  const handleContinueToLinkCode = useCallback(() => {
    if (!validateDetailsStep()) {
      if (!label.trim()) {
        focusNameField();
      }
      return;
    }

    // Link code is a camera action. Notifications are requested at save, when the
    // reminder actually goes live — never stack two OS prompts on one tap.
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
    setExpectedQrPayload(preset.expectedQrPayload);
    setProofCodeCapturedAt(preset.createdAt);
    setProofCodeVerifiedAt(null);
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
    setProofCodeCapturedAt(new Date().toISOString());
    setProofCodeVerifiedAt(null);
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
          title: action === 'print' ? 'Unable to print' : 'Unable to share',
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
    ({ data }: BarcodeScanningResult) => {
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
        setProofCodeVerifiedAt(didMatch ? new Date().toISOString() : null);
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
      setExpectedQrPayload(data);
      setProofCodeCapturedAt(new Date().toISOString());
      setProofCodeVerifiedAt(null);
      setSelectedSavedCodePresetId(null);
      setErrors((currentErrors) => ({
        ...currentErrors,
        expectedQrPayload: undefined,
      }));
      setScannerMessage(linkMode === 'scanBarcode' ? 'Barcode payload captured.' : 'QR payload captured.');
      setIsScannerVisible(false);

      if (scannerTimeoutRef.current) {
        clearTimeout(scannerTimeoutRef.current);
      }

      scannerTimeoutRef.current = setTimeout(() => {
        setIsScannerEnabled(true);
      }, 500);
    },
    [expectedQrPayload, isScannerEnabled, linkMode, scannerPurpose]
  );

  const handleCancel = useCallback(() => {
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
      nextErrors.label = 'Enter a checkpoint name.';
    }

    if (isScanCompletion && !trimmedExpectedQrPayload) {
      nextErrors.expectedQrPayload = 'Scan or choose the exact code this checkpoint should accept.';
    }

    if (Number.isNaN(gracePeriod) || gracePeriod < 15) {
      nextErrors.gracePeriodSeconds = 'Use 15 seconds or more.';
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

    let scheduledNotificationIds: string[] | undefined;
    let didNavigateAway = false;

    try {
      const store = await readAlarmStore();
      const hasNotificationPermission = await ensureNotificationPermissionsAsync();
      const nextNotificationPermissionState = await getNotificationPermissionState().catch(
        () => (hasNotificationPermission ? 'granted' : 'denied') as NotificationPermissionState
      );

      if (!hasNotificationPermission) {
        setNotificationPermissionState(nextNotificationPermissionState);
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

      // Avoid a permission-state re-render while leaving for practice — that flash
      // is what makes the create form reappear after the OS dialog.
      if (!isOnboardingConversion) {
        setNotificationPermissionState(nextNotificationPermissionState);
      }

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
        completionMethod,
        expectedQrPayload: isScanCompletion ? trimmedExpectedQrPayload : '',
        proofCodeType: isScanCompletion ? getProofCodeTypeFromLinkMode(linkMode) : undefined,
        checklistItems: savedChecklistItems,
        soundId,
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

      // A practice clear is already happening in the foreground, so it does not
      // need (and must not create) a local notification with a past trigger.
      // Its immediate scheduledFor makes the alarm live; a successful clear
      // schedules the first real recurring notification in RingingScreen.
      const scheduled = isOnboardingConversion
        ? {
            notificationIds: [] as string[],
            notificationRegistrations: [],
            scheduledFor: new Date().toISOString(),
            strategyKey: undefined,
            omittedKinds: [],
          }
        : await scheduleAlarmNotificationAsync(
            baseAlarm,
            repeatSchedule === 'once'
              ? { scheduledFor: combineDateAndTime(scheduleDate, time).toISOString() }
              : undefined
          );
      scheduledNotificationIds = scheduled.notificationIds;

      if (isEditMode && sourceAlarm?.notificationIds) {
        await cancelAlarmNotificationAsync(sourceAlarm.notificationIds);
      }

      const nextAlarm: Alarm = {
        ...baseAlarm,
        isPracticeRun: isOnboardingConversion,
        notificationIds: scheduled.notificationIds,
        notificationRegistrations: scheduled.notificationRegistrations,
        scheduledFor: scheduled.scheduledFor,
        notificationStrategyKey: scheduled.strategyKey,
      };

      if (isEditMode && sourceAlarm) {
        await updateAlarm(nextAlarm);
      } else {
        await saveNewAlarm(nextAlarm);
        if (isOnboardingConversion) {
          await trackAnalyticsEvent('demo_checkpoint_created', {
            useCaseType,
          });
        }
        await trackAnalyticsEvent('recurring_checkpoint_saved', {
          checkpointId: nextAlarm.id,
          useCaseType,
          repeatSchedule,
          gracePeriodSeconds: gracePeriod,
          completionMethod,
          checklistItemCount: savedChecklistItems?.length ?? 0,
          creationCountBeforeSave: store.lifetimeAlarmCreations,
          source: isReuseMode ? 'reuse' : 'new',
          socialMode: nextSocialSettings ? 'circle' : 'private',
        });
      }

      if (isOnboardingConversion && !isEditMode) {
        await markOnboardingCompleted();
        if (!navigation.isFocused()) return;
        didNavigateAway = true;
        router.replace({
          pathname: '/ringing',
          params: {
            alarmId: nextAlarm.id,
          },
        });
        return;
      }

      const exactAlarmAccess = await getExactAlarmAccessState();
      if (scheduled.omittedKinds.length > 0 || exactAlarmAccess === 'inexact') {
        const omittedCopy = scheduled.omittedKinds.length > 0
          ? ` Optional ${scheduled.omittedKinds.join(' and ')} reminders were omitted because the device notification limit was reached.`
          : '';
        const timingCopy = exactAlarmAccess === 'inexact'
          ? ' Android exact alarm access is off, so the reminder may be delayed. You can enable it from Account → Notifications.'
          : '';
        await alert({
          title: 'Checkpoint saved with a warning',
          description: `${timingCopy}${omittedCopy}`.trim(),
          icon: 'notifications-outline',
          tone: 'warning',
        });
      }

      if (!navigation.isFocused()) return;
      didNavigateAway = true;
      if (returnTo === '/' || returnTo === '/alarms') {
        router.replace({ pathname: returnTo, params: { savedCheckpoint: nextAlarm.id } });
      } else {
        router.replace(returnTo);
      }
    } catch (error) {
      if (scheduledNotificationIds) {
        await cancelAlarmNotificationAsync(scheduledNotificationIds);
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
    alert,
    confirm,
    checklistItems,
    completionMethod,
    expectedQrPayload,
    focusNameField,
    getOneTimeScheduleError,
    gracePeriodSeconds,
    isEditMode,
    isOnboardingConversion,
    isReuseMode,
    isScanCompletion,
    label,
    linkMode,
    notes,
    placeObject,
    repeatDays,
    repeatSchedule,
    returnTo,
    router,
    navigation,
    scheduleDate,
    selectedCircleId,
    shareMisses,
    shareSuccesses,
    socialMode,
    soundId,
    sourceAlarm,
    time,
    useCaseType,
  ]);

  const hasStartStep = isOnboardingConversion || isFirstCheckpoint;
  const totalSteps = hasStartStep ? (isScanCompletion ? 3 : 2) : isScanCompletion ? 2 : 1;
  const currentStepNumber = hasStartStep
    ? Math.min(activeStep + 1, totalSteps)
    : activeStep === 2
      ? totalSteps
      : 1;
  const hasCheckpointName = label.trim().length > 0;
  const stepProgressTarget =
    totalSteps > 1
      ? currentStepNumber / totalSteps
      : hasCheckpointName
        ? 1
        : 0.55;
  const stepProgressLabel =
    totalSteps > 1
      ? `Step ${currentStepNumber} of ${totalSteps}`
      : hasCheckpointName
        ? 'Ready to save'
        : 'Details';
  const stepStageName =
    activeStep === 0
      ? 'Routine'
      : activeStep === 2
        ? 'Proof code'
        : isScanCompletion
          ? 'Details · Code next'
          : 'Schedule & finish';

  const previewName = label.trim() || selectedTemplate.defaultLabel || 'New checkpoint';
  const previewMethod =
    completionMethod === 'scan'
      ? linkMode === 'scanBarcode'
        ? 'Barcode'
        : 'QR Scan'
      : checklistItems.length > 0
        ? `Confirm · ${checklistItems.length}`
        : 'Confirm';
  const previewWhen = repeatSchedule === 'once' ? scheduleDateLabel : getRepeatLabel(repeatSchedule, repeatDays);
  const previewSummary = `${previewName} · ${formattedTime} ${previewWhen} · ${previewMethod}`;
  const previewIcon: keyof typeof Ionicons.glyphMap =
    completionMethod === 'scan'
      ? linkMode === 'scanBarcode'
        ? 'barcode-outline'
        : 'qr-code-outline'
      : 'checkmark-done-outline';
  const isPreviewReady = hasCheckpointName && canSaveCheckpoint && !getOneTimeScheduleError();

  return (
    <View style={styles.createRoot} pointerEvents={isSaving && isOnboardingConversion ? 'none' : 'auto'}>
      <AppScreen
        contentStyle={styles.screenContent}
        footer={
          activeStep === 0 ? null : (
            <View style={styles.bottomFooter}>
              <CheckpointPreviewPill
                icon={previewIcon}
                ready={isPreviewReady}
                reduceMotion={reduceMotion}
                summary={previewSummary}
              />
              <FlowFooterButton
                disabled={isSaving}
                icon={canSaveCheckpoint ? 'checkmark' : activeStep === 2 ? 'scan' : 'qr-code-outline'}
                label={footerButtonLabel}
                onPress={
                  activeStep === 2
                    ? !hasLinkedProofCode
                      ? () => void handleOpenScanner(linkMode === 'scanBarcode' ? 'scanBarcode' : 'scanQr')
                      : handleSave
                    : shouldSaveFromDetailsStep
                      ? handleSave
                      : handleContinueToLinkCode
                }
              />
              {footerHelperCopy ? (
                <View style={styles.footerHelper}>
                  <Ionicons color={colors.muted} name="lock-closed-outline" size={12} />
                  <Text style={[styles.footerHelperText, { color: colors.textSoft }]}>{footerHelperCopy}</Text>
                </View>
              ) : null}
            </View>
          )
        }
        keyboardAware
        scrollProps={{
          keyboardDismissMode: Platform.OS === 'ios' ? 'interactive' : 'on-drag',
        }}
        scrollRef={scrollViewRef}>
      <FlowTopBar
        leftAccessibilityLabel={
          activeStep === 0
            ? 'Close first checkpoint setup'
            : activeStep === 1
              ? isOnboardingConversion || isFirstCheckpoint
                ? 'Back to starting point'
                : 'Close create checkpoint'
              : 'Back to create checkpoint'
        }
        leftIcon={activeStep === 0 || (activeStep === 1 && !(isOnboardingConversion || isFirstCheckpoint)) ? 'close' : 'chevron-back'}
        onLeftPress={
          activeStep === 0 ? handleCancel : activeStep === 1 ? handleReturnFromDetailsStep : handleReturnToDetailsStep
        }
        subtitle={
          activeStep === 0
            ? 'One routine to follow through on.'
            : activeStep === 1
              ? isOnboardingConversion
                ? isScanCompletion
                  ? 'Then link a code and clear it once.'
                  : 'Then clear it once to see how it works.'
                : isEditMode
                  ? 'Change what you need, then save.'
                  : 'Set it up in a minute.'
              : isOnboardingConversion
                ? 'Link a code, then clear it once.'
                : 'Choose the code that proves completion.'
        }
        title={
          activeStep === 0
            ? 'Start with one'
            : activeStep === 1
              ? isEditMode
                ? 'Edit checkpoint'
                : isOnboardingConversion
                  ? 'First checkpoint'
                  : 'New checkpoint'
              : 'Proof code'
        }
      />

      <CreateStepProgressBar
        label={stepProgressLabel}
        progress={stepProgressTarget}
        reduceMotion={reduceMotion}
        stageName={stepStageName}
      />

      {activeStep === 0 ? (
        <FirstUseCaseStep colors={colors} onSelect={(nextUseCaseType) => void handleSelectFirstUseCase(nextUseCaseType)} />
      ) : activeStep === 1 ? (
        <CreateDetailsStep
          checklistItems={checklistItems}
          colors={colors}
          completionMethod={completionMethod}
          errors={errors}
          expandedField={expandedField}
          formattedTime={formattedTime}
          gracePeriodSeconds={gracePeriodSeconds}
          gracePreviewSeconds={gracePreviewSeconds}
          guidedFirstRun={(isOnboardingConversion || isFirstCheckpoint) && !params.prefillCircleId}
          isForCircle={Boolean(params.prefillCircleId)}
          label={label}
          nameInputRef={nameInputRef}
          proofCodeVerifiedAt={proofCodeVerifiedAt}
          hasLinkedProofCode={hasLinkedProofCode}
          notes={notes}
          onAddChecklistItem={handleAddChecklistItem}
          onCompletionMethodChange={setCompletionMethod}
          onDismissKeyboard={dismissKeyboard}
          onExpectedCodePress={handleContinueToLinkCode}
          onFieldToggle={toggleField}
          onMoveChecklistItemUp={handleMoveChecklistItemUp}
          onRemoveChecklistItem={handleRemoveChecklistItem}
          onGracePeriodChange={(nextValue) => {
            setGracePeriodSeconds(nextValue);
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
          onSelectedCircleChange={setSelectedCircleId}
          onShareMissesToggle={handleShareMissesToggle}
          onShareSuccessesToggle={handleShareSuccessesToggle}
          onSocialModeChange={handleSocialModeChange}
          onTemplateSelect={(nextUseCaseType) => {
            const defaults = getCheckpointTemplateDefaults(nextUseCaseType);
            setUseCaseType(defaults.useCaseType);
            setRepeatSchedule(defaults.repeatSchedule === 'once' ? 'daily' : defaults.repeatSchedule);
            setGracePeriodSeconds(
              String(isOnboardingConversion || isFirstCheckpoint ? FIRST_RUN_GRACE_SECONDS : defaults.gracePeriodSeconds)
            );
            // Follow the new routine's suggestion unless this checkpoint already has its own way to finish.
            if (
              !isEditMode &&
              !hasLinkedProofCode &&
              completionMethod === selectedTemplate.defaultCompletionMethod
            ) {
              setCompletionMethod(defaults.completionMethod);
            }
            if (!label.trim() || label === selectedTemplate.defaultLabel) {
              setLabel(defaults.label);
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
          time={time}
        />
      ) : (
        <LinkCodeStep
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

function FirstUseCaseStep({
  colors,
  onSelect,
}: {
  colors: ReturnType<typeof getAppColors>;
  onSelect: (value: UseCaseType) => void;
}) {
  return (
    <View style={styles.firstUseCaseLayout}>
      <Text style={[styles.firstUseCaseIntro, { color: colors.textSoft }]}>
        Choose one routine. You will check in when it is done, then clear it once so the loop clicks. Wake-ups
        start with a code to scan; every routine can use one.
      </Text>
      <GlassSurface material="sheet" style={styles.firstUseCaseList}>
        {FIRST_CHECKPOINT_TEMPLATES.map((template) => (
          <Pressable
            accessibilityLabel={`${template.title}. ${template.description}`}
            accessibilityRole="button"
            key={template.id}
            onPress={() => onSelect(template.id)}
            style={({ pressed }) => [
              styles.firstUseCaseCard,
              { borderBottomColor: colors.line },
              pressed && styles.pressed,
            ]}>
            <View style={[styles.firstUseCaseIcon, { backgroundColor: colors.primarySurface }]}>
              <Ionicons color={colors.primary} name={getFirstRunUseCaseIcon(template.id)} size={22} />
            </View>
            <View style={styles.firstUseCaseCopy}>
              <Text style={[styles.firstUseCaseTitle, { color: colors.text }]}>{template.title}</Text>
              <Text style={[styles.firstUseCaseDescription, { color: colors.textSoft }]}>{template.description}</Text>
            </View>
            <Ionicons color={colors.muted} name="chevron-forward" size={18} />
          </Pressable>
        ))}
      </GlassSurface>
      <View style={[styles.firstUseCaseNote, { backgroundColor: colors.panel, borderColor: colors.line }]}>
        <Ionicons color={colors.primary} name="notifications-outline" size={16} />
        <Text style={[styles.firstUseCaseNoteText, { color: colors.textSoft }]}>
          Reminders open the app so you can check in. Keep notifications on for the best result.
        </Text>
      </View>
    </View>
  );
}

function CreateDetailsStep({
  checklistItems,
  colors,
  completionMethod,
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
  onCompletionMethodChange,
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
  socialCircles,
  socialCirclesError,
  socialMode,
  socialSessionState,
  soundId,
  time,
}: {
  checklistItems: ChecklistItem[];
  colors: ReturnType<typeof getAppColors>;
  completionMethod: CompletionMethod;
  errors: FormErrors;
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
  nameInputRef: RefObject<TextInput | null>;
  notes: string;
  onAddChecklistItem: (label: string) => boolean;
  onCompletionMethodChange: (value: CompletionMethod) => void;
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
}) {
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [isDateCalendarVisible, setIsDateCalendarVisible] = useState(false);
  const [isTimePickerVisible, setIsTimePickerVisible] = useState(false);
  const colorScheme = useColorScheme();
  const today = startOfLocalDay(new Date());
  const tomorrow = addLocalDays(today, 1);
  const maximumScheduleDate = addLocalDays(today, MAX_ONE_TIME_DAYS_AHEAD);
  const isCustomScheduleDate = !isSameLocalDay(scheduleDate, today) && !isSameLocalDay(scheduleDate, tomorrow);
  const activeRepeatDays = getRepeatRuleDays(getRepeatRule({ repeatSchedule, repeatDays }));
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
  // The routine's suggested way to finish comes first.
  const completionOptions: CompletionMethod[] =
    selectedTemplate.defaultCompletionMethod === 'scan' ? ['scan', 'confirm'] : ['confirm', 'scan'];
  const selectedCircleName = findCircleName(socialCircles, selectedCircleId ?? undefined);
  const accountabilityValue =
    socialMode === 'circle' && selectedCircleId
      ? selectedCircleName ?? 'Shared circle'
      : 'Private';
  const accountabilityDescription =
    socialMode === 'circle' && selectedCircleId
      ? getSharedOutcomeLabel({ circleId: selectedCircleId, shareMisses, shareSuccesses })
      : 'Not shared';
  const accountabilityRow = (
    <CreateFieldRow
      description={accountabilityDescription}
      expanded={expandedField === 'accountability'}
      icon="people-outline"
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

  return (
    <View style={styles.detailsLayout}>
      {guidedFirstRun ? (
        <View style={[styles.guidedBanner, { backgroundColor: colors.primarySurface, borderColor: colors.ring }]}>
          <Ionicons color={colors.primary} name="flash-outline" size={18} />
          <Text style={[styles.guidedBannerText, { color: colors.text }]}>
            Practice clear starts as soon as you save. After that, your usual schedule takes over.
          </Text>
        </View>
      ) : null}

      <View style={styles.nameSection}>
        <AppInput
          autoCapitalize="sentences"
          error={errors.label}
          inputStyle={styles.nameInput}
          label="Checkpoint name"
          maxLength={MAX_CHECKPOINT_NAME_LENGTH}
          onChangeText={onLabelChange}
          onFocus={() => {
            onNameFocus();
            setShowMoreOptions(false);
          }}
          placeholder="e.g. Take vitamins"
          ref={nameInputRef}
          value={label}
        />
      </View>

      <View style={styles.corePanel}>
        <GlassMaterial material="sheet" />
        {isForCircle ? accountabilityRow : null}
        <CreateFieldRow
          description={repeatSchedule === 'once' ? scheduleDateLabel : getRepeatLabel(repeatSchedule, repeatDays)}
          expanded={expandedField === 'schedule'}
          icon="alarm-outline"
          onPress={() => onFieldToggle('schedule')}
          title="When"
          value={formattedTime}>
          {errors.schedule ? (
            <View
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
              style={[styles.scheduleErrorBanner, { backgroundColor: withAlpha(colors.danger, '14'), borderColor: withAlpha(colors.danger, '40') }]}>
              <Ionicons color={colors.danger} name="alert-circle-outline" size={18} />
              <Text style={[styles.errorText, styles.scheduleErrorText, { color: colors.danger }]}>{errors.schedule}</Text>
            </View>
          ) : null}
          <View style={[styles.pickerPanel, { backgroundColor: colors.panelMuted }]}>
            <Text style={[TextPresets.label, { color: colors.text }]}>
              {guidedFirstRun ? 'Usual time after practice' : 'Time'}
            </Text>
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

                return (
                  <Pressable
                    accessibilityLabel={
                      preset.kind === 'relative'
                        ? `Set time to ${preset.offsetMinutes} minutes from now`
                        : `Set time to ${preset.label}`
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
                    style={({ pressed }) => [
                      styles.quickTimeChip,
                      {
                        backgroundColor: isSelected
                          ? colors.primary
                          : isRelative
                            ? colors.primarySurface
                            : colors.elevated,
                        borderColor: isSelected
                          ? colors.primaryStrong
                          : isRelative
                            ? colors.ring
                            : colors.line,
                      },
                      pressed && styles.pressed,
                    ]}>
                    <Text
                      style={[
                        styles.quickTimeChipLabel,
                        {
                          color: isSelected
                            ? colors.primaryText
                            : isRelative
                              ? colors.primary
                              : colors.text,
                        },
                      ]}>
                      {preset.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Pressable
              accessibilityHint="Opens the time picker"
              accessibilityLabel={`Time, ${formattedTime}`}
              accessibilityRole="button"
              onPress={openTimePicker}
              style={({ pressed }) => [
                styles.timeButton,
                { backgroundColor: colors.elevated, borderColor: colors.line },
                pressed && styles.pressed,
              ]}>
              <Text maxFontSizeMultiplier={1.4} style={[styles.timeButtonValue, { color: colors.text }]}>
                {formattedTime}
              </Text>
              <Text style={[styles.timeButtonAction, { color: colors.primary }]}>Change</Text>
            </Pressable>
            {Platform.OS === 'android' ? null : (
              <DateTimeSheet
                confirmLabel="Set time"
                mode="time"
                onClose={() => setIsTimePickerVisible(false)}
                onConfirm={(nextTime) => {
                  setIsTimePickerVisible(false);
                  onQuickTimeSelect(nextTime);
                }}
                title={guidedFirstRun ? 'Usual time' : 'Time'}
                value={time}
                visible={isTimePickerVisible}
              />
            )}
          </View>
          <Text style={[styles.editorLabel, { color: colors.textSoft }]}>REPEATS</Text>
          <View style={styles.optionGrid}>
            {REPEAT_OPTIONS.map((option) => (
              <OptionChip
                key={option.value}
                onPress={() => onRepeatScheduleChange(option.value)}
                selected={repeatSchedule === option.value}
                style={styles.repeatOptionChip}
                title={option.label}
              />
            ))}
          </View>
          {activeRepeatDays ? (
            <>
              <Text style={[styles.editorLabel, { color: colors.textSoft }]}>ON THESE DAYS</Text>
              <View accessibilityRole="toolbar" style={styles.weekdayRow}>
                {DISPLAY_WEEKDAY_ORDER.map((day) => {
                  const isOn = activeRepeatDays.includes(day);
                  const isLastOn = isOn && activeRepeatDays.length === 1;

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
                        {
                          backgroundColor: isOn ? colors.primary : colors.elevated,
                          borderColor: isOn ? colors.primary : colors.line,
                        },
                        pressed && styles.pressed,
                      ]}>
                      <Text style={[styles.weekdayToggleText, { color: isOn ? colors.primaryText : colors.text }]}>
                        {WEEKDAY_TOGGLE_LETTERS[day]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}
          {repeatSchedule === 'once' ? (
            <>
              <Text style={[styles.editorLabel, { color: colors.textSoft }]}>DATE</Text>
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
              {Platform.OS === 'ios' && isDateCalendarVisible ? (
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
              ) : null}
            </>
          ) : null}
        </CreateFieldRow>

        <CreateFieldRow
          description={
            completionMethod === 'scan'
              ? 'How long you have to reach the code after the reminder'
              : 'How long you have to check in after the reminder'
          }
          expanded={expandedField === 'window'}
          icon="timer-outline"
          onPress={() => onFieldToggle('window')}
          title="Time to check in"
          value={formatGracePeriodLabel(gracePreviewSeconds || 0)}>
          <View style={styles.optionGrid}>
            {GRACE_PRESET_OPTIONS.map((option) => (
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
            helper="Minimum 15 seconds"
            keyboardType="number-pad"
            label="Custom seconds"
            onChangeText={onGracePeriodChange}
            placeholder="600"
            value={gracePeriodSeconds}
          />
        </CreateFieldRow>

        <CreateFieldRow
          description={
            completionMethod === 'scan'
              ? 'Walk to a linked code and scan it'
              : 'Check in from the app when it is done'
          }
          expanded={expandedField === 'completion'}
          icon={completionMethod === 'scan' ? 'scan-outline' : 'checkmark-done-outline'}
          onPress={() => onFieldToggle('completion')}
          title="How you finish"
          value={completionMethod === 'scan' ? 'Scan a code' : 'Confirm'}>
          <View style={styles.optionGrid}>
            {completionOptions.map((method) =>
              method === 'scan' ? (
                <OptionChip
                  description="Harder to skip. Walk to a QR code or barcode"
                  key={method}
                  onPress={() => onCompletionMethodChange('scan')}
                  selected={completionMethod === 'scan'}
                  title="Scan a code"
                />
              ) : (
                <OptionChip
                  description="Check in from the app"
                  key={method}
                  onPress={() => onCompletionMethodChange('confirm')}
                  selected={completionMethod === 'confirm'}
                  title="Confirm"
                />
              )
            )}
          </View>
          {completionMethod === 'confirm' && selectedTemplate.confirmCaution ? (
            <View style={[styles.completionCaution, { backgroundColor: colors.warningSurface, borderColor: colors.line }]}>
              <Ionicons color={colors.warning} name="alert-circle-outline" size={16} />
              <Text style={[styles.completionCautionText, { color: colors.textSoft }]}>
                {selectedTemplate.confirmCaution} You will hold the button to confirm.
              </Text>
            </View>
          ) : null}
        </CreateFieldRow>

        {completionMethod === 'scan' ? (
          <CreateFieldRow
            description={
              hasLinkedProofCode
                ? proofCodeVerifiedAt
                  ? 'Tested and ready'
                  : 'Ready to use'
                : 'Scan a QR code or barcode'
            }
            expanded={false}
            icon={hasLinkedProofCode ? (proofCodeVerifiedAt ? 'checkmark-circle-outline' : 'qr-code-outline') : 'qr-code-outline'}
            onPress={() => {
              onDismissKeyboard();
              onExpectedCodePress();
            }}
            title="Proof code"
            value={hasLinkedProofCode ? (proofCodeVerifiedAt ? 'Tested' : 'Linked') : 'Add'}
          />
        ) : null}

        <CreateFieldRow
          description="Things to tick off before you finish"
          expanded={expandedField === 'checklist'}
          icon="list-outline"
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
          guidedFirstRun || isForCircle ? 'Category, sound, location, and notes' : 'Category, sound, sharing, location, and notes'
        }>
        <View style={styles.optionalPanel}>
          <GlassMaterial material="sheet" />
          <CreateFieldRow
            description="Helps personalize defaults"
            expanded={expandedField === 'category'}
            icon="shapes-outline"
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

          <CreateFieldRow
            description="Override your Soundscape for this checkpoint"
            expanded={expandedField === 'sound'}
            icon="musical-notes-outline"
            onPress={() => onFieldToggle('sound')}
            title="Sound"
            value={soundId ? getNotificationSoundOption(soundId).label : 'Soundscape'}>
            <SoundscapePicker inheritFrom={globalSoundId} onChange={onSoundChange} value={soundId} />
          </CreateFieldRow>

          {!guidedFirstRun && !isForCircle ? accountabilityRow : null}

          <CreateFieldRow
            description={completionMethod === 'scan' ? 'Where the proof code lives' : 'Where you do it'}
            expanded={expandedField === 'place'}
            icon="location-outline"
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
            icon="document-text-outline"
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
    </View>
  );
}

function LinkCodeStep({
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
  onOpenScanner: (mode: Extract<LinkMode, 'scanQr' | 'scanBarcode'>) => void;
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
  const activeBarcodeTypes =
    scannerPurpose === 'test' || linkMode === 'scanBarcode' ? PROOF_CODE_BARCODE_TYPES : QR_BARCODE_TYPES;
  const cameraScannerKey = `${scannerPurpose}:${linkMode}`;
  const selectedSavedCodePreset = savedCodePresets.find((preset) => preset.id === selectedSavedCodePresetId) ?? null;
  const isMade = isMadeCode(expectedQrPayload);

  useEffect(() => {
    if (!isScannerVisible) {
      setIsTorchEnabled(false);
    }
  }, [isScannerVisible]);

  return (
    <>
      <View style={styles.scanModeGrid}>
        <LinkModeTile
          glyph="scan-outline"
          label="Scan QR code"
          onPress={() => onOpenScanner('scanQr')}
          selected={linkMode === 'scanQr'}
        />
        <LinkModeTile
          glyph="barcode-outline"
          label="Scan barcode"
          onPress={() => onOpenScanner('scanBarcode')}
          selected={linkMode === 'scanBarcode'}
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
          <FlowSectionLabel>SAVED CODES</FlowSectionLabel>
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
                style={
                  isSelected
                    ? {
                        backgroundColor: colors.successSurface,
                        borderColor: colors.success,
                      }
                    : undefined
                }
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
        <FlowPanel style={styles.scannerPanel}>
          <View style={styles.scannerHeader}>
            <View style={styles.scannerCopy}>
              <Text style={[TextPresets.label, { color: colors.text }]}>
                {scannerPurpose === 'test' ? 'Test scan' : linkMode === 'scanBarcode' ? 'Scan barcode' : 'Scan QR code'}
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
              key={cameraScannerKey}
              barcodeTypes={activeBarcodeTypes}
              enableTorch={isTorchEnabled}
              onBarcodeScanned={isScannerEnabled ? onBarcodeScanned : undefined}
              style={styles.camera}
            />
          ) : null}
        </FlowPanel>
      ) : null}

      <FlowPanel>
        <FlowSectionLabel>SAVED CODE PREVIEW</FlowSectionLabel>
        {expectedQrPayload ? (
          <View style={[styles.codePreview, { backgroundColor: colors.elevated, borderColor: colors.line }]}>
            <View style={styles.codePreviewHeader}>
              <Text style={[styles.savedBadge, { backgroundColor: colors.successSurface, color: colors.success }]}>
                {proofCodeVerifiedAt ? 'Tested' : selectedSavedCodePreset ? 'Saved code' : 'Saved'}
              </Text>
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
                  name={linkMode === 'scanBarcode' ? 'barcode-outline' : 'qr-code-outline'}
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
                : getLinkModeLabel(linkMode)}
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
          <View style={[styles.emptyCodePreview, { borderColor: colors.line }]}>
            <FlowIconBadge icon="qr-code-outline" tone="muted" />
            <Text style={[TextPresets.label, { color: colors.text }]}>No code linked yet</Text>
            <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
              Scan a code, choose a saved one, or make your own to print.
            </Text>
            {error ? <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text> : null}
          </View>
        )}
        {!expectedQrPayload ? (
          <>
            <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
              No code nearby? Any barcode works, like the one on your toothpaste. You can also make a code to print,
              or use Confirm now and add one later.
            </Text>
            <AppButton
              icon="checkmark-done-outline"
              label="Use Confirm for now"
              onPress={onUseConfirmInstead}
              size="compact"
              variant="secondary"
            />
          </>
        ) : null}
      </FlowPanel>

      {expectedQrPayload.trim() ? (
        <View style={styles.testScanGroup}>
          <FlowSectionLabel>OPTIONAL TEST SCAN</FlowSectionLabel>
          <Pressable
            accessibilityLabel={`Test Scan. Optionally verify this code matches. ${proofCodeVerifiedAt ? 'Matched' : 'Optional'}.`}
            accessibilityRole="button"
            onPress={onOpenTestScanner}
            style={({ pressed }) => [styles.testScanRow, pressed && styles.pressed]}>
            <Ionicons color={colors.primary} name="scan-outline" size={19} />
            <View style={styles.testScanCopy}>
              <Text style={[styles.testScanTitle, { color: colors.text }]}>Test Scan</Text>
              <Text style={[styles.testScanDescription, { color: colors.textSoft }]}>
                {proofCodeVerifiedAt ? 'Verified. This code matches.' : 'Optional — confirm the linked code still matches'}
              </Text>
            </View>
            <StatusPill label={proofCodeVerifiedAt ? 'Matched' : 'Optional'} tone={proofCodeVerifiedAt ? 'success' : 'default'} />
            <Ionicons color={colors.muted} name="chevron-forward" size={17} />
          </Pressable>
          {error ? <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text> : null}
        </View>
      ) : null}

      <FlowPanel style={styles.strictInfo} tone="muted">
        <View style={styles.strictInfoIcon}>
          <Ionicons color={colors.primary} name="shield-checkmark-outline" size={22} />
        </View>
        <View style={styles.strictInfoCopy}>
          <Text style={[TextPresets.label, { color: colors.text }]}>Exact matching is required.</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            The scanned code must match this code exactly to check in.
          </Text>
        </View>
      </FlowPanel>

      {scannerMessage ? (
        <Text style={[TextPresets.body, styles.scannerMessage, { color: permissionGranted ? colors.textSoft : colors.danger }]}>
          {scannerMessage}
        </Text>
      ) : null}

      {shouldShowCameraFallback ? (
        <FlowPanel tone="warning">
          <Text style={[TextPresets.label, { color: colors.text }]}>{cameraFallbackTitle}</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Camera access is required to scan a QR code or barcode for this checkpoint.
          </Text>
          <AppButton label={cameraFallbackActionLabel} onPress={onCameraFallbackAction} size="compact" variant="secondary" />
        </FlowPanel>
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
          <Text style={[TextPresets.label, { color: colors.text }]}>Can&apos;t reach your circles</Text>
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

          <FlowSectionLabel>SHARE WITH CIRCLE</FlowSectionLabel>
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

  const submitDraft = () => {
    if (onAdd(draft)) {
      setDraft('');
    }
  };

  return (
    <View style={styles.checklistEditor}>
      <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
        When the reminder goes off, you tick each item separately before you can finish.
      </Text>

      {items.length > 0 ? (
        <View style={styles.checklistEditorList}>
          {items.map((item, index) => (
            <View
              key={item.id}
              style={[styles.checklistEditorRow, { backgroundColor: colors.elevated, borderColor: colors.line }]}>
              <Ionicons color={colors.muted} name="ellipse-outline" size={18} />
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
          <Text style={[styles.editorLabel, { color: colors.textSoft }]}>SUGGESTIONS</Text>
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
                  { backgroundColor: colors.elevated, borderColor: colors.line },
                  pressed && styles.pressed,
                ]}>
                <Ionicons color={colors.primary} name="add" size={15} />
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
            onSubmitEditing={submitDraft}
            placeholder="Keys in pocket"
            returnKeyType="done"
            value={draft}
          />
          <AppButton
            disabled={!draft.trim()}
            label="Add"
            onPress={submitDraft}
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
  icon,
  onPress,
  title,
  value,
}: {
  children?: React.ReactNode;
  description: string;
  expanded: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  title: string;
  value: string;
}) {
  const colors = getAppColors(useColorScheme());
  const hasEditor = Boolean(children);

  return (
    <View
      style={[
        styles.fieldCard,
        {
          borderBottomColor: expanded && hasEditor ? colors.primary : colors.line,
        },
      ]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: hasEditor ? expanded : undefined }}
        onPress={() => {
          Keyboard.dismiss();
          haptics.selection();
          onPress();
        }}
        style={({ pressed }) => [styles.fieldHeader, pressed && styles.disclosurePressed]}>
        <View
          style={[
            styles.fieldIconBadge,
            { backgroundColor: expanded && hasEditor ? colors.primarySurface : colors.panelMuted },
          ]}>
          <Ionicons color={colors.primary} name={icon} size={22} />
        </View>
        <View style={styles.fieldCopy}>
          <Text style={[styles.fieldTitle, { color: colors.text }]}>{title}</Text>
          <Text style={[styles.fieldDescription, { color: colors.textSoft }]}>{description}</Text>
        </View>
        <View style={[styles.fieldValuePill, { backgroundColor: colors.panelMuted }]}>
          <Text numberOfLines={1} style={[styles.fieldValue, { color: colors.text }]}>
            {value}
          </Text>
        </View>
        {hasEditor ? (
          <DisclosureChevron color={colors.muted} expanded={expanded} pointsForwardWhenClosed size={18} />
        ) : (
          <Ionicons color={colors.muted} name="chevron-forward" size={18} />
        )}
      </Pressable>
      {hasEditor ? (
        <DisclosureContent expanded={expanded}>
          <View style={[styles.fieldDivider, { backgroundColor: colors.line }]} />
          <View style={styles.fieldEditor}>
            <Text style={[styles.fieldEditorEyebrow, { color: colors.primary }]}>{title}</Text>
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
        accessibilityState={{ expanded }}
        onPress={() => {
          haptics.selection();
          onToggle();
        }}
        style={({ pressed }) => [
          styles.moreOptionsButton,
          {
            backgroundColor: expanded ? colors.panel : colors.panelMuted,
            borderColor: expanded ? colors.primary : colors.line,
          },
          pressed && styles.disclosurePressed,
        ]}>
        <View style={[styles.fieldIconBadge, { backgroundColor: expanded ? colors.primarySurface : colors.elevated }]}>
          <Ionicons color={expanded ? colors.primary : colors.textSoft} name="options-outline" size={20} />
        </View>
        <View style={styles.moreOptionsCopy}>
          <Text style={[styles.moreOptionsTitle, { color: colors.text }]}>More options</Text>
          <Text style={[styles.moreOptionsDescription, { color: colors.textSoft }]}>{subtitle}</Text>
        </View>
        <DisclosureChevron color={colors.muted} expanded={expanded} size={20} />
      </Pressable>
      <DisclosureContent expanded={expanded}>{children}</DisclosureContent>
    </View>
  );
}

function DisclosureContent({ children, expanded }: { children: ReactNode; expanded: boolean }) {
  const { reduceMotion } = useMaterialPreferences();
  const [keepMounted, setKeepMounted] = useState(expanded);
  const expandedRef = useRef(expanded);
  const hasMeasured = useRef(false);
  const progress = useSharedValue(expanded ? 1 : 0);
  const contentHeight = useSharedValue(0);
  const unmountIfClosed = useCallback(() => {
    if (!expandedRef.current) setKeepMounted(false);
  }, []);

  useLayoutEffect(() => {
    expandedRef.current = expanded;
    if (expanded) setKeepMounted(true);
    if (reduceMotion) {
      progress.set(expanded ? 1 : 0);
      if (!expanded) unmountIfClosed();
      return;
    }
    if (expanded) {
      if (hasMeasured.current) progress.set(withTiming(1, disclosureOpenTiming));
      return;
    }

    progress.set(withTiming(0, disclosureCloseTiming, (finished) => {
      if (finished) scheduleOnRN(unmountIfClosed);
    }));
  }, [expanded, progress, reduceMotion, unmountIfClosed]);

  const revealStyle = useAnimatedStyle(() => {
    const fraction = progress.get();
    return {
      // Once open, let the content reflow naturally, including nested disclosures.
      height: reduceMotion || fraction === 1 ? 'auto' : contentHeight.get() * fraction,
    };
  });
  const bodyStyle = useAnimatedStyle(() => {
    const fraction = reduceMotion ? 1 : progress.get();
    const fade = Math.min(1, fraction * 1.6);
    return {
      // Measure the full editor independently of the visible height during the transition.
      position: fraction === 1 ? 'relative' : 'absolute',
      opacity: fade * fade * (3 - 2 * fade),
    };
  });

  if (!expanded && (reduceMotion || !keepMounted)) return null;

  return (
    <Animated.View
      accessibilityElementsHidden={!expanded}
      importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
      pointerEvents={expanded ? 'auto' : 'none'}
      style={[styles.disclosureClip, revealStyle]}>
      <Animated.View
        onLayout={({ nativeEvent: { layout: { height } } }) => {
          contentHeight.set(height);
          if (!hasMeasured.current && height > 0) {
            // The first reveal starts after the editor has a height to animate.
            hasMeasured.current = true;
            if (expandedRef.current && !reduceMotion) progress.set(withTiming(1, disclosureOpenTiming));
          }
        }}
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
    const timing = expanded ? disclosureOpenTiming : disclosureCloseTiming;
    rotation.set(reduceMotion ? targetRotation : withTiming(targetRotation, timing));
  }, [expanded, reduceMotion, rotation, targetRotation]);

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
          backgroundColor: selected ? colors.primarySurface : colors.elevated,
          borderColor: selected ? colors.primary : colors.line,
        },
        style,
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.optionChipTitle, { color: selected ? colors.primary : colors.text }]}>{title}</Text>
      {description ? <Text style={[styles.optionChipDescription, { color: colors.textSoft }]}>{description}</Text> : null}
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
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.linkModeTile,
        {
          backgroundColor: selected ? colors.primarySurface : colors.elevated,
          borderColor: selected ? colors.primary : colors.line,
        },
        pressed && styles.pressed,
      ]}>
      <Ionicons color={selected ? colors.primary : colors.text} name={glyph} size={27} />
      <Text style={[styles.linkModeLabel, { color: selected ? colors.primary : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

function CreateStepProgressBar({
  label,
  progress,
  reduceMotion,
  stageName,
}: {
  label: string;
  progress: number;
  reduceMotion: boolean;
  stageName: string;
}) {
  const colors = getAppColors(useColorScheme());
  const clampedTarget = Math.max(0.05, Math.min(1, progress));
  const fillProgress = useSharedValue(clampedTarget);
  const trackWidth = useSharedValue(0);

  useEffect(() => {
    fillProgress.set(reduceMotion ? clampedTarget : withSpring(clampedTarget, swipeSpring));
  }, [clampedTarget, fillProgress, reduceMotion]);

  const handleTrackLayout = useCallback(
    (event: LayoutChangeEvent) => {
      trackWidth.set(event.nativeEvent.layout.width);
    },
    [trackWidth]
  );

  const fillStyle = useAnimatedStyle(() => {
    const fraction = Math.max(0.02, Math.min(1, fillProgress.get()));
    const width = trackWidth.get();
    const direction = I18nManager.isRTL ? 1 : -1;
    return {
      opacity: width > 0 ? 1 : 0,
      transform: [
        { translateX: (direction * (1 - fraction) * width) / 2 },
        { scaleX: fraction },
      ],
    };
  });

  return (
    <View
      accessibilityLabel={`${label}. ${stageName}`}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clampedTarget * 100) }}
      style={styles.stepProgressContainer}>
      <View style={styles.stepProgressHeader}>
        <Text style={[styles.stepProgressLabel, { color: colors.primary }]}>{label}</Text>
        <Text numberOfLines={1} style={[styles.stepProgressStage, { color: colors.textSoft }]}>
          {stageName}
        </Text>
      </View>
      <View
        onLayout={handleTrackLayout}
        style={[
          styles.stepProgressTrack,
          { backgroundColor: colors.panelMuted, borderColor: colors.line },
        ]}>
        <Animated.View style={[styles.stepProgressFill, fillStyle]}>
          <LinearGradient
            colors={[colors.primaryStrong, colors.primary]}
            end={{ x: 1, y: 0.5 }}
            start={{ x: 0, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </View>
    </View>
  );
}

function CheckpointPreviewPill({
  icon,
  ready,
  reduceMotion,
  summary,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  ready: boolean;
  reduceMotion: boolean;
  summary: string;
}) {
  const colors = getAppColors(useColorScheme());
  const pulse = useSharedValue(1);
  const previousSummaryRef = useRef(summary);

  useEffect(() => {
    if (previousSummaryRef.current === summary) {
      return;
    }

    previousSummaryRef.current = summary;

    if (reduceMotion) {
      pulse.set(1);
      return;
    }

    pulse.set(
      withSequence(
        withTiming(1.016, { duration: 90 }),
        withTiming(1, settleTiming)
      )
    );
  }, [pulse, reduceMotion, summary]);

  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.get() }],
  }));

  return (
    <Animated.View
      accessibilityLabel={`Checkpoint preview: ${summary}`}
      accessibilityLiveRegion="polite"
      style={[styles.previewPill, pulseStyle]}>
      <GlassMaterial material="control" radius={Radius.pill} tone={ready ? 'default' : 'muted'} />
      <View
        style={[
          styles.previewDot,
          {
            backgroundColor: ready ? colors.success : colors.primary,
            borderColor: withAlpha(ready ? colors.success : colors.primary, '38'),
          },
        ]}
      />
      <Text numberOfLines={1} style={[styles.previewSummaryText, { color: colors.text }]}>
        {summary}
      </Text>
      <Ionicons color={colors.textSoft} name={icon} size={15} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  createRoot: {
    flex: 1,
  },
  screenContent: {
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xs,
  },
  modeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  formPanel: {
    backgroundColor: 'transparent',
    borderColor: 'transparent',
    gap: 7,
    padding: 0,
  },
  detailsLayout: {
    gap: Spacing.md,
  },
  disclosureClip: {
    overflow: 'hidden',
  },
  disclosurePressed: {
    opacity: 0.92,
  },
  disclosureBody: {
    left: 0,
    right: 0,
    top: 0,
  },
  nameSection: {
    gap: Spacing.sm,
    paddingHorizontal: Spacing.xs,
    paddingTop: Spacing.sm,
  },
  nameInput: {
    fontSize: 18,
    lineHeight: 24,
    minHeight: 58,
  },
  corePanel: {
    borderRadius: Radius.lg,
    overflow: 'hidden',
    paddingHorizontal: Spacing.sm,
  },
  optionalPanel: {
    borderRadius: Radius.lg,
    overflow: 'hidden',
    paddingHorizontal: Spacing.sm,
  },
  editorLabel: {
    ...TextPresets.eyebrow,
    fontSize: 12,
    letterSpacing: 0.6,
    lineHeight: 16,
  },
  moreOptionsBlock: {
    gap: 0,
  },
  moreOptionsButton: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 76,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  moreOptionsCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  moreOptionsTitle: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
  },
  moreOptionsDescription: {
    ...TextPresets.body,
    fontSize: 13,
    lineHeight: 18,
  },
  firstUseCaseLayout: {
    gap: Spacing.lg,
    paddingBottom: Spacing.xl,
  },
  firstUseCaseIntro: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 21,
    paddingHorizontal: Spacing.xs,
  },
  firstUseCaseList: {
    paddingHorizontal: Spacing.md,
  },
  firstUseCaseCard: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.md,
    minHeight: 88,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
  },
  firstUseCaseIcon: {
    alignItems: 'center',
    borderRadius: Radius.sm,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  firstUseCaseCopy: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  firstUseCaseTitle: {
    ...TextPresets.label,
    fontSize: 16,
    lineHeight: 21,
  },
  firstUseCaseDescription: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 17,
  },
  firstUseCaseNote: {
    alignItems: 'flex-start',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
  },
  firstUseCaseNoteText: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  guidedBanner: {
    alignItems: 'flex-start',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
  },
  guidedBannerText: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  fieldCard: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  fieldHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    minHeight: 76,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  fieldIconBadge: {
    alignItems: 'center',
    borderRadius: 12,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  fieldCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  fieldTitle: {
    ...TextPresets.label,
    flexShrink: 1,
    fontSize: 16,
    lineHeight: 21,
  },
  fieldDescription: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  fieldValuePill: {
    borderRadius: Radius.pill,
    maxWidth: 132,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  fieldValue: {
    ...TextPresets.label,
    ...ClockType,
    fontSize: 13,
    lineHeight: 17,
  },
  fieldDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 66,
  },
  fieldEditor: {
    gap: Spacing.md,
    paddingBottom: 16,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  fieldEditorEyebrow: {
    ...TextPresets.eyebrow,
    fontSize: 12,
    letterSpacing: 0.7,
    lineHeight: 16,
  },
  optionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  completionCaution: {
    alignItems: 'flex-start',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.sm,
    padding: Spacing.sm,
  },
  completionCautionText: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  checklistEditor: {
    gap: Spacing.sm,
  },
  checklistEditorList: {
    gap: Spacing.xs,
  },
  checklistEditorRow: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    minHeight: 48,
    paddingLeft: Spacing.sm,
    paddingRight: Spacing.xs,
  },
  checklistEditorLabel: {
    ...TextPresets.body,
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
  },
  checklistSuggestionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
  },
  checklistSuggestion: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 12,
  },
  checklistSuggestionText: {
    fontFamily: Fonts.rounded,
    fontSize: 13,
    fontWeight: '700',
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
    borderRadius: 12,
    borderWidth: 1,
    flexBasis: 108,
    flexGrow: 1,
    gap: 2,
    minHeight: 54,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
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
    borderRadius: 999,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    maxWidth: 46,
  },
  weekdayToggleText: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
  },
  optionChipTitle: {
    ...TextPresets.label,
    fontSize: 15,
    lineHeight: 20,
  },
  optionChipDescription: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
  },
  pickerPanel: {
    borderRadius: 10,
    gap: Spacing.sm,
    overflow: 'hidden',
    padding: Spacing.md,
  },
  timeButton: {
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
    minHeight: 60,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
  },
  timeButtonValue: {
    ...ClockType,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.6,
    lineHeight: 38,
  },
  timeButtonAction: {
    ...TextPresets.label,
    fontSize: 14,
    lineHeight: 18,
  },
  accountabilityEditor: {
    gap: Spacing.md,
  },
  circlePickerList: {
    gap: Spacing.sm,
  },
  scanModeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  linkModeTile: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    flexBasis: '47%',
    flexGrow: 1,
    gap: 7,
    justifyContent: 'center',
    minHeight: 84,
    padding: 8,
  },
  linkModeLabel: {
    ...TextPresets.label,
    fontSize: 12,
    lineHeight: 15,
    textAlign: 'center',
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
    borderRadius: 10,
    borderWidth: 1,
    gap: 7,
    padding: 10,
  },
  codePreviewHeader: {
    alignItems: 'center',
    alignSelf: 'stretch',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  savedBadge: {
    ...TextPresets.eyebrow,
    borderRadius: Radius.pill,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  emptyCodePreview: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    gap: Spacing.sm,
    padding: Spacing.lg,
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
    fontFamily: Fonts.rounded,
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 18,
  },
  codeTimestamp: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
  },
  testScanGroup: {
    gap: 7,
  },
  testScanRow: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 2,
    paddingVertical: 8,
  },
  testScanCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  testScanTitle: {
    ...TextPresets.label,
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 17,
  },
  testScanDescription: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 10,
    lineHeight: 14,
  },
  strictInfo: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 10,
  },
  strictInfoIcon: {
    paddingTop: 2,
  },
  strictInfoCopy: {
    flex: 1,
    gap: 2,
  },
  smallBody: {
    fontSize: 12,
    lineHeight: 17,
  },
  scannerMessage: {
    fontSize: 13,
    lineHeight: 19,
  },
  errorText: {
    ...TextPresets.body,
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
  },
  scheduleErrorBanner: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  scheduleErrorText: {
    flex: 1,
    textAlign: 'left',
  },
  pressed: {
    opacity: 0.86,
    transform: [{ scale: 0.99 }],
  },
  bottomFooter: {
    gap: 8,
  },
  stepProgressContainer: {
    gap: 6,
    paddingHorizontal: Spacing.xs,
  },
  stepProgressHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.sm,
    justifyContent: 'space-between',
  },
  stepProgressLabel: {
    ...TextPresets.eyebrow,
    ...ClockType,
    fontSize: 11,
    letterSpacing: 0.6,
    lineHeight: 14,
  },
  stepProgressStage: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 12,
    lineHeight: 16,
  },
  stepProgressTrack: {
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    height: 5,
    overflow: 'hidden',
    width: '100%',
  },
  stepProgressFill: {
    borderRadius: Radius.pill,
    height: '100%',
    overflow: 'hidden',
    width: '100%',
  },
  quickTimeScroll: {
    marginHorizontal: -Spacing.xs,
  },
  quickTimeRow: {
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.xs,
    paddingVertical: 2,
  },
  quickTimeChip: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  quickTimeChipLabel: {
    ...ClockType,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 16,
  },
  previewPill: {
    alignItems: 'center',
    borderRadius: Radius.pill,
    flexDirection: 'row',
    gap: Spacing.sm,
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  previewDot: {
    borderRadius: Radius.pill,
    borderWidth: 2,
    height: 9,
    width: 9,
  },
  previewSummaryText: {
    ...TextPresets.label,
    ...ClockType,
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
    minWidth: 0,
  },
  footerHelper: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
  },
  footerHelperText: {
    ...TextPresets.body,
    fontSize: 11,
    lineHeight: 15,
    textAlign: 'center',
  },
});
