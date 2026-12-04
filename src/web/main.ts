import type { Snapshot } from '../shared/model.js';
import type { ScenePointer, ThemeEnv, ThemeId } from './themes/theme.js';
import type { Viewport } from './layout/viewport.js';
import { fitCanvas } from './canvas.js';
import { startLoop } from './loop.js';
import { loadUsagePanel, resolveThemeId, saveThemeId, saveUsagePanel } from './prefs.js';
import { createSceneBuilder } from './scene.js';
import { createSimulator } from './simulator.js';
import { createStore, type Store } from './store.js';
import { createThemeHost } from './themeHost.js';
import { keyAction, screenKeyOf, themeForScreen, watchScreen } from './themeSwitch.js';
import { getThemeFactory } from './themes/registry.js';

const SIM_TOGGLE_COUNT = 24;

const params = new URL(location.href).searchParams;
const num = (key: string, fallback: number, min: number, max: number) => {
  const v = Number(params.get(key));
  return params.has(key) && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
};
const fps = num('fps', 30, 1, 120);
const seed = Math.floor(num('seed', 1, -2147483648, 2147483647));
let simCount = Math.floor(num('sim', 0, 0, 500));

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const g = canvas.getContext('2d')!;
let storage: Storage | undefined;
try { storage = window.localStorage; } catch { /* blocked */ }
// The screen the window was on at the last check; the theme is remembered per screen.
let screenKey = screenKeyOf(screen);

// --- data sources: simulator (?sim / S) or the server ---
let sim = simCount > 0 ? createSimulator({ count: simCount, seed, start: Date.now() }) : undefined;
let store: Store | undefined;
const getStore = () => (store ??= createStore({ baseUrl: '' }));
if (!sim) getStore();
const builder = createSceneBuilder();

// --- theme ---
let view: Viewport;

const env: ThemeEnv = {
  createLayer(w, h) {
    const c = new OffscreenCanvas(Math.max(1, w), Math.max(1, h));
    const ctx = c.getContext('2d') as unknown as CanvasRenderingContext2D;
    return { canvas: c, ctx, resize(nw, nh) { c.width = Math.max(1, nw); c.height = Math.max(1, nh); } };
  },
};
const host = createThemeHost({ getFactory: getThemeFactory, env, view: () => view, body: document.body });
let currentId: ThemeId | undefined;

/** `persist` only when the requested theme is the one that is active afterwards (the host keeps an active theme running). */
function setTheme(id: ThemeId, persist: boolean) {
  currentId = host.set(id);
  if (persist && currentId === id) saveThemeId(storage, screenKeyOf(screen), id);
}

/** After a resize, DPR change or screen check: moved to another screen → show that screen's theme (not saved). */
function followScreen() {
  const next = screenKeyOf(screen);
  const id = themeForScreen(new URL(location.href), storage, screenKey, next, currentId);
  screenKey = next;
  if (id) setTheme(id, false);
}

// --- canvas size and dpr ---
function applySize() {
  view = fitCanvas(canvas, window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
  host.resize(view);
  if (currentId) followScreen();
}
let dprQuery: MediaQueryList | undefined;
function watchDpr() {
  dprQuery?.removeEventListener('change', onDprChange);
  dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  dprQuery.addEventListener('change', onDprChange);
}
function onDprChange() { applySize(); watchDpr(); }

applySize();
watchDpr();
new ResizeObserver(applySize).observe(document.documentElement);
setTheme(resolveThemeId(new URL(location.href), storage, screenKey), false);
// a move between screens with the same DPR fires no resize: check the screen size every 2 s and on screen `change`
watchScreen(() => screenKeyOf(screen), () => followScreen(), { target: 'onchange' in screen ? (screen as unknown as EventTarget) : undefined });

// --- mouse: the themes draw a trail behind it; outside the window there is no pointer ---
const pointer: ScenePointer = { x: 0, y: 0, movedAt: 0 };
let pointerIn = false;
window.addEventListener('pointermove', (e) => {
  const r = canvas.getBoundingClientRect();
  pointer.x = e.clientX - r.left;
  pointer.y = e.clientY - r.top;
  pointer.movedAt = Date.now();
  pointerIn = true;
});
document.documentElement.addEventListener('pointerleave', () => { pointerIn = false; });

// --- keys: 1–4 pick a theme, T cycles, S toggles the simulator, U the usage panel (auto-repeat ignored) ---
let usagePanel = loadUsagePanel(storage);
window.addEventListener('keydown', (e) => {
  const action = keyAction(e, currentId);
  if (action?.kind === 'theme') setTheme(action.id, true);
  else if (action?.kind === 'usage') { usagePanel = !usagePanel; saveUsagePanel(storage, usagePanel); }
  else if (action?.kind === 'sim') {
    if (sim) { sim = undefined; getStore(); }
    else { simCount = simCount > 0 ? simCount : SIM_TOGGLE_COUNT; sim = createSimulator({ count: simCount, seed, start: Date.now() }); }
  }
});

// --- frame ---
startLoop({
  fps,
  onFrame(t, dt) {
    const theme = host.current();
    if (!theme) return;
    const now = Date.now();
    // null until the server's first snapshot: the scene is then `loading` (no "Inga agenter igång" yet)
    let snapshot: Snapshot | null;
    let offline = false;
    if (sim) snapshot = sim.snapshot(now);
    else {
      const cur = getStore().current();
      snapshot = cur.snapshot;
      offline = cur.offline;
    }
    const scene = builder.build(snapshot, offline, now, usagePanel);
    if (pointerIn) scene.pointer = pointer;
    g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    g.clearRect(0, 0, view.w, view.h);
    theme.update(scene, dt);
    theme.render(g, scene, t);
  },
});
