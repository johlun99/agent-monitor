import { describe, it, expect, vi } from 'vitest';
import { runThemeSmoke, createTestEnv } from '../../support/themeSmoke.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { createTerminalTheme } from '../../../src/web/themes/terminal/index.js';
import { hudParts } from '../../../src/web/themes/terminal/hud.js';
import { glitchAt, GLITCH_PERIOD_S, GLITCH_MAX_S } from '../../../src/web/themes/terminal/crt.js';
import {
  capPackets, drawLink, networkSlots, packetCount, packetTravelS, ringGeometry, terminalAreas, type LinkStyle,
} from '../../../src/web/themes/terminal/network.js';
import { formatRate, labelMetrics, newNodeLabel, measureNodeLabel } from '../../../src/web/themes/terminal/labels.js';
import { nodeColor } from '../../../src/web/themes/terminal/style.js';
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


describe('terminal › token packets', () => {
  it('packetCount: 0 → 0, 100 → 1, 1000 → 4, 5000 → 5, 20000 → 7, 50000 → 8 (and never NaN)', () => {
    expect([0, 100, 1000, 5000, 20000, 50000].map(packetCount)).toEqual([0, 1, 4, 5, 7, 8]);
    expect(packetCount(-5)).toBe(0);
    expect(packetCount(Number.NaN)).toBe(0);
    expect(packetCount(1)).toBe(1);
    expect(packetCount(1e9)).toBe(8);
  });

  it('packetTravelS: 3.2 s when slow, shorter when fast, never below 1.1 s', () => {
    expect(packetTravelS(0)).toBeCloseTo(3.2);
    expect(packetTravelS(5000)).toBeCloseTo(1.45);
    expect(packetTravelS(1e6)).toBeCloseTo(1.1);
  });

  it('capPackets: 24 × 8 sums to at most 150 and every value that was > 0 stays at least 1', () => {
    const out = capPackets(Array(24).fill(8));
    expect(out.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(150);
    expect(out.every((n) => n >= 1)).toBe(true);
    const mixed = capPackets([...Array(30).fill(8), ...Array(30).fill(1), 0, 0]);
    expect(mixed.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(150);
    expect(mixed.slice(0, 60).every((n) => n >= 1)).toBe(true);
    expect(mixed.slice(60)).toEqual([0, 0]);
    expect(capPackets([3, 0, 5])).toEqual([3, 0, 5]);   // under the cap: untouched
  });

  it('formatRate: 800/min, 5.1k/min, 12.4k/min', () => {
    expect(formatRate(800)).toBe('800/min');
    expect(formatRate(5100)).toBe('5.1k/min');
    expect(formatRate(12400)).toBe('12.4k/min');
    expect(formatRate(999.6)).toBe('1.0k/min');
  });

  it('the label box is wider with a rate than without', () => {
    const g = createRecordingContext();
    const m = labelMetrics(12);
    const a = newNodeLabel();
    const b = newNodeLabel();
    measureNodeLabel(g, a, 'shop-api', '> Edit app.ts', false, 400, m, '');
    measureNodeLabel(g, b, 'shop-api', '> Edit app.ts', false, 400, m, formatRate(5100));
    expect(b.w).toBeGreaterThan(a.w);
    expect(b.rate).toBe('5.1k/min');
    expect(a.rate).toBe('');
    // a long name gives way to the rate, so the label never grows past its allowed width
    const c = newNodeLabel();
    measureNodeLabel(g, c, 'a-very-long-project-name-indeed-yes', '', false, 150, m, formatRate(5100));
    expect(c.w).toBeLessThanOrEqual(150 + 2 * m.padX + 2 * m.gap + 1);
  });

  describe('rendered', () => {
    const v = makeViewport(2560, 1440, 2);
    const AGENT_STYLE = (hue: number) => nodeColor('working', hue, 0.9, 10);

    interface Rect2 { x: number; y: number; w: number; h: number; style: string; alpha: number }
    /** A recording context that also keeps fillRect (with the fill style and alpha at the time) and fillText. */
    function rectSpy() {
      const base = createRecordingContext();
      const rects: Rect2[] = [];
      const texts: string[] = [];
      const g = new Proxy(base, {
        get(t, k) {
          if (k === 'fillRect') {
            return (x: number, y: number, w: number, h: number) => {
              rects.push({ x, y, w, h, style: typeof base.fillStyle === 'string' ? base.fillStyle : '', alpha: Number(base.globalAlpha) });
              base.fillRect(x, y, w, h);
            };
          }
          if (k === 'fillText') return (s: string, x: number, y: number) => { texts.push(s); base.fillText(s, x, y); };
          return Reflect.get(t, k);
        },
        set(t, k, val) { return Reflect.set(t, k, val); },
      });
      return { g, base, rects, texts };
    }

    /** One agent on the network; `patch` sets state, process and rate. */
    function setup(patch: Partial<Scene['agents'][number]>) {
      const theme = createTerminalTheme();
      theme.init(createTestEnv());
      theme.resize(v);
      const sim = createSimulator({ count: 1, seed: 1, start: START });
      const builder = createSceneBuilder();
      const mk = (now: number, p: Partial<Scene['agents'][number]>): Scene => {
        const scene = builder.build(sim.snapshot(now), false, now);
        Object.assign(scene.agents[0], { parked: false, hasProcess: true, state: 'working', tokensPerMin: undefined, ...p });
        return scene;
      };
      return { theme, mk, scene: mk(START, patch) };
    }

    /** Steps the theme `seconds` in 1/30 s frames (rendering each), returns the last frame's rects. */
    function run(h: ReturnType<typeof setup>, from: number, seconds: number, p: Partial<Scene['agents'][number]>) {
      let spy = rectSpy();
      const n = Math.round(seconds * 30);
      for (let i = 1; i <= n; i++) {
        const t = from + i / 30;
        const scene = h.mk(START + Math.round(t * 1000), p);
        spy = rectSpy();
        h.theme.update(scene, 1 / 30);
        h.theme.render(spy.g, scene, t);
        expect(spy.base.nanCount).toBe(0);
      }
      return { spy, scene: h.mk(START + Math.round((from + seconds) * 1000), p), end: from + seconds };
    }

    const hubOf = () => ringGeometry(v, 1);

    it('a working agent with 5000 tokens/min gets packets in its colour between node and hub, moving towards the hub', () => {
      const h = setup({ tokensPerMin: 5000 });
      const slot = networkSlots(h.scene, v).get(h.scene.agents[0].id)!;
      const hub = hubOf().center;
      const hue = h.scene.agents[0].hue;
      const a = run(h, 0, 2, { tokensPerMin: 5000 });
      const b = run(h, a.end, 0.1, { tokensPerMin: 5000 });
      const core = (rects: Rect2[]) => {
        const same = rects.filter((r) => r.style === AGENT_STYLE(hue) && r.w > 0);
        const min = Math.min(...same.map((r) => r.w));
        return same.filter((r) => Math.abs(r.w - min) < 1e-6 && r.alpha > 0.01);
      };
      const p0 = core(a.spy.rects);
      const p1 = core(b.spy.rects);
      expect(p0.length).toBeGreaterThanOrEqual(5);
      const len = Math.hypot(slot.x - hub.x, slot.y - hub.y);
      const dist = (r: Rect2) => Math.hypot(r.x + r.w / 2 - hub.x, r.y + r.h / 2 - hub.y);
      for (const r of p0) {
        // on the link: between the hub and the node, and on the straight line
        expect(dist(r)).toBeLessThan(len);
        const cross = Math.abs((slot.x - hub.x) * (r.y + r.h / 2 - hub.y) - (slot.y - hub.y) * (r.x + r.w / 2 - hub.x)) / len;
        expect(cross).toBeLessThan(1);
      }
      // every packet that did not just wrap round has moved closer to the hub in 0.1 s, by well under the link length
      const settled = p0.filter((r) => dist(r) > len * 0.3);
      expect(settled.length).toBeGreaterThan(0);
      for (const r of settled) {
        const nxt = p1.filter((q) => dist(q) < dist(r) && dist(r) - dist(q) < len * 0.15);
        expect(nxt.length).toBeGreaterThan(0);
      }
    });

    it('a working agent without tokensPerMin keeps the two decorative packets, flowing outwards', () => {
      const h = setup({});
      const hub = hubOf().center;
      const hue = h.scene.agents[0].hue;
      const a = run(h, 0, 2, {});
      const b = run(h, a.end, 0.1, {});
      const pk = (rects: Rect2[]) => rects.filter((r) => r.style === AGENT_STYLE(hue) && r.w > 0 && r.alpha > 0.01);
      const p0 = pk(a.spy.rects);
      const p1 = pk(b.spy.rects);
      expect(p0).toHaveLength(2);
      expect(p1).toHaveLength(2);
      const dist = (r: Rect2) => Math.hypot(r.x + r.w / 2 - hub.x, r.y + r.h / 2 - hub.y);
      const moved = p0.filter((r) => p1.some((q) => dist(q) > dist(r) && dist(q) - dist(r) < 40));
      expect(moved.length).toBeGreaterThanOrEqual(1);
    });

    it('drawLink without a packet level draws exactly the old two outbound packets', () => {
      const s = rectSpy();
      const st: LinkStyle = { look: 'working', hue: 140, alpha: 1, t: 0.5, phase: 0, sinceTool: Infinity };
      drawLink(s.g, { x: 0, y: 0 }, 10, 200, 0, 4, st, [2, 3], 1);
      // x0 = 16, x1 = 193.6, ps = 2; u = 0.16 and 0.66 along the link; alpha = sin(u π)
      expect(s.rects.map((r) => [r.x + 1, r.w, r.h])).toEqual([
        [16 + 177.6 * 0.16, 2, 2],
        [16 + 177.6 * 0.66, 2, 2],
      ].map(([x, w, h]) => [expect.closeTo(x, 6), w, h]));
      expect(s.rects.map((r) => r.alpha)).toEqual([expect.closeTo(Math.sin(0.16 * Math.PI), 6), expect.closeTo(Math.sin(0.66 * Math.PI), 6)]);
    });

    it('a waiting agent has no packets after the fade, and the old ones fade rather than vanish', () => {
      const h = setup({ tokensPerMin: 5000 });
      const hue = h.scene.agents[0].hue;
      const w1 = run(h, 0, 2, { tokensPerMin: 5000 });
      const waiting = {
        state: 'waiting' as const, prevState: 'working' as const, stateChangedAt: START + 2000, tokensPerMin: 5000,
        waitingFor: 'ok?', waitingSince: START,
      };
      const soon = run(h, w1.end, 0.1, waiting);
      const hasPackets = (rects: Rect2[]) => rects.some((r) => r.style === AGENT_STYLE(hue) && r.w > 0 && r.alpha > 0.01);
      expect(hasPackets(w1.spy.rects)).toBe(true);
      expect(hasPackets(soon.spy.rects)).toBe(true);   // still fading out
      const later = run(h, soon.end, 0.9, waiting);
      expect(hasPackets(later.spy.rects)).toBe(false);
    });

    it('no packets without a process or with a rate of 0, even when working', () => {
      const hue = (h: ReturnType<typeof setup>) => h.scene.agents[0].hue;
      for (const p of [{ tokensPerMin: 5000, hasProcess: false }, { tokensPerMin: 0 }]) {
        const h = setup(p);
        const r = run(h, 0, 2, p);
        const same = r.spy.rects.filter((q) => q.style === AGENT_STYLE(hue(h)) && q.w > 0 && q.alpha > 0.01);
        expect(same, JSON.stringify(p)).toEqual([]);
      }
    });

    it('idle and parked agents get no packets', () => {
      for (const p of [{ state: 'idle' as const, tokensPerMin: 5000 }, { state: 'waiting' as const, parked: true, tokensPerMin: 5000 }]) {
        const h = setup(p);
        const r = run(h, 0, 1.5, p);
        const same = r.spy.rects.filter((q) => q.style === AGENT_STYLE(h.scene.agents[0].hue) && q.w > 0 && q.alpha > 0.01);
        expect(same, JSON.stringify(p)).toEqual([]);
      }
    });

    it('draws at most 150 packet cores over 24 working agents at 50000 tokens/min', () => {
      const theme = createTerminalTheme();
      theme.init(createTestEnv());
      theme.resize(v);
      const sim = createSimulator({ count: 24, seed: 3, start: START });
      const builder = createSceneBuilder();
      let worst = 0;
      let spy = rectSpy();
      for (let i = 0; i < 120; i++) {
        const now = START + i * 33;
        const scene = builder.build(sim.snapshot(now), false, now);
        for (const a of scene.agents) Object.assign(a, { state: 'working', parked: false, hasProcess: true, tokensPerMin: 50000, subagents: [] });
        spy = rectSpy();
        theme.update(scene, 1 / 30);
        theme.render(spy.g, scene, i / 30);
        const hues = new Set(scene.agents.map((a) => AGENT_STYLE(a.hue)));
        const same = spy.rects.filter((r) => hues.has(r.style) && r.w > 0 && r.alpha > 0.01);
        const min = Math.min(...same.map((r) => r.w));
        const cores = same.filter((r) => Math.abs(r.w - min) < 1e-6);
        worst = Math.max(worst, cores.length);
        expect(spy.base.nanCount).toBe(0);
      }
      expect(worst).toBeGreaterThan(24);
      expect(worst).toBeLessThanOrEqual(150);
    });

    it('shows the rate right-aligned on working labels with a rate, not on waiting ones', () => {
      const h = setup({ tokensPerMin: 5100 });
      const a = run(h, 0, 1, { tokensPerMin: 5100 });
      expect(a.spy.texts).toContain('5.1k/min');
      const b = setup({ state: 'waiting', tokensPerMin: 5100, waitingFor: 'ok?', waitingSince: START });
      const r = run(b, 0, 1, { state: 'waiting', tokensPerMin: 5100, waitingFor: 'ok?', waitingSince: START });
      expect(r.spy.texts.some((s) => s.includes('/min'))).toBe(false);
      const c = setup({});
      expect(run(c, 0, 1, {}).spy.texts.some((s) => s.includes('/min'))).toBe(false);
    });
  });
});
