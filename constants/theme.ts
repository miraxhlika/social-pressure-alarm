import { Platform, TextStyle, ViewStyle } from 'react-native';

export function withAlpha(hex: string, alpha: string) {
  return `${hex}${alpha}`;
}

const lightPrimary = '#974622';
const darkPrimary = '#EDAB82';
const lightSuccess = '#296C4B';
const darkSuccess = '#42C88A';
const lightDanger = '#A33F39';
const darkDanger = '#FF8C8C';
const lightWarning = '#845821';
const darkWarning = '#F3B75A';

export const Colors = {
  light: {
    text: '#30261F',
    textSoft: '#67584C',
    background: '#F7EFE4',
    canvas: '#F2E8D9',
    card: '#FCF7EF',
    elevated: '#FFFBF4',
    cardMuted: '#EFE4D6',
    muted: '#756658',
    border: '#D9C8B4',
    borderStrong: '#B29B85',
    tint: lightPrimary,
    primary: lightPrimary,
    primaryStrong: '#76391F',
    primaryText: '#FFF8F3',
    accent: '#836448',
    success: lightSuccess,
    successText: '#F7FFF9',
    warning: lightWarning,
    warningText: '#FFF8EA',
    danger: lightDanger,
    dangerText: '#FFF6F5',
    icon: '#7C6857',
    tabIconDefault: '#756354',
    tabIconSelected: lightPrimary,
    overlay: withAlpha('#30261F', '66'),
    ring: withAlpha(lightPrimary, '26'),
    successSurface: '#EAF7F0',
    dangerSurface: '#FAECEC',
    warningSurface: '#F7F1E4',
    primarySurface: '#F5E3D2',
    panel: '#FFFAF1',
    panelMuted: '#F2E9DE',
    line: withAlpha('#30261F', '22'),
    glow: '#D9A67E',
    horizon: '#E5D5BF',
    glassEdge: '#FFFDF9',
  },
  dark: {
    text: '#FAF2E6',
    textSoft: '#CCBEB1',
    background: '#181513',
    canvas: '#1C1816',
    card: '#292420',
    elevated: '#322B26',
    cardMuted: '#27211E',
    muted: '#B6A597',
    border: '#4E433B',
    borderStrong: '#706054',
    tint: darkPrimary,
    primary: darkPrimary,
    primaryStrong: '#F0A271',
    primaryText: '#23150F',
    accent: '#CEAB89',
    success: darkSuccess,
    successText: '#071811',
    warning: darkWarning,
    warningText: '#2C1F0C',
    danger: darkDanger,
    dangerText: '#2C1010',
    icon: '#C4B3A6',
    tabIconDefault: '#B4A191',
    tabIconSelected: darkPrimary,
    overlay: withAlpha('#050608', '8C'),
    ring: withAlpha(darkPrimary, '2E'),
    successSurface: '#11221A',
    dangerSurface: '#291718',
    warningSurface: '#241C11',
    primarySurface: '#423026',
    panel: '#302923',
    panelMuted: '#27211E',
    line: withAlpha('#FAF2E6', '22'),
    glow: '#523629',
    horizon: '#292622',
    glassEdge: '#746152',
  },
};

export type AppColors = (typeof Colors)['light'];

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    serif: 'ui-serif',
    rounded: 'ui-rounded',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'sans-serif',
    serif: 'serif',
    rounded: 'sans-serif-medium',
    mono: 'monospace',
  },
  web: {
    sans: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    serif: "Iowan Old Style, Georgia, 'Times New Roman', serif",
    rounded: "'SF Pro Rounded', 'Segoe UI', sans-serif",
    mono: "SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  },
});

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const Radius = {
  sm: 12,
  md: 18,
  lg: 24,
  xl: 32,
  pill: 999,
} as const;

export const Type = {
  eyebrow: 11,
  label: 14,
  body: 16,
  bodyLg: 18,
  title: 28,
  titleLg: 36,
  hero: 52,
} as const;

export const Shadows: Record<'card' | 'hero', ViewStyle> = Platform.select({
  ios: {
    card: {
      shadowColor: '#000000',
      shadowOpacity: 0.06,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 10 },
    },
    hero: {
      shadowColor: '#000000',
      shadowOpacity: 0.1,
      shadowRadius: 28,
      shadowOffset: { width: 0, height: 16 },
    },
  },
  android: {
    card: {
      elevation: 2,
    },
    hero: {
      elevation: 6,
    },
  },
  default: {
    card: { boxShadow: '0px 4px 14px rgba(54, 32, 17, 0.07)' },
    hero: { boxShadow: '0px 8px 24px rgba(54, 32, 17, 0.12)' },
  },
}) as Record<'card' | 'hero', ViewStyle>;

export const ClockType: TextStyle = {
  fontFamily: Fonts.rounded,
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
    fontFamily: Fonts.rounded,
    fontSize: Type.eyebrow,
    fontWeight: '700',
    letterSpacing: 0.7,
    lineHeight: 16,
    textTransform: 'uppercase',
  },
  label: {
    fontFamily: Fonts.rounded,
    fontSize: Type.label,
    fontWeight: '600',
    letterSpacing: 0.12,
    lineHeight: 20,
  },
  body: {
    fontFamily: Fonts.sans,
    fontSize: Type.body,
    fontWeight: '500',
    lineHeight: 24,
  },
  bodyLg: {
    fontFamily: Fonts.sans,
    fontSize: Type.bodyLg,
    fontWeight: '500',
    lineHeight: 26,
  },
  title: {
    fontFamily: Fonts.rounded,
    fontSize: Type.title,
    fontWeight: '800',
    letterSpacing: -0.5,
    lineHeight: 34,
  },
  titleLg: {
    fontFamily: Fonts.rounded,
    fontSize: Type.titleLg,
    fontWeight: '800',
    letterSpacing: -0.9,
    lineHeight: 40,
  },
  hero: {
    fontFamily: Fonts.rounded,
    fontSize: Type.hero,
    fontWeight: '800',
    letterSpacing: -1.4,
    lineHeight: 56,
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
        backgroundColor: colors.elevated,
        borderColor: colors.line,
        foregroundColor: colors.text,
      };
  }
}
