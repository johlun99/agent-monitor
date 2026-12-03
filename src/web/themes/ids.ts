import type { ThemeId } from './theme.js';

/** The four real themes, in key order (1–4). `debug` is only reachable with ?theme=debug. */
export const THEME_ORDER: ThemeId[] = ['deepsea', 'terminal', 'constellation', 'reef'];
export const DEFAULT_THEME: ThemeId = 'deepsea';
export const ALL_THEME_IDS: readonly ThemeId[] = [...THEME_ORDER, 'debug'];

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === 'string' && (ALL_THEME_IDS as readonly string[]).includes(v);
}
