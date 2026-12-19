import { Platform, TextStyle } from 'react-native';

export function withAlpha(hex: string, alpha: string) {
  return `${hex}${alpha}`;
}

/*
 * Checkpoint is drawn like a one-hand watch, and each theme is a different dial.
 *
 * Light is a silvered dial: umber ink on cool silver, with one heat-blued steel hand.
 * Dark is a "tropical" dial, black lacquer that has aged to brown, with lume on the hand and indices.
 *
 * Ink does the everyday work: text, buttons, selection. `accent` belongs to the hand, so it only marks
 * time passing and things you can follow. `lume` fills an index once a checkpoint is cleared, and lights
 * the check-in button when it is time. Nothing else glows.
 */
const umber = '#241914';

export const Colors = {
  light: {
    text: umber,
    textSoft: '#5C5049',
    background: '#E8E8E4',
    canvas: '#E8E8E4',
    card: '#F4F4F1',
    elevated: '#FBFBF9',
    cardMuted: '#DEDDD8',
    muted: '#675B54',
    border: '#D0CDC6',
    borderStrong: '#8F847C',
    tint: umber,
    /** Everyday buttons and selection. */
    primary: '#2B1E18',
    primaryStrong: '#170F0B',
    primaryText: '#F6F5F1',
    /** The hand: time passing, focus and links. */
    accent: '#2A3F9D',
    /** The fill of a cleared index. Always sits against `lumeEdge` or `lumeText`. */
    lume: '#D9E3A0',
    lumeEdge: umber,
    lumeText: umber,
    /** The outline of an index that is still ahead. */
    indexEdge: umber,
    /** The one lit button, shown only while a check-in is open. */
    signal: '#2B1E18',
    signalText: '#E6EFB5',
    success: '#4D5F17',
    successText: '#FFFFFF',
    warning: '#845207',
    warningText: '#FFFFFF',
    danger: '#A03527',
    dangerText: '#FFFFFF',
    icon: '#5C5049',
    tabIconDefault: '#675B54',
    tabIconSelected: umber,
    overlay: withAlpha('#1A110D', '73'),
    ring: withAlpha(umber, '1F'),
    successSurface: '#E1E7C3',
    dangerSurface: '#F0DDD7',
    warningSurface: '#EFE3C8',
    primarySurface: '#DCDAD4',
    panel: '#F4F4F1',
    panelMuted: '#DEDDD8',
    line: withAlpha(umber, '1C'),
    /** Printed minute track: quarter hours, then hours. */
    track: '#B9B3AB',
    trackStrong: '#7D7168',
    /** An iOS or Android switch that is on. Its thumb is always white. */
    switchOn: '#2B1E18',
  },
  dark: {
    text: '#F0E7DA',
    textSoft: '#BFAE9F',
    background: '#1D130E',
    canvas: '#1D130E',
    card: '#291C15',
    elevated: '#35261D',
    cardMuted: '#231710',
    muted: '#A39181',
    border: '#403026',
    borderStrong: '#80695B',
    tint: '#F0E7DA',
    // A step below the text colour. The same value over a whole button is far brighter than it is in a word.
    primary: '#DDD0BF',
    primaryStrong: '#EBE0D1',
    primaryText: '#22160F',
    accent: '#D6DF98',
    lume: '#D6DF98',
    lumeEdge: '#D6DF98',
    lumeText: '#22160F',
    // Lume is only on what is cleared, so an index still ahead stays unlit.
    indexEdge: '#B3A08F',
    signal: '#D6DF98',
    signalText: '#22160F',
    success: '#CBD68C',
    successText: '#22160F',
    warning: '#EBB868',
    warningText: '#2A1A08',
    danger: '#F0947E',
    dangerText: '#33100A',
    icon: '#BFAE9F',
    tabIconDefault: '#A39181',
    tabIconSelected: '#F0E7DA',
    overlay: withAlpha('#080403', 'A6'),
    ring: withAlpha('#F0E7DA', '24'),
    successSurface: '#2D2D17',
    dangerSurface: '#3F1E16',
    warningSurface: '#3A2912',
    primarySurface: '#3B2A20',
    panel: '#291C15',
    panelMuted: '#231710',
    line: withAlpha('#F0E7DA', '1C'),
    track: '#54423A',
    trackStrong: '#93806F',
    switchOn: '#7F8A41',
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
