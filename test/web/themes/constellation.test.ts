import { describe, it, expect, vi } from 'vitest';
import { runThemeSmoke, createTestEnv } from '../../support/themeSmoke.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { createConstellationTheme } from '../../../src/web/themes/constellation/index.js';
import { systemArea, systemCells, systemGeometry, SYSTEM_TILT } from '../../../src/web/themes/constellation/system.js';
import { gridCells } from '../../../src/web/layout/grid.js';
import { newTrail, pushTrail, TRAIL_POINTS } from '../../../src/web/themes/constellation/planet.js';
import { orbitSpeed } from '../../../src/web/themes/constellation/state.js';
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
const EPS = 1e-6;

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

describe('systemGeometry', () => {
  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    it(`fits cell (${name})`, () => {
      const v = makeViewport(vp.w, vp.h, vp.dpr);
      for (let projects = 1; projects <= 8; projects++) {
        // the plain grid (as in the brief) and the wider cells the theme uses
        for (const cell of [...gridCells(projects, systemArea(v)), ...systemCells(projects, v)]) {
          for (let members = 1; members <= 12; members++) {
            const geo = systemGeometry(cell, members, v.s);
            const label = `${name} p${projects} m${members}`;
            expect(geo.tilt, label).toBe(SYSTEM_TILT);
            expect(geo.orbits, label).toHaveLength(members);
            expect(geo.sunR, label).toBeGreaterThan(0);
            const radii = [...geo.orbits, geo.farOrbit];
            radii.forEach((r, i) => {
              expect(geo.sun.x - r, `${label} left ${i}`).toBeGreaterThanOrEqual(cell.x - EPS);
              expect(geo.sun.x + r, `${label} right ${i}`).toBeLessThanOrEqual(cell.x + cell.w + EPS);
              expect(geo.sun.y - r * geo.tilt, `${label} top ${i}`).toBeGreaterThanOrEqual(cell.y - EPS);
              expect(geo.sun.y + r * geo.tilt, `${label} bottom ${i}`).toBeLessThanOrEqual(cell.y + cell.h + EPS);
              if (i > 0) expect(r, `${label} increasing ${i}`).toBeGreaterThan(radii[i - 1]);
            });
            expect(geo.orbits[0], `${label} clears the sun`).toBeGreaterThan(geo.sunR);
            // closest point of the innermost orbit (its top/bottom) leaves a planet clear of the sun
            expect(geo.orbits[0] * geo.tilt, `${label} planet clears the sun`).toBeGreaterThanOrEqual(geo.sunR + 1.1 * geo.planetR);
            expect(geo.planetR, `${label} planetR`).toBeGreaterThan(0);
          }
        }
      }
    });
  }

  it('has no orbits with zero members, but a far orbit', () => {
    const geo = systemGeometry({ x: 0, y: 0, w: 800, h: 600 }, 0, 2);
    expect(geo.orbits).toEqual([]);
    expect(geo.farOrbit).toBeGreaterThan(0);
  });
});

describe('orbits and tails', () => {
  it('orbit speeds: working 0.5/(1+k·0.3), waiting and parked 0, idle 0.05', () => {
    for (let k = 0; k < 12; k++) {
      expect(orbitSpeed('working', k)).toBeCloseTo(0.5 / (1 + k * 0.3), 12);
      expect(orbitSpeed('waiting', k)).toBe(0);
      expect(orbitSpeed('parked', k)).toBe(0);
      expect(orbitSpeed('idle', k)).toBe(0.05);
    }
  });

  it('the working tail holds 40 points and shrinks away when the agent stops', () => {
    expect(TRAIL_POINTS).toBe(40);
    const tr = newTrail();
    for (let i = 0; i < 200; i++) pushTrail(tr, i, i, true, 1 / 30);
    expect(tr.len).toBe(40);
    // the newest point is the last pushed one
    expect(tr.pts[tr.head * 2]).toBe(199);
    for (let i = 0; i < 30; i++) pushTrail(tr, 0, 0, false, 1 / 30);
    expect(tr.len).toBe(0);
  });

  it('records tail points by time, so the tail is as long at 60 fps', () => {
    const tr = newTrail();
    for (let i = 0; i < 400; i++) pushTrail(tr, i, i, true, 1 / 60);
    expect(tr.len).toBe(40);
  });
});

describe('constellation', () => {
  it('smoke', () => {
    runThemeSmoke(createConstellationTheme);
  });

  it('registers itself', () => {
    expect(getThemeFactory('constellation')().id).toBe('constellation');
  });

  it('waiting planets stand still, parked ones settle on the far orbit, working ones orbit', () => {
    const theme = createConstellationTheme();
    theme.init(createTestEnv());
    const v = makeViewport(2560, 1440, 2);
    theme.resize(v);
    const g = createRecordingContext();
    const sim = createSimulator({ count: 24, seed: 1, start: START });
    const builder = createSceneBuilder();
    const snap = sim.snapshot(START);
    // frozen snapshot: the states do not change while the planets settle
    let scene!: Scene;
    for (let i = 0; i < 300; i++) {
      const now = START + Math.round((i * 1000) / 30);
      scene = builder.build(snap, false, now);
      theme.update(scene, 1 / 30);
      theme.render(g, scene, i / 30);
    }
    const before = new Map(scene.agents.map((a) => [a.id, { ...theme.planetOf(a.id)! }]));
    for (let i = 300; i < 330; i++) {
      const now = START + Math.round((i * 1000) / 30);
      scene = builder.build(snap, false, now);
      theme.update(scene, 1 / 30);
      theme.render(g, scene, i / 30);
    }
    const kinds = { working: 0, waiting: 0, parked: 0 };
    for (const a of scene.agents) {
      const p0 = before.get(a.id)!;
      const p1 = theme.planetOf(a.id)!;
      const moved = Math.abs(p1.angle - p0.angle);
      if (a.state === 'waiting' && a.parked) {
        kinds.parked++;
        expect(moved).toBeLessThan(1e-3);
        expect(p1.orbit).toBeCloseTo(p1.farOrbit, 0);
      } else if (a.state === 'waiting') {
        kinds.waiting++;
        expect(moved).toBeLessThan(1e-3);
        expect(p1.orbit).toBeLessThan(p1.farOrbit);
      } else if (a.state === 'working') {
        kinds.working++;
        expect(moved).toBeGreaterThan(0.1);
      }
    }
    expect(kinds.working && kinds.waiting && kinds.parked).toBeGreaterThan(0);
    theme.dispose();
  });

  it('drops per-agent state once the scene has dropped a removed agent', () => {
    const theme = createConstellationTheme();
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

  it('shows "Inga agenter igång" with 0 agents and "offline" when offline', () => {
    const theme = createConstellationTheme();
    theme.init(createTestEnv());
    theme.resize(makeViewport(1440, 2560, 1));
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

describe('constellation › obstacles', () => {
  for (const view of Object.keys(VIEWPORTS) as (keyof typeof VIEWPORTS)[]) {
    it(`no visible label covers suns, project names and planets (sim 24, ${view})`, () => {
      placed.length = 0;
      driveSim24(createConstellationTheme, view);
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
