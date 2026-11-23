import { useColorScheme } from 'react-native';

const light = {
  bg: '#F6F7F9',
  surface: '#FFFFFF',
  surfaceAlt: '#EEF0F4',
  text: '#14171C',
  textMuted: '#5D6573',
  border: '#DDE1E8',
  accent: '#2F6BFF',
  accentText: '#FFFFFF',
  success: '#1E8E5A',
  warn: '#B7791F',
  danger: '#C53030',
  box: '#FFB020',
  boxHit: '#2F6BFF',
};

const dark: typeof light = {
  bg: '#0E1014',
  surface: '#171A20',
  surfaceAlt: '#20242C',
  text: '#ECEFF4',
  textMuted: '#9AA3B2',
  border: '#2A2F38',
  accent: '#6C95FF',
  accentText: '#0E1014',
  success: '#4CC38A',
  warn: '#E0A84A',
  danger: '#F07171',
  box: '#FFC24D',
  boxHit: '#6C95FF',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}

export const fmtMs = (ms: number | null | undefined) =>
  ms == null || !Number.isFinite(ms) ? '–' : ms >= 10000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;

export const fmtBytes = (n: number) =>
  n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : n >= 1 << 10 ? `${(n / 1024).toFixed(0)} KB` : `${n} B`;
