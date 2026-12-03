import type { Viewport } from './layout/viewport.js';
import type { Theme, ThemeEnv, ThemeFactory, ThemeId } from './themes/theme.js';

export interface ThemeHostOptions {
  /** Throws when the theme is not registered. */
  getFactory(id: ThemeId): ThemeFactory;
  env: ThemeEnv;
  view(): Viewport;
  fallbackId?: ThemeId;
  log?(message: string, error?: unknown): void;
  /** Gets the active theme's `cursor` (or `default`) after every switch; `document.body` in the app. */
  body?: { style: { cursor: string } };
}

/** Owns the active theme. A theme that is missing or fails to start never leaves the page without one. */
export function createThemeHost(o: ThemeHostOptions) {
  const fallbackId = o.fallbackId ?? 'debug';
  const log = o.log ?? ((m, e) => console.warn(`ai-monitor: ${m}`, e ?? ''));
  let theme: Theme | undefined;
  let activeId: ThemeId | undefined;

  /** The factory, or undefined when it is not registered. Only that case is caught here. */
  const lookup = (id: ThemeId): ThemeFactory | undefined => {
    try { return o.getFactory(id); } catch { log(`theme "${id}" is not available`); return undefined; }
  };

  /** A ready theme, or undefined when creating or starting it failed (the half-started theme is disposed). */
  const start = (id: ThemeId): Theme | undefined => {
    const factory = lookup(id);
    if (!factory) return undefined;
    let next: Theme | undefined;
    try {
      next = factory();
      next.init(o.env);
      next.resize(o.view());
      return next;
    } catch (e) {
      log(`theme "${id}" failed to start`, e);
      try { next?.dispose(); } catch { /* already broken */ }
      return undefined;
    }
  };

  return {
    /**
     * Switches theme and returns the id that is active afterwards (the previous one, or the fallback, on failure).
     * The theme that is already active keeps running: it is not restarted.
     */
    set(id: ThemeId): ThemeId | undefined {
      if (theme && id === activeId) return activeId;
      let next = start(id);
      let nextId = id;
      if (!next && !theme && id !== fallbackId) { next = start(fallbackId); nextId = fallbackId; }
      if (next) {
        const old = theme;
        theme = next;
        activeId = nextId;
        try { old?.dispose(); } catch (e) { log('dispose of the previous theme failed', e); }
      }
      if (o.body && theme) o.body.style.cursor = theme.cursor ?? 'default';
      return activeId;
    },
    current: () => theme,
    resize(v: Viewport) { theme?.resize(v); },
  };
}
