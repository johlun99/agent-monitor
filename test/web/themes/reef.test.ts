import { describe, it, expect, vi } from 'vitest';
import { runThemeSmoke, createTestEnv } from '../../support/themeSmoke.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { createReefTheme } from '../../../src/web/themes/reef/index.js';
import { BELL_TOP, REACH, RESTING_SCALE, ROW_CLEARANCE, WAITING_SCALE, reefLayout, reefTargets } from '../../../src/web/themes/reef/positions.js';
import { getThemeFactory } from '../../../src/web/themes/registry.js';
import { createSimulator } from '../../../src/web/simulator.js';
import { createSceneBuilder } from '../../../src/web/scene.js';
import { makeViewport, VIEWPORTS } from '../../../src/web/layout/viewport.js';
import type { Scene } from '../../../src/web/themes/theme.js';
import { FADE_OUT_MS, type Agent } from '../../../src/shared/model.js';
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

describe('reef', () => {
  it('smoke', () => {
    runThemeSmoke(createReefTheme);
  });

  it('registers itself', () => {
    expect(getThemeFactory('reef')().id).toBe('reef');
  });

  it('label text size eases with the reef radius when a project grows (no jump)', () => {
    const theme = createReefTheme();
    theme.init(createTestEnv());
    theme.resize(makeViewport(2560, 1440, 2));
    const builder = createSceneBuilder();
    const mk = (id: string, state: Agent['state']): Agent => ({
      id, source: 'claude-code', name: id === 'a0' ? 'Huvudagenten' : id, project: 'shop-api', cwd: '/x/shop-api', kind: 'interactive',
      state, parked: false, hasProcess: true, subagents: [], startedAt: START, lastActivityAt: START,
    });
    const few = [mk('a0', 'working'), mk('a1', 'working')];
    const many = [...few, ...Array.from({ length: 10 }, (_, i) => mk(`b${i}`, i % 2 ? 'working' : 'idle'))];
    const sizes: number[] = [];
    for (let frame = 0; frame < 240; frame++) {
      const now = START + frame * 33;
      const scene = builder.build({ at: now, agents: frame < 90 ? few : many }, false, now);
      const base = createRecordingContext();
      let px = NaN;
      const g = new Proxy(base, {
        get(t, k) {
          if (k === 'fillText') return (s: string, x: number, y: number) => {
            if (s === 'Huvudagenten') px = Number(/(\d+(?:\.\d+)?)px/.exec(String(base.font))?.[1]);
            base.fillText(s, x, y);
          };
          return Reflect.get(t, k);
        },
        set(t, k, v) { return Reflect.set(t, k, v); },
      });
      theme.update(scene, 1 / 30);
      theme.render(g, scene, frame / 30);
      if (frame >= 60) sizes.push(px);
    }
    expect(sizes.every(Number.isFinite)).toBe(true);
    const total = Math.abs(sizes[sizes.length - 1] - sizes[0]);
    expect(total).toBeGreaterThan(0.5);   // the radius really changed
    let maxStep = 0;
    for (let i = 1; i < sizes.length; i++) maxStep = Math.max(maxStep, Math.abs(sizes[i] - sizes[i - 1]));
    expect(maxStep).toBeLessThan(total * 0.2);
  });

  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    it(`column order (sim 24, ${name})`, () => {
      const v = makeViewport(vp.w, vp.h, vp.dpr);
      const sim = createSimulator({ count: 24, seed: 1, start: START });
      const builder = createSceneBuilder();
      let restSeen = 0;
      let columns = 0;
      for (let step = 0; step <= 10; step++) {
        const now = START + step * 3000;
        const scene = builder.build(sim.snapshot(now), false, now);
        const { cells } = reefLayout(scene, v);
        const t = reefTargets(scene, v);
        expect(t.size).toBe(24);
        expect(cells.size).toBe(scene.projects.length);
        for (const p of scene.projects) {
          const c = cells.get(p.name)!;
          const members = scene.agents.filter((a) => a.project === p.name);
          const waiting = members.filter((a) => a.state === 'waiting' && !a.parked).map((a) => t.get(a.id)!.y);
          const working = members.filter((a) => a.state === 'working').map((a) => t.get(a.id)!.y);
          const rest = members.filter((a) => a.state === 'idle' || a.parked);
          if (waiting.length && working.length) { columns++; expect(Math.max(...waiting)).toBeLessThan(Math.min(...working)); }
          if (working.length) expect(Math.max(...working)).toBeLessThan(c.ay);
          if (waiting.length) expect(Math.max(...waiting)).toBeLessThan(c.ay);
          for (const a of rest) {
            const q = t.get(a.id)!;
            restSeen++;
            expect(Math.abs(q.x - c.ax)).toBeLessThanOrEqual(c.aw + 3 * c.r);
            expect(q.y).toBeLessThanOrEqual(c.ay);          // on the ledge, level with the anemone
            if (working.length) expect(q.y).toBeGreaterThan(Math.max(...working) + REACH * c.r);   // under the working row
          }
          for (const a of members) {
            const q = t.get(a.id)!;
            expect(q.x).toBeGreaterThanOrEqual(c.x);
            expect(q.x).toBeLessThanOrEqual(c.x + c.w);
            expect(q.y).toBeGreaterThanOrEqual(c.y);
            expect(q.y).toBeLessThanOrEqual(c.y + c.h);
          }
        }
      }
      expect(restSeen).toBeGreaterThan(0);
      expect(columns).toBeGreaterThan(0);
    });
  }

  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    for (const count of [24, 45]) {
      it(`rows keep clear of each other (sim ${count}, ${name}) : waiting tentacles to working bells >= 0.3 R`, () => {
        const v = makeViewport(vp.w, vp.h, vp.dpr);
        const sim = createSimulator({ count, seed: 1, start: START });
        const builder = createSceneBuilder();
        let pairs = 0;
        for (let step = 0; step <= 12; step++) {
          const now = START + step * 3000;
          const scene = builder.build(sim.snapshot(now), false, now);
          const { cells, targets } = reefLayout(scene, v);
          for (const p of scene.projects) {
            const c = cells.get(p.name)!;
            const members = scene.agents.filter((a) => a.project === p.name);
            const waiting = members.filter((a) => a.state === 'waiting' && !a.parked).map((a) => targets.get(a.id)!);
            const working = members.filter((a) => a.state === 'working').map((a) => targets.get(a.id)!);
            expect(c.r).toBeGreaterThanOrEqual(4 * v.s);   // never tiny
            if (!waiting.length || !working.length) continue;
            pairs++;
            const tentacleBottom = Math.max(...waiting.map((q) => q.y)) + REACH * WAITING_SCALE * c.r;
            const bellTop = Math.min(...working.map((q) => q.y)) - BELL_TOP * c.r;
            expect(bellTop - tentacleBottom).toBeGreaterThanOrEqual(ROW_CLEARANCE * c.r - 1e-6);
            // the waiting bells stay inside the cell
            expect(Math.min(...waiting.map((q) => q.y)) - WAITING_SCALE * c.r).toBeGreaterThanOrEqual(c.y);
          }
          // bells in one row never overlap
          for (const zone of ['waiting', 'working'] as const) {
            for (const p of scene.projects) {
              const row = scene.agents
                .filter((a) => a.project === p.name && (zone === 'waiting' ? a.state === 'waiting' && !a.parked : a.state === 'working'))
                .map((a) => targets.get(a.id)!);
              const rad = (zone === 'waiting' ? WAITING_SCALE : 1) * cells.get(p.name)!.r;
              for (let i = 0; i < row.length; i++) {
                for (let j = i + 1; j < row.length; j++) {
                  expect(Math.hypot(row[i].x - row[j].x, row[i].y - row[j].y)).toBeGreaterThanOrEqual(2 * rad * 0.98);
                }
              }
            }
          }
        }
        expect(pairs).toBeGreaterThan(0);
      });
    }
  }

  it('many resting agents in one project stay under the working row and never cover the anemone (45 agents)', () => {
    const sim = createSimulator({ count: 45, seed: 1, start: START });
    const base = sim.snapshot(START).agents;
    const project = base[0].project;
    // the first 16 agents all belong to one project: 2 waiting, 3 working, the rest resting (some parked)
    const crowd = base.map((a, k): Agent => {
      if (k >= 16) return a;
      a = { ...a, project };
      if (k < 2) return { ...a, state: 'waiting', parked: false, waitingSince: START - 1000, waitingFor: 'Fråga' };
      if (k < 5) return { ...a, state: 'working', parked: false };
      if (k % 3 === 0) return { ...a, state: 'waiting', parked: true, waitingSince: START - 9 * 3_600_000, waitingFor: 'Fråga' };
      return { ...a, state: 'idle', parked: false };
    });
    const scene = createSceneBuilder().build({ at: START, agents: crowd }, false, START);
    const members = scene.agents.filter((a) => a.project === project);
    const resting = members.filter((a) => a.state === 'idle' || a.parked);
    expect(resting.length).toBeGreaterThanOrEqual(5);
    for (const vp of Object.values(VIEWPORTS)) {
      const v = makeViewport(vp.w, vp.h, vp.dpr);
      const { cells, targets } = reefLayout(scene, v);
      const c = cells.get(project)!;
      const working = members.filter((a) => a.state === 'working').map((a) => targets.get(a.id)!);
      const workingBottom = Math.max(...working.map((q) => q.y)) + REACH * c.r;
      for (const a of resting) {
        const q = targets.get(a.id)!;
        expect(q.y - BELL_TOP * RESTING_SCALE * c.r).toBeGreaterThanOrEqual(workingBottom);   // under the working tentacles
        expect(q.y).toBeLessThanOrEqual(c.ay);
        expect(Math.abs(q.x - c.ax)).toBeGreaterThanOrEqual(c.aw * 0.85);                     // beside the anemone, not on it
        expect(q.x).toBeGreaterThanOrEqual(c.x);
        expect(q.x).toBeLessThanOrEqual(c.x + c.w);
      }
    }
  });

  it('anemone sits at (cx, cy + 0.38 ch) with width min(0.14 cw, 0.18 ch, 44 s)', () => {
    const v = makeViewport(1728, 1117, 2);
    const sim = createSimulator({ count: 12, seed: 3, start: START });
    const scene = createSceneBuilder().build(sim.snapshot(START), false, START);
    for (const c of reefLayout(scene, v).cells.values()) {
      expect(c.ax).toBeCloseTo(c.x + c.w / 2);
      expect(c.ay).toBeCloseTo(c.y + c.h / 2 + 0.38 * c.h);
      expect(c.aw).toBeCloseTo(Math.min(c.w * 0.14, c.h * 0.18, 44 * v.s));
    }
  });

  it('leaving agents get no target', () => {
    const sim = createSimulator({ count: 5, seed: 1, start: START });
    const builder = createSceneBuilder();
    const snap = sim.snapshot(START);
    builder.build(snap, false, START);
    const scene = builder.build({ ...snap, agents: snap.agents.slice(0, 3) }, false, START + 100);
    const t = reefTargets(scene, makeViewport(2560, 1440, 2));
    expect([...t.keys()].sort()).toEqual(snap.agents.slice(0, 3).map((a) => a.id).sort());
  });

  it('drops per-agent and per-project state once the scene has dropped a removed agent', () => {
    const theme = createReefTheme();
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
    const projects = theme.trackedProjects().length;
    frame(START + 100, 3);                                // removed: fading out, still drawn
    expect(theme.trackedIds()).toHaveLength(5);
    const scene = frame(START + 100 + FADE_OUT_MS, 3);    // the scene drops them
    expect(scene.agents).toHaveLength(3);
    expect(theme.trackedIds().sort()).toEqual(ids.slice(0, 3).sort());
    expect(theme.trackedProjects().length).toBe(scene.projects.length);
    expect(scene.projects.length).toBeLessThanOrEqual(projects);
    theme.dispose();
    expect(theme.trackedIds()).toEqual([]);
    expect(theme.trackedProjects()).toEqual([]);
  });

  it('shows "Inga agenter igång" with 0 agents and "offline" when offline', () => {
    const theme = createReefTheme();
    theme.init(createTestEnv());
    theme.resize(makeViewport(1728, 1117, 2));
    const empty: Scene = { now: START, offline: false, agents: [], counts: { working: 0, waiting: 0, parked: 0, idle: 0 }, projects: [], usagePanel: true };
    const texts: string[] = [];
    const base = createRecordingContext();
    const g = new Proxy(base, {
      get(t, k) {
        if (k === 'fillText') return (s: string, x: number, y: number) => { texts.push(s); base.fillText(s, x, y); };
        return Reflect.get(t, k);
      },
      set(t, k, val) { return Reflect.set(t, k, val); },
    });
    theme.update(empty, 1 / 30);
    theme.render(g, empty, 0);
    expect(texts).toContain('Inga agenter igång');
    expect(texts).not.toContain('offline');
    texts.length = 0;
    const off = { ...empty, offline: true };
    theme.update(off, 1 / 30);
    theme.render(g, off, 0);
    expect(texts).toContain('offline');
    theme.dispose();
  });
});

describe('reef › obstacles', () => {
  for (const view of Object.keys(VIEWPORTS) as (keyof typeof VIEWPORTS)[]) {
    it(`no visible label covers anemones, project names and jellies (sim 24, ${view})`, () => {
      placed.length = 0;
      driveSim24(createReefTheme, view);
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
