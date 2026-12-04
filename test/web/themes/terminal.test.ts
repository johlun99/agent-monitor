import { describe, it, expect, vi } from 'vitest';
import { runThemeSmoke, createTestEnv } from '../../support/themeSmoke.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { createTerminalTheme } from '../../../src/web/themes/terminal/index.js';
import { hudParts } from '../../../src/web/themes/terminal/hud.js';
import { glitchAt, GLITCH_PERIOD_S, GLITCH_MAX_S } from '../../../src/web/themes/terminal/crt.js';
import { networkSlots, terminalAreas } from '../../../src/web/themes/terminal/network.js';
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

describe('terminal', () => {
  it('smoke', () => {
    runThemeSmoke(createTerminalTheme);
  });

  it('registers itself', () => {
    expect(getThemeFactory('terminal')().id).toBe('terminal');
  });

  it('areas: network left 60 % / log right in landscape, network top 58 % / log below in portrait', () => {
    const land = terminalAreas(makeViewport(2560, 1440, 2));
    expect(land.net.x).toBe(0);
    expect(land.net.w).toBeCloseTo(2560 * 0.6);
    expect(land.log.x).toBeGreaterThanOrEqual(2560 * 0.6);
    expect(land.log.x + land.log.w).toBeLessThanOrEqual(2560);
    const port = terminalAreas(makeViewport(1440, 2560, 1));
    expect(port.net.y + port.net.h).toBeCloseTo(2560 * 0.58);
    expect(port.log.y).toBeGreaterThanOrEqual(2560 * 0.58);
    expect(port.log.y + port.log.h).toBeLessThanOrEqual(2560);
  });

  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    it(`network slots: parked agents live in the PARKED list, the rest on the rings (sim 45, ${name})`, () => {
      const v = makeViewport(vp.w, vp.h, vp.dpr);
      const sim = createSimulator({ count: 45, seed: 1, start: START });
      const scene = createSceneBuilder().build(sim.snapshot(START), false, START);
      const slots = networkSlots(scene, v);
      const parked = scene.agents.filter((a) => a.parked);
      expect(parked.length).toBeGreaterThan(0);
      expect(slots.size).toBe(45 - parked.length);
      for (const a of parked) expect(slots.has(a.id)).toBe(false);
      const { net } = terminalAreas(v);
      for (const p of slots.values()) {
        expect(p.x).toBeGreaterThan(net.x);
        expect(p.x).toBeLessThan(net.x + net.w);
        expect(p.y).toBeGreaterThan(net.y);
        expect(p.y).toBeLessThan(net.y + net.h);
      }
    });
  }

  it('glitch: at most every 6 s, for at most 140 ms', () => {
    expect(GLITCH_PERIOD_S).toBeGreaterThanOrEqual(6);
    expect(GLITCH_MAX_S).toBeLessThanOrEqual(0.14);
    let lastStart = -Infinity;
    let runStart = -1;
    let prev = false;
    for (let i = 0; i < 120 * 1000; i++) {   // two minutes in 1 ms steps
      const t = i / 1000;
      const on = glitchAt(t, 1440).active;
      if (on && !prev) {
        expect(t - lastStart).toBeGreaterThanOrEqual(6 - 1e-9);
        lastStart = t;
        runStart = t;
      }
      if (on) expect(t - runStart).toBeLessThanOrEqual(0.14 + 1e-9);
      prev = on;
    }
    expect(lastStart).toBeGreaterThan(0);   // it does happen
  });

  it('HUD parts: RUNNING, AWAITING INPUT, PARKED, IDLE', () => {
    const text = (c: Scene['counts']) => hudParts(c).map((p) => p.text).join(' ');
    expect(text({ working: 3, waiting: 1, parked: 2, idle: 4 })).toBe('[3 RUNNING] [1 AWAITING INPUT] [2 PARKED] [4 IDLE]');
    expect(text({ working: 0, waiting: 0, parked: 0, idle: 0 })).toBe('[0 RUNNING] [0 AWAITING INPUT] [0 PARKED] [0 IDLE]');
  });

  it('shows "Inga agenter igång" with 0 agents and "offline" when offline', () => {
    const theme = createTerminalTheme();
    theme.init(createTestEnv());
    theme.resize(makeViewport(1728, 1117, 2));
    const empty: Scene = { now: START, offline: false, agents: [], counts: { working: 0, waiting: 0, parked: 0, idle: 0 }, projects: [], usagePanel: true };
    const a = withTextSpy();
    theme.update(empty, 1 / 30);
    theme.render(a.g, empty, 0);
    expect(a.texts).toContain('Inga agenter igång');
    expect(a.texts).toContain('localhost');
    expect(a.texts).not.toContain('offline');
    expect(a.texts.join(' ')).toContain('0 RUNNING');

    const b = withTextSpy();
    theme.update({ ...empty, offline: true }, 1 / 30);
    theme.render(b.g, { ...empty, offline: true }, 0);
    expect(b.texts).toContain('offline');
    theme.dispose();
  });

  it('shows AWAITING INPUT, the waiting question, live tool lines and the PARKED list', () => {
    const theme = createTerminalTheme();
    theme.init(createTestEnv());
    theme.resize(makeViewport(2560, 1440, 2));
    const sim = createSimulator({ count: 24, seed: 1, start: START });
    const builder = createSceneBuilder();
    let spy = withTextSpy();
    let scene: Scene | undefined;
    for (let i = 0; i < 60; i++) {
      const now = START + i * 100;
      scene = builder.build(sim.snapshot(now), false, now);
      spy = withTextSpy();
      theme.update(scene, 0.1);
      theme.render(spy.g, scene, i * 0.1);
    }
    const all = spy.texts.join('\n');
    expect(all).toContain('AWAITING INPUT');
    const waiting = scene!.agents.find((a) => a.state === 'waiting' && !a.parked)!;
    expect(all).toContain(waiting.waitingFor!);
    expect(all).toContain('PARKED');
    const parked = scene!.agents.find((a) => a.parked)!;
    expect(spy.texts.some((s) => s.startsWith(parked.name) && s.includes('—'))).toBe(true);
    const tool = scene!.agents.find((a) => a.state === 'working' && a.activity)!.activity!.tool;
    expect(spy.texts.some((s) => s.trim() === tool)).toBe(true);
    theme.dispose();
  });

  it('drops per-agent state once the scene has dropped a removed agent', () => {
    const theme = createTerminalTheme();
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
    frame(START + 100, 3);
    expect(theme.trackedIds()).toHaveLength(5);
    const scene = frame(START + 100 + FADE_OUT_MS, 3);
    expect(scene.agents).toHaveLength(3);
    expect(theme.trackedIds().sort()).toEqual(ids.slice(0, 3).sort());
    theme.dispose();
    expect(theme.trackedIds()).toEqual([]);
  });
});

describe('terminal › obstacles', () => {
  for (const view of Object.keys(VIEWPORTS) as (keyof typeof VIEWPORTS)[]) {
    it(`no visible label covers the hub, nodes and branches (sim 24, ${view})`, () => {
      placed.length = 0;
      driveSim24(createTerminalTheme, view);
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
