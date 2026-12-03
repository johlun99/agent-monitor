// Importing this module loads every theme folder; each one registers itself via `registerTheme` from
// './store.js'. Adding a theme therefore never touches a shared file. Themes must not import this module.
import.meta.glob('./*/index.ts', { eager: true });

export { registerTheme, getThemeFactory, listThemes } from './store.js';
export { THEME_ORDER } from './ids.js';
