import type { ThemeId } from './themes/theme.js';
import { DEFAULT_THEME, isThemeId } from './themes/ids.js';

const key = (screenKey: string) => `ai-monitor.theme.${screenKey}`;

/** URL ?theme= wins, then localStorage for this screen size, then the default. Never throws. */
export function resolveThemeId(url: URL, storage: Storage | undefined, screenKey: string): ThemeId {
  const fromUrl = url.searchParams.get('theme');
  if (isThemeId(fromUrl)) return fromUrl;
  try {
    const stored = storage?.getItem(key(screenKey));
    if (isThemeId(stored)) return stored;
  } catch { /* storage blocked */ }
  return DEFAULT_THEME;
}

export function saveThemeId(storage: Storage | undefined, screenKey: string, id: ThemeId): void {
  try { storage?.setItem(key(screenKey), id); } catch { /* storage blocked */ }
}

const USAGE_KEY = 'ai-monitor.usagePanel';

/** Whether the usage panel is shown: on unless the user turned it off with U. Never throws. */
export function loadUsagePanel(storage: Storage | undefined): boolean {
  try { return storage?.getItem(USAGE_KEY) !== '0'; } catch { return true; }
}

export function saveUsagePanel(storage: Storage | undefined, on: boolean): void {
  try { storage?.setItem(USAGE_KEY, on ? '1' : '0'); } catch { /* storage blocked */ }
}
