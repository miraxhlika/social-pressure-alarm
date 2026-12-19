import { Platform, TextStyle } from 'react-native';

export function withAlpha(hex: string, alpha: string) {
  return `${hex}${alpha}`;
}

/*
 * Checkpoint is drawn like a one-hand watch, and each theme is a different dial.
 *
 * Light is a white dial: graphite ink with one blue hand.
 * Dark is a graphite dial: white ink, the same blue hand, and green lume on cleared indices.
 *
 * Ink does the everyday work: text, buttons, selection. `accent` belongs to the hand, so it only marks
 * time passing and things you can follow. `lume` fills an index once a checkpoint is cleared, and lights
 * the check-in button when it is time. Nothing else glows.
 */
export const Colors = {
  light: {
    text: '#15171A',
    textSoft: '#4C5057',
    background: '#F2F3F5',
    canvas: '#F2F3F5',
    card: '#FBFBFC',
    elevated: '#FFFFFF',
    cardMuted: '#E8EAED',
    muted: '#5C6168',
    border: '#D5D8DD',
    borderStrong: '#7E838B',
    tint: '#15171A',
    /** Everyday buttons and selection. */
    primary: '#1A1C20',
    primaryStrong: '#0B0C0E',
    primaryText: '#F7F8FA',
    /** The hand: time passing, focus and links. */
    accent: '#0A5BC4',
    /** The fill of a cleared index. Always sits against `lumeEdge` or `lumeText`. */
    lume: '#8BE3B6',
    lumeEdge: '#0B5A39',
    lumeText: '#072A1B',
    /** The outline of an index that is still ahead. */
    indexEdge: '#15171A',
    /** The one lit button, shown only while a check-in is open. */
    signal: '#0A7045',
    signalText: '#FFFFFF',
    success: '#0A6B42',
    successText: '#FFFFFF',
    warning: '#7F6201',
    warningText: '#FFFFFF',
    danger: '#BE1830',
    dangerText: '#FFFFFF',
    icon: '#4C5057',
    tabIconDefault: '#5C6168',
    tabIconSelected: '#15171A',
    overlay: withAlpha('#0B0C0E', '73'),
    ring: withAlpha('#15171A', '1F'),
    successSurface: '#DCF2E6',
    dangerSurface: '#FAE3E6',
    warningSurface: '#F8EFD0',
    primarySurface: '#E2E4E8',
    panel: '#FBFBFC',
    panelMuted: '#E8EAED',
    line: withAlpha('#15171A', '1C'),
    /** Printed minute track: quarter hours, then hours. */
    track: '#B7BBC2',
    trackStrong: '#737880',
    /** An iOS or Android switch that is on. Its thumb is always white. */
    switchOn: '#0A5BC4',
  },
  dark: {
    text: '#F2F3F5',
    textSoft: '#B0B4BB',
    background: '#0F1012',
    canvas: '#0F1012',
    card: '#18191C',
    elevated: '#222427',
    cardMuted: '#141517',
    muted: '#9297A0',
    border: '#303338',
    borderStrong: '#737880',
    tint: '#F2F3F5',
    // A step below the text colour. The same value over a whole button is far brighter than it is in a word.
    primary: '#E3E5E9',
    primaryStrong: '#F2F3F5',
    primaryText: '#101114',
    accent: '#5AA8FF',
    lume: '#52DDA0',
    lumeEdge: '#52DDA0',
    lumeText: '#062A1B',
    // Lume is only on what is cleared, so an index still ahead stays unlit.
    indexEdge: '#9A9FA8',
    signal: '#52DDA0',
    signalText: '#062A1B',
    success: '#52DDA0',
    successText: '#062A1B',
    warning: '#F0CA4B',
    warningText: '#2A2000',
    danger: '#FF6B73',
    dangerText: '#2E0409',
    icon: '#B0B4BB',
    tabIconDefault: '#9297A0',
    tabIconSelected: '#F2F3F5',
    overlay: withAlpha('#050607', 'A6'),
    ring: withAlpha('#F2F3F5', '24'),
    successSurface: '#10291E',
    dangerSurface: '#341519',
    warningSurface: '#2B240D',
    primarySurface: '#2A2C30',
    panel: '#18191C',
    panelMuted: '#141517',
    line: withAlpha('#F2F3F5', '1C'),
    track: '#43474D',
    trackStrong: '#868B94',
    switchOn: '#2A78DC',
  },
};

export type AppColors = (typeof Colors)['light'];

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'sans-serif',
    mono: 'monospace',
  },
  web: {
    sans: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    mono: "SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  },
});

/**
 * Checkpoint Numerals, drawn for this app by `scripts/generate-numerals.js`. Every figure shares one
 * width. It holds figures, A, P, M and a little punctuation, so use it for readings, never for words.
 */
export const Numerals = {
  light: 'CheckpointNumerals-Light',
  medium: 'CheckpointNumerals-Medium',
} as const;

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

/** The margin every screen shares, so titles and rows hold their place as you move between them. */
export const Gutter = 20;

export const Radius = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 22,
  pill: 999,
} as const;

export const Type = {
  eyebrow: 13,
  label: 14,
  body: 16,
  bodyLg: 18,
  title: 26,
  titleLg: 32,
  hero: 42,
} as const;

/** A reading: a time, a count or a rate. The weight comes from the font file, never from `fontWeight`. */
export const ClockType: TextStyle = {
  fontFamily: Numerals.medium,
  fontWeight: 'normal',
};

/** The large reading on a dial. */
export const ClockDisplay: TextStyle = {
  fontFamily: Numerals.light,
  fontWeight: 'normal',
};

/** Words with figures in them, such as "Finish by 07:10". */
export const TabularType: TextStyle = {
  fontFamily: Fonts.sans,
  fontVariant: ['tabular-nums'],
};

export const Dock = {
  height: 64,
  bottom: (safeBottom: number) => Math.max(Spacing.sm, safeBottom),
};

export const TextPresets: Record<
  'eyebrow' | 'label' | 'body' | 'bodyLg' | 'title' | 'titleLg' | 'hero',
  TextStyle
> = {
  eyebrow: {
    fontFamily: Fonts.sans,
    fontSize: Type.eyebrow,
    fontWeight: '500',
    lineHeight: 16,
  },
  label: {
    fontFamily: Fonts.sans,
    fontSize: Type.label,
    fontWeight: '600',
    lineHeight: 20,
  },
  body: {
    fontFamily: Fonts.sans,
    fontSize: Type.body,
    fontWeight: '400',
    lineHeight: 24,
  },
  bodyLg: {
    fontFamily: Fonts.sans,
    fontSize: Type.bodyLg,
    fontWeight: '400',
    lineHeight: 26,
  },
  title: {
    fontFamily: Fonts.sans,
    fontSize: Type.title,
    fontWeight: '600',
    letterSpacing: -0.5,
    lineHeight: 32,
  },
  titleLg: {
    fontFamily: Fonts.sans,
    fontSize: Type.titleLg,
    fontWeight: '600',
    letterSpacing: -0.8,
    lineHeight: 38,
  },
  hero: {
    fontFamily: Fonts.sans,
    fontSize: Type.hero,
    fontWeight: '600',
    letterSpacing: -1.2,
    lineHeight: 48,
  },
};

export function getAppColors(colorScheme: 'light' | 'dark' | null | undefined) {
  return Colors[colorScheme ?? 'light'];
}

export type SurfaceTone = 'default' | 'muted' | 'primary' | 'success' | 'danger' | 'warning' | 'canvas' | 'transparent';

export function getTonePalette(tone: SurfaceTone, colors: AppColors) {
  switch (tone) {
    case 'primary':
      return {
        backgroundColor: colors.primarySurface,
        borderColor: colors.ring,
        foregroundColor: colors.primary,
      };
    case 'success':
      return {
        backgroundColor: colors.successSurface,
        borderColor: withAlpha(colors.success, '2E'),
        foregroundColor: colors.success,
      };
    case 'danger':
      return {
        backgroundColor: colors.dangerSurface,
        borderColor: withAlpha(colors.danger, '2A'),
        foregroundColor: colors.danger,
      };
    case 'warning':
      return {
        backgroundColor: colors.warningSurface,
        borderColor: withAlpha(colors.warning, '2A'),
        foregroundColor: colors.warning,
      };
    case 'muted':
      return {
        backgroundColor: colors.panelMuted,
        borderColor: colors.line,
        foregroundColor: colors.textSoft,
      };
    case 'canvas':
      return {
        backgroundColor: colors.panel,
        borderColor: colors.line,
        foregroundColor: colors.text,
      };
    case 'transparent':
      return {
        backgroundColor: 'transparent',
        borderColor: 'transparent',
        foregroundColor: colors.text,
      };
    default:
      return {
        backgroundColor: colors.card,
        borderColor: colors.line,
        foregroundColor: colors.text,
      };
  }
}
