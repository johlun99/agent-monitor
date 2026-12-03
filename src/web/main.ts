import type { Agent, Snapshot } from '../shared/model.js';
import type { ScenePointer, ThemeEnv, ThemeId } from './themes/theme.js';
import type { Viewport } from './layout/viewport.js';
import { fitCanvas } from './canvas.js';
import { startLoop } from './loop.js';
import { resolveThemeId, saveThemeId } from './prefs.js';
import { createSceneBuilder } from './scene.js';
import { createSimulator } from './simulator.js';
import { createStore, type Store } from './store.js';
import { createThemeHost } from './themeHost.js';
import { getThemeFactory, THEME_ORDER } from './themes/registry.js';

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
const screenKey = `${screen.width}x${screen.height}`;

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

/** `persist` only when the requested theme is the one that actually started. */
function setTheme(id: ThemeId, persist: boolean) {
  currentId = host.set(id);
  if (persist && currentId === id) saveThemeId(storage, screenKey, id);
}

// --- canvas size and dpr ---
function applySize() {
  view = fitCanvas(canvas, window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
  host.resize(view);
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

// --- keys: 1–4 pick a theme, T cycles, S toggles the simulator ---
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  const n = Number(k);
  if (n >= 1 && n <= THEME_ORDER.length) setTheme(THEME_ORDER[n - 1], true);
  else if (k === 't') setTheme(THEME_ORDER[(THEME_ORDER.indexOf(currentId ?? 'debug') + 1) % THEME_ORDER.length], true);
  else if (k === 's') {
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
    let snapshot: Snapshot = { at: now, agents: [] as Agent[] };
    let offline = false;
    if (sim) snapshot = sim.snapshot(now);
    else {
      const cur = getStore().current();
      if (cur.snapshot) snapshot = cur.snapshot;
      offline = cur.offline;
    }
    const scene = builder.build(snapshot, offline, now);
    if (pointerIn) scene.pointer = pointer;
    g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    g.clearRect(0, 0, view.w, view.h);
    theme.update(scene, dt);
    theme.render(g, scene, t);
  },
});
