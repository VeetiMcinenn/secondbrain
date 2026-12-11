// Visual styles (per device): each one restyles the whole app with CSS under
// html[data-style=…]. Some work in light and dark, some are dark only, and
// Daylight follows the sky: light while the sun is up, dark after sunset.
import { HELSINKI, sunTimes, sunUp } from './sun.ts';

export const STYLE_IDS = ['classic', 'daylight', 'swiss', 'console', 'aurora', 'neon', 'glass'] as const;
export type StyleId = (typeof STYLE_IDS)[number];

/** How a style picks light or dark. */
export type SchemeRule = 'setting' | 'dark' | 'sky';

export const STYLE_SCHEME: Record<StyleId, SchemeRule> = {
  classic: 'setting',
  daylight: 'sky',
  swiss: 'setting',
  console: 'dark',
  aurora: 'dark',
  neon: 'dark',
  glass: 'dark',
};

/** Swatches for the style picker: background, surface, text, accent. */
export const STYLE_SWATCH: Record<StyleId, [string, string, string, string]> = {
  classic: ['#17181b', '#26292e', '#e7e8ea', '#8ea2ff'],
  daylight: ['#172036', '#eef1f4', '#1c2433', '#f2a541'],
  swiss: ['#ffffff', '#111111', '#111111', '#e4002b'],
  console: ['#000000', '#151515', '#d4d4d4', '#ff3b30'],
  aurora: ['#070b14', '#171d36', '#dfe6f2', '#5ef0b4'],
  neon: ['#0b0b0f', '#14141b', '#f1f1f4', '#ff5ca8'],
  glass: ['#3b2a6b', '#144a5c', '#ffffff', '#7cf0d0'],
};

export function readStyle(value: unknown): StyleId {
  return typeof value === 'string' && (STYLE_IDS as readonly string[]).includes(value) ? (value as StyleId) : 'classic';
}

export interface SchemeInput {
  style: StyleId;
  /** The Theme setting: 'light', 'dark' or 'system'. */
  theme: unknown;
  systemDark: boolean;
  now: number;
  /** Today's local date (for the sun) and the place (null: Helsinki). */
  date: string;
  place: { lat: number; lon: number } | null;
}

/** Light or dark for a style right now. */
export function schemeFor({ style, theme, systemDark, now, date, place }: SchemeInput): 'light' | 'dark' {
  const rule = STYLE_SCHEME[style];
  if (rule === 'dark') return 'dark';
  if (rule === 'sky') {
    const p = place ?? HELSINKI;
    return sunUp(sunTimes(date, p.lat, p.lon), now) ? 'light' : 'dark';
  }
  if (theme === 'light' || theme === 'dark') return theme;
  return systemDark ? 'dark' : 'light';
}

/** The place for sun times: the weather place, else the commute start, else none. */
export function placeForSun(settings: Record<string, unknown>): { lat: number; lon: number } | null {
  for (const key of ['weatherPlace', 'commuteHome']) {
    const v = settings[key] as { lat?: unknown; lon?: unknown } | null | undefined;
    const lat = Number(v?.lat);
    const lon = Number(v?.lon);
    if (v && v.lat != null && v.lon != null && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
  }
  return null;
}
