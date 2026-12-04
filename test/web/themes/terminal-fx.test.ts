import { describe, it, expect } from 'vitest';
import { createTestEnv } from '../../support/themeSmoke.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { createCrt, glitchAt } from '../../../src/web/themes/terminal/crt.js';
import { createLogPanel } from '../../../src/web/themes/terminal/logpanel.js';
import { createTerminalTheme } from '../../../src/web/themes/terminal/index.js';
import { terminalAreas } from '../../../src/web/themes/terminal/network.js';
import type { LogLine } from '../../../src/web/themes/terminal/activityLog.js';
import { createSimulator } from '../../../src/web/simulator.js';
import { createSceneBuilder } from '../../../src/web/scene.js';
import { makeViewport } from '../../../src/web/layout/viewport.js';
import type { Rect } from '../../../src/web/layout/geom.js';
import type { Scene, SceneAgent } from '../../../src/web/themes/theme.js';

const START = 1_700_000_000_000;

/** A recording context that also keeps drawImage and fillText calls. */
function spyContext() {
  const base = createRecordingContext();
  const images: unknown[][] = [];
  const texts: { s: string; x: number; y: number }[] = [];
  const g = new Proxy(base, {
    get(t, k) {
      if (k === 'drawImage') return (...a: unknown[]) => { images.push(a); (base.drawImage as (...x: unknown[]) => void)(...a); };
      if (k === 'fillText') return (s: string, x: number, y: number) => { texts.push({ s, x, y }); base.fillText(s, x, y); };
      return Reflect.get(t, k);
    },
    set(t, k, v) { return Reflect.set(t, k, v); },
  });
  return { g, images, texts };
}

/** First time (s) the glitch is active. */
function firstGlitch(h: number): number {
  for (let i = 0; i < 600_000; i++) if (glitchAt(i / 1000, h).active) return i / 1000;
  throw new Error('no glitch in 10 min');
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The band a self-copy drawImage writes to, back in CSS px. */
function bandOf(args: unknown[], dpr: number): Rect {
  const [, , , , , dx, dy, dw, dh] = args as number[];
  return { x: dx / dpr, y: dy / dpr, w: dw / dpr, h: dh / dpr };
}

describe('terminal glitch', () => {
  const v = makeViewport(2560, 1440, 2);
  const region = terminalAreas(v).net;
  const setup = () => {
    const crt = createCrt(createTestEnv());
    crt.resize(v, { x: region.x + region.w / 2, y: region.y + region.h / 2 });
    return crt;
  };

  it('stays inside the region it is given (never the HUD or the log panel)', () => {
    const t = firstGlitch(region.h);
    const s = spyContext();
    setup().drawGlitch(s.g, t, region, () => []);
    const self = s.images.filter((a) => a[0] === s.g.canvas);
    expect(self).toHaveLength(1);
    const src = self[0] as number[];
    expect(src[1] / v.dpr).toBeGreaterThanOrEqual(region.x);
    expect((src[1] + src[3]) / v.dpr).toBeLessThanOrEqual(region.x + region.w + 1e-6);
    const band = bandOf(self[0], v.dpr);
    expect(band.y).toBeGreaterThanOrEqual(region.y);
    expect(band.y + band.h).toBeLessThanOrEqual(region.y + region.h + 1e-6);
  });

  it('moves the band past a protected rect it would cross', () => {
    const t = firstGlitch(region.h);
    const gl = glitchAt(t, region.h);
    const y = region.y + gl.y;
    const guard: Rect = { x: region.x + 100, y: y - 20, w: 300, h: gl.h + 40 };
    const s = spyContext();
    setup().drawGlitch(s.g, t, region, () => [guard]);
    for (const a of s.images.filter((x) => x[0] === s.g.canvas)) expect(overlaps(bandOf(a, v.dpr), guard)).toBe(false);
  });

  it('is skipped when no clear spot is left', () => {
    const t = firstGlitch(region.h);
    const s = spyContext();
    setup().drawGlitch(s.g, t, region, () => [region]);
    expect(s.images.filter((a) => a[0] === s.g.canvas)).toHaveLength(0);
  });

  it('in the theme, never touches the HUD, the log panel or a waiting node', () => {
    const theme = createTerminalTheme();
    theme.init(createTestEnv());
    theme.resize(v);
    const sim = createSimulator({ count: 24, seed: 1, start: START });
    const builder = createSceneBuilder();
    const { log, hudH } = terminalAreas(v);
    let checked = 0;
    // run long enough to pass several glitch windows; check every self-copy
    for (let i = 0; i < 30 * 40; i++) {
      const now = START + Math.round((i * 1000) / 30);
      const scene = builder.build(sim.snapshot(now), false, now);
      const s = spyContext();
      theme.update(scene, 1 / 30);
      theme.render(s.g, scene, i / 30);
      for (const a of s.images.filter((x) => x[0] === s.g.canvas)) {
        const band = bandOf(a, v.dpr);
        expect(band.y).toBeGreaterThanOrEqual(hudH);
        expect(overlaps({ ...band, w: band.w - 1e-6 }, log)).toBe(false);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
    theme.dispose();
  });
});

const line = (i: number, verb: string, kind: LogLine['kind'] = 'tool'): LogLine =>
  ({ at: START + i * 1000, agentId: `a${i}`, name: `agent-${i}`, hue: 200, kind, verb, target: `target-${i}` });

function parkedAgent(id: string): SceneAgent {
  return {
    id, source: 'claude-code', name: `parked-${id}`, project: 'p', cwd: '/x', kind: 'interactive', state: 'waiting',
    waitingFor: 'Fråga?', waitingSince: START - 9 * 3_600_000, parked: true, hasProcess: true, subagents: [],
    startedAt: START, lastActivityAt: START, hue: 200, appearedAt: START, stateChangedAt: START,
  };
}
const sceneOf = (agents: SceneAgent[]): Scene =>
  ({ now: START, offline: false, agents, counts: { working: 0, waiting: 0, parked: 0, idle: 0 }, projects: [], usagePanel: true });

describe('terminal log panel', () => {
  const v = makeViewport(2560, 1440, 2);
  const area = terminalAreas(v).log;

  it('keeps the target column aligned whatever the verb length', () => {
    const panel = createLogPanel();
    const lines = [line(1, 'Read'), line(2, 'Asana · get_task'), line(3, 'WebSearch'), line(4, 'WAIT', 'wait')];
    const s = spyContext();
    panel.draw(s.g, area, lines, v, 0);
    const xs = lines.map((l) => s.texts.find((t) => t.s.startsWith('target-') && t.s === l.target)?.x);
    expect(xs.every((x) => x !== undefined)).toBe(true);
    expect(new Set(xs).size).toBe(1);
    const verb = s.texts.find((t) => t.s.startsWith('Asana'))!.s;
    expect(verb.trim().endsWith('…')).toBe(true);
  });

  it('does not jump when the PARKED box opens', () => {
    const panel = createLogPanel();
    const lines = Array.from({ length: 150 }, (_, i) => line(i, 'Read'));
    const yOf = (texts: { s: string; y: number }[], name: string) => texts.find((t) => t.s.trim() === name)?.y;
    const watch = lines[lines.length - 5].name;
    let t = 0;
    let prev: number | undefined;
    const s0 = spyContext();
    panel.update(sceneOf([]), 1 / 30);
    panel.draw(s0.g, area, lines, v, t);
    prev = yOf(s0.texts, watch);
    expect(prev).toBeDefined();
    const parked = sceneOf([parkedAgent('p1'), parkedAgent('p2'), parkedAgent('p3')]);
    const lh = (area.w / 48) * 1.5;
    let prevBox: number | undefined;
    let moved = 0;
    for (let i = 0; i < 90; i++) {
      t += 1 / 30;
      const s = spyContext();
      panel.update(parked, 1 / 30);
      panel.draw(s.g, area, lines, v, t);
      const y = yOf(s.texts, watch)!;
      const box = s.texts.find((x) => x.s.startsWith('PARKED ('))?.y;
      // the list slides with the box's top edge (no row jump), never a whole row in one frame
      expect(Math.abs(y - prev!)).toBeLessThan(lh * 0.75);
      if (box !== undefined && prevBox !== undefined) expect(Math.abs((y - prev!) - (box - prevBox))).toBeLessThan(0.5);
      moved += prev! - y;
      prev = y;
      prevBox = box;
    }
    expect(moved).toBeGreaterThan(lh * 2);   // it did make room for the box
  });

  it('drops PARKED rows once their agents are gone', () => {
    const panel = createLogPanel();
    panel.update(sceneOf([parkedAgent('p1'), parkedAgent('p2')]), 1 / 30);
    expect(panel.parkedIds().sort()).toEqual(['p1', 'p2']);
    for (let i = 0; i < 90; i++) panel.update(sceneOf([parkedAgent('p2')]), 1 / 30);
    expect(panel.parkedIds()).toEqual(['p2']);
    for (let i = 0; i < 90; i++) panel.update(sceneOf([]), 1 / 30);
    expect(panel.parkedIds()).toEqual([]);
  });

  describe('WAIT rows are amber only while their agent is fresh waiting', () => {
    const FULL_AMBER = /^hsla?\(38 100%/;
    const agentIn = (state: SceneAgent['state'], parked = false): SceneAgent => ({
      ...parkedAgent('w'), name: 'agent-w', state, parked, waitingSince: parked ? START - 9 * 3_600_000 : START - 60_000,
    });
    const wait = (i: number): LogLine => ({ at: START + i * 1000, agentId: 'w', name: 'agent-w', hue: 200, kind: 'wait', verb: 'WAIT', target: `fråga ${i}` });

    /** Colours used to draw each text of the row(s) (fillText) and the row highlight (fillRect), after the fresh flash. */
    function drawn(scene: Scene, lines: LogLine[]) {
      const panel = createLogPanel();
      const base = createRecordingContext();
      const fills: { s: string; style: string }[] = [];
      const g = new Proxy(base, {
        get(t, k) {
          if (k === 'fillText') return (s: string, x: number, y: number) => { fills.push({ s, style: String(base.fillStyle) }); base.fillText(s, x, y); };
          if (k === 'fillRect') return (...a: number[]) => { fills.push({ s: '<rect>', style: String(base.fillStyle) }); (base.fillRect as (...x: number[]) => void)(...a); };
          return Reflect.get(t, k);
        },
        set(t, k, v) { return Reflect.set(t, k, v); },
      });
      panel.update(scene, 1 / 30);
      panel.draw(g, area, lines, v, 0);
      return fills;
    }

    it('fresh waiting: the row is amber', () => {
      const f = drawn(sceneOf([agentIn('waiting')]), [line(1, 'Read'), wait(2)]);
      expect(f.filter((x) => x.s.includes('fråga 2') || x.s.trim() === 'WAIT').every((x) => FULL_AMBER.test(x.style))).toBe(true);
    });

    it.each([
      ['answered (working again)', () => [agentIn('working')]],
      ['parked', () => [agentIn('waiting', true)]],
      ['gone', () => []],
    ] as [string, () => SceneAgent[]][])('%s: no full amber anywhere in the log', (_l, agents) => {
      const f = drawn(sceneOf(agents()), [line(1, 'Read'), wait(2)]);
      expect(f.some((x) => x.s.includes('fråga 2'))).toBe(true);
      expect(f.filter((x) => FULL_AMBER.test(x.style))).toEqual([]);
    });

    it('only the latest WAIT row of a waiting agent is amber', () => {
      const f = drawn(sceneOf([agentIn('waiting')]), [wait(1), line(2, 'Read'), wait(3)]);
      expect(FULL_AMBER.test(f.find((x) => x.s.includes('fråga 3'))!.style)).toBe(true);
      expect(FULL_AMBER.test(f.find((x) => x.s.includes('fråga 1'))!.style)).toBe(false);
    });
  });
});
