import { describe, it, expect, vi } from 'vitest';
import { runThemeSmoke, createTestEnv } from '../../support/themeSmoke.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { createDeepSeaTheme } from '../../../src/web/themes/deepsea/index.js';
import { hudParts } from '../../../src/web/themes/deepsea/hud.js';
import { deepSeaTargets } from '../../../src/web/themes/deepsea/positions.js';
import { getThemeFactory } from '../../../src/web/themes/registry.js';
import { createSimulator } from '../../../src/web/simulator.js';
import { createSceneBuilder } from '../../../src/web/scene.js';
import { makeViewport, VIEWPORTS } from '../../../src/web/layout/viewport.js';
import type { Scene } from '../../../src/web/themes/theme.js';
import { FADE_OUT_MS } from '../../../src/shared/model.js';
import { driveSim24, labelsOnObstacles, type PlacementCall } from '../../support/labelObstacles.js';

// Records every placeWithFallback call, so the obstacle test can check the final placements against the obstacles.
const placed = vi.hoisted(() => [] as PlacementCall[]);
vi.mock('../../../src/web/themes/shared/labels.js', async (orig) => {
  const m = await orig<typeof import('../../../src/web/themes/shared/labels.js')>();
  return {
    ...m,
    placeWithFallback: (...args: Parameters<typeof m.placeWithFallback>) => {
      const out = m.placeWithFallback(...args);
      placed.push({ reqs: args[0], fixed: args[3] ?? [], out });
      return out;
    },
  };
});

const START = 1_700_000_000_000;

/** Wraps a recording context and keeps every string passed to fillText. */
function withTextSpy() {
  const base = createRecordingContext();
  const texts: string[] = [];
  const g = new Proxy(base, {
    get(t, k) {
      if (k === 'fillText') return (s: string, x: number, y: number) => { texts.push(s); base.fillText(s, x, y); };
      return Reflect.get(t, k);
    },
    set(t, k, v) { return Reflect.set(t, k, v); },
  });
  return { g, texts };
}

const ys = (scene: Scene, t: Map<string, { y: number }>, pick: (a: Scene['agents'][number]) => boolean) =>
  scene.agents.filter(pick).map((a) => t.get(a.id)!.y);

describe('deepsea', () => {
  it('smoke', () => {
    runThemeSmoke(createDeepSeaTheme);
  });

  it('registers itself', () => {
    expect(getThemeFactory('deepsea')().id).toBe('deepsea');
  });

  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    it(`bands order (sim 24, ${name})`, () => {
      const v = makeViewport(vp.w, vp.h, vp.dpr);
      const sim = createSimulator({ count: 24, seed: 1, start: START });
      const builder = createSceneBuilder();
      // the start state plus ten simulator steps, so different mixes of states are covered
      for (let step = 0; step <= 10; step++) {
        const now = START + step * 3000;
        const scene = builder.build(sim.snapshot(now), false, now);
        const t = deepSeaTargets(scene, v);
        expect(t.size).toBe(24);
        const waiting = ys(scene, t, (a) => a.state === 'waiting' && !a.parked);
        const parked = ys(scene, t, (a) => a.state === 'waiting' && a.parked);
        const working = ys(scene, t, (a) => a.state === 'working');
        const idle = ys(scene, t, (a) => a.state === 'idle');
        expect(waiting.length && working.length && idle.length && parked.length).toBeGreaterThan(0);
        expect(Math.max(...waiting)).toBeLessThan(Math.min(...working));
        expect(Math.max(...working)).toBeLessThan(Math.min(...idle));
        expect(Math.max(...idle)).toBeLessThanOrEqual(Math.min(...parked));
        for (const p of t.values()) {
          expect(p.x).toBeGreaterThanOrEqual(0);
          expect(p.x).toBeLessThanOrEqual(v.w);
          expect(p.y).toBeGreaterThanOrEqual(0);
          expect(p.y).toBeLessThanOrEqual(v.h);
        }
      }
    });
  }

  it('leaving agents get no target', () => {
    const sim = createSimulator({ count: 5, seed: 1, start: START });
    const builder = createSceneBuilder();
    const snap = sim.snapshot(START);
    builder.build(snap, false, START);
    const scene = builder.build({ ...snap, agents: snap.agents.slice(0, 3) }, false, START + 100);
    const t = deepSeaTargets(scene, makeViewport(2560, 1440, 2));
    expect([...t.keys()].sort()).toEqual(snap.agents.slice(0, 3).map((a) => a.id).sort());
  });

  it('drops per-agent state once the scene has dropped a removed agent', () => {
    const theme = createDeepSeaTheme();
    theme.init(createTestEnv());
    theme.resize(makeViewport(2560, 1440, 2));
    const g = createRecordingContext();
    const sim = createSimulator({ count: 5, seed: 1, start: START });
    const builder = createSceneBuilder();
    const ids = sim.snapshot(START).agents.map((a) => a.id);
    const frame = (now: number, keep: number) => {
      const snap = sim.snapshot(now);
      const scene = builder.build({ ...snap, agents: snap.agents.slice(0, keep) }, false, now);
      theme.update(scene, 1 / 30);
      theme.render(g, scene, (now - START) / 1000);
      return scene;
    };
    frame(START, 5);
    expect(theme.trackedIds().sort()).toEqual([...ids].sort());
    frame(START + 100, 3);                                // removed: fading out, still drawn
    expect(theme.trackedIds()).toHaveLength(5);
    const scene = frame(START + 100 + FADE_OUT_MS, 3);    // the scene drops them
    expect(scene.agents).toHaveLength(3);
    expect(theme.trackedIds().sort()).toEqual(ids.slice(0, 3).sort());
    theme.dispose();
    expect(theme.trackedIds()).toEqual([]);
  });

  it('HUD parts: zero parts are left out, except jobbar', () => {
    const text = (c: Scene['counts']) => hudParts(c).map((p) => p.text).join(' · ');
    expect(text({ working: 0, waiting: 0, parked: 0, idle: 0 })).toBe('0 jobbar');
    expect(text({ working: 3, waiting: 1, parked: 5, idle: 2 })).toBe('3 jobbar · 1 väntar på dig · 5 parkerade · 2 klara');
    expect(text({ working: 2, waiting: 0, parked: 1, idle: 0 })).toBe('2 jobbar · 1 parkerade');
  });

  it('shows "Inga agenter igång" with 0 agents and "offline" when offline', () => {
    const theme = createDeepSeaTheme();
    const env = createTestEnv();
    theme.init(env);
    theme.resize(makeViewport(1728, 1117, 2));
    const empty: Scene = { now: START, offline: false, agents: [], counts: { working: 0, waiting: 0, parked: 0, idle: 0 }, projects: [], usagePanel: true };
    const a = withTextSpy();
    theme.update(empty, 1 / 30);
    theme.render(a.g, empty, 0);
    expect(a.texts).toContain('Inga agenter igång');
    expect(a.texts).not.toContain('offline');
    expect(a.texts.join('')).toContain('0 jobbar');

    const b = withTextSpy();
    theme.update({ ...empty, offline: true }, 1 / 30);
    theme.render(b.g, { ...empty, offline: true }, 0);
    expect(b.texts).toContain('offline');
    theme.dispose();
  });
});

describe('deepsea › obstacles', () => {
  for (const view of Object.keys(VIEWPORTS) as (keyof typeof VIEWPORTS)[]) {
    it(`no visible label covers jellies (sim 24, ${view})`, () => {
      placed.length = 0;
      driveSim24(createDeepSeaTheme, view);
      expect(placed.length).toBeGreaterThan(0);
      for (const c of placed) {
        // obstacles go in as fixed rects, never as requests that placeLabels could move
        expect(c.reqs.filter((q) => q.id.startsWith('#'))).toEqual([]);
        expect(c.fixed.length).toBeGreaterThan(0);
        expect(labelsOnObstacles(c)).toEqual([]);
      }
    });
  }
});
