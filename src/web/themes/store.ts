import type { ThemeFactory, ThemeId } from './theme.js';

const factories = new Map<ThemeId, ThemeFactory>();

/**
 * Called by each theme module when it is imported (import it from `../store.js`, never from `registry`).
 * The factory is instantiated once here only to read `id`, so it must be cheap and side-effect free:
 * allocate buffers, offscreen layers and the like in `init`, not in the factory.
 */
export function registerTheme(f: ThemeFactory): void {
  factories.set(f().id, f);
}

/** Throws when the theme is not registered (e.g. not built yet). */
export function getThemeFactory(id: ThemeId): ThemeFactory {
  const f = factories.get(id);
  if (!f) throw new Error(`Theme not registered: ${id}`);
  return f;
}

export function listThemes(): ThemeId[] {
  return [...factories.keys()];
}
