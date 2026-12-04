import type { ThemeId } from './themes/theme.js';
import { THEME_ORDER, isThemeId } from './themes/ids.js';
import { resolveThemeId } from './prefs.js';

/** The key each screen's theme is remembered under. Read it when needed: the window can move between screens. */
export function screenKeyOf(screen: { width: number; height: number }): string {
  return `${screen.width}x${screen.height}`;
}

/**
 * After a resize or DPR change: the theme remembered for the screen the window is now on, or undefined to keep
 * the current one (same screen, a `?theme` in the URL, or the new screen's theme is already showing).
 */
export function themeForScreen(
  url: URL, storage: Storage | undefined, prevKey: string, nextKey: string, currentId: ThemeId | undefined,
): ThemeId | undefined {
  if (nextKey === prevKey || isThemeId(url.searchParams.get('theme'))) return undefined;
  const id = resolveThemeId(url, storage, nextKey);
  return id === currentId ? undefined : id;
}

export type KeyAction = { kind: 'theme'; id: ThemeId } | { kind: 'sim' } | { kind: 'usage' } | undefined;

/** 1–4 pick a theme, T cycles, S toggles the simulator, U the usage panel. Auto-repeat and modified keys do nothing. */
export function keyAction(
  e: { key: string; repeat: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, currentId: ThemeId | undefined,
): KeyAction {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return undefined;
  const k = e.key.toLowerCase();
  const n = Number(k);
  if (Number.isInteger(n) && n >= 1 && n <= THEME_ORDER.length) return { kind: 'theme', id: THEME_ORDER[n - 1] };
  if (k === 't') {
    const i = currentId ? THEME_ORDER.indexOf(currentId) : -1;
    return { kind: 'theme', id: THEME_ORDER[(i + 1) % THEME_ORDER.length] };
  }
  if (k === 's') return { kind: 'sim' };
  if (k === 'u') return { kind: 'usage' };
  return undefined;
}

/** How often the screen size is checked: a move between screens with the same DPR fires no resize. */
export const SCREEN_CHECK_MS = 2000;

/**
 * Calls `onChange(prev, next)` when `read()` (the screen key) changes: checked every `intervalMs` and on the
 * `change` event of `target` (`window.screen`, where the browser has one). Returns a function that stops both.
 */
export function watchScreen(
  read: () => string, onChange: (prev: string, next: string) => void,
  o: { intervalMs?: number; target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> } = {},
): () => void {
  let last = read();
  const check = () => {
    const next = read();
    if (next === last) return;
    const prev = last;
    last = next;
    onChange(prev, next);
  };
  const timer = setInterval(check, o.intervalMs ?? SCREEN_CHECK_MS);
  o.target?.addEventListener('change', check);
  return () => {
    clearInterval(timer);
    o.target?.removeEventListener('change', check);
  };
}
