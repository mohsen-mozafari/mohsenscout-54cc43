export const ink = {
  bg: '#000000',
  bgObsidian: '#000000',
  panel: '#0a101b',
  panelFade: 'rgba(10, 16, 27, 0.96)',
  glass: 'rgba(11, 18, 32, 0.90)',
  raised: '#121c2e',
  surfaceSoft: 'rgba(186, 222, 255, 0.075)',
  line: 'rgba(186, 222, 255, 0.14)',
  lineStrong: 'rgba(190, 226, 255, 0.26)',
  specular: 'rgba(220, 240, 255, 0.24)',
  text: '#fafdff',
  secondary: '#c8d7ee',
  quiet: '#8ca3c7',
  // Primary cyan (Space / active navigation)
  accent: '#63ebff',
  accentSoft: 'rgba(99, 235, 255, 0.14)',
  accentBorder: 'rgba(99, 235, 255, 0.44)',
  // Persian typography
  faText: '#eaf6ff',
  faTitle: '#7ef0ff',
  // Violet / Nebula (Translation / Bilingual / Projects)
  nebula: '#b3a3ff',
  nebulaSoft: 'rgba(179, 163, 255, 0.16)',
  nebulaBorder: 'rgba(179, 163, 255, 0.44)',
  // Gold / Amber (Notes / Watchlist / Trending / Highlights)
  amber: '#ffcb57',
  amberSoft: 'rgba(255, 203, 87, 0.16)',
  amberBorder: 'rgba(255, 203, 87, 0.44)',
  // Cosmic Sky Blue (Details / External links / Info)
  blue: '#6cb4ff',
  blueSoft: 'rgba(108, 180, 255, 0.16)',
  blueBorder: 'rgba(108, 180, 255, 0.44)',
  // Emerald / Live (Save / Saved / Live feeds / Success)
  live: '#3be3a4',
  liveSoft: 'rgba(59, 227, 164, 0.16)',
  liveBorder: 'rgba(59, 227, 164, 0.44)',
  // Rose / Coral (Reset / Destructive / Alerts)
  danger: '#ff7d8c',
  dangerSoft: 'rgba(255, 125, 140, 0.16)',
  dangerBorder: 'rgba(255, 125, 140, 0.44)',
  black: '#020b12',
} as const;

export type ScoutThemeMode = 'cosmic' | 'obsidian';

export type ScoutPalette = {
  mode: ScoutThemeMode;
  isObsidian: boolean;
  bg: string;
  bgObsidian: string;
  panel: string;
  panelFade: string;
  glass: string;
  raised: string;
  surfaceSoft: string;
  line: string;
  lineStrong: string;
  specular: string;
  text: string;
  secondary: string;
  quiet: string;
  accent: string;
  accentSoft: string;
  accentBorder: string;
  faText: string;
  faTitle: string;
  nebula: string;
  nebulaSoft: string;
  nebulaBorder: string;
  amber: string;
  amberSoft: string;
  amberBorder: string;
  blue: string;
  blueSoft: string;
  blueBorder: string;
  live: string;
  liveSoft: string;
  liveBorder: string;
  danger: string;
  dangerSoft: string;
  dangerBorder: string;
  black: string;
  tabBarFill: string;
  tabBarIosFill: string;
  tabBarWebFill: string;
  tabBarBorder: string;
  tabBarTopBorder: string;
  activePillFill: string;
  activePillBorder: string;
  inactiveTabColor: string;
};

const COSMIC_PALETTE: ScoutPalette = {
  ...ink,
  mode: 'cosmic',
  isObsidian: false,
  tabBarFill: 'rgba(10, 15, 26, 0.94)',
  tabBarIosFill: 'rgba(10, 15, 26, 0.66)',
  tabBarWebFill: 'rgba(10, 15, 26, 0.86)',
  tabBarBorder: 'rgba(150, 214, 255, 0.18)',
  tabBarTopBorder: 'rgba(214, 236, 255, 0.28)',
  activePillFill: 'rgba(114, 230, 255, 0.14)',
  activePillBorder: 'rgba(114, 230, 255, 0.28)',
  inactiveTabColor: 'rgba(205, 218, 240, 0.62)',
};

const OBSIDIAN_PALETTE: ScoutPalette = {
  ...ink,
  mode: 'obsidian',
  isObsidian: true,
  bg: '#000000',
  bgObsidian: '#000000',
  panel: '#09090b',
  panelFade: 'rgba(9, 9, 11, 0.97)',
  glass: 'rgba(12, 12, 15, 0.92)',
  raised: '#141418',
  surfaceSoft: 'rgba(255, 255, 255, 0.065)',
  line: 'rgba(255, 255, 255, 0.11)',
  lineStrong: 'rgba(255, 255, 255, 0.22)',
  specular: 'rgba(255, 255, 255, 0.18)',
  text: '#fafafa',
  secondary: '#d4d4d8',
  quiet: '#8f8f99',
  faText: '#f4f4f6',
  tabBarFill: 'rgba(10, 10, 12, 0.95)',
  tabBarIosFill: 'rgba(10, 10, 12, 0.72)',
  tabBarWebFill: 'rgba(10, 10, 12, 0.88)',
  tabBarBorder: 'rgba(255, 255, 255, 0.14)',
  tabBarTopBorder: 'rgba(255, 255, 255, 0.22)',
  activePillFill: 'rgba(99, 235, 255, 0.12)',
  activePillBorder: 'rgba(99, 235, 255, 0.26)',
  inactiveTabColor: 'rgba(212, 212, 220, 0.62)',
};

export function getScoutPalette(mode: ScoutThemeMode): ScoutPalette {
  return mode === 'obsidian' ? OBSIDIAN_PALETTE : COSMIC_PALETTE;
}

export const faFont = {
  regular: 'Vazirmatn_400Regular',
  medium: 'Vazirmatn_500Medium',
  bold: 'Vazirmatn_700Bold',
} as const;
