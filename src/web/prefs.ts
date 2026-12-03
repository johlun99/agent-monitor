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
