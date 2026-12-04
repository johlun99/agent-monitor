import { describe, it, expect } from 'vitest';
import { terminalAreas } from '../../../src/web/themes/terminal/network.js';
import { makeViewport, VIEWPORTS } from '../../../src/web/layout/viewport.js';
import {
  createUsagePanel, formatClock, formatIn, formatProjection, formatResetWeek, formatTokens, meterColor, niceCeil,
} from '../../../src/web/themes/terminal/usagePanel.js';
import { createTerminalTheme } from '../../../src/web/themes/terminal/index.js';
import { phosphor } from '../../../src/web/themes/terminal/style.js';
import { createSimulator } from '../../../src/web/simulator.js';
import { createSceneBuilder } from '../../../src/web/scene.js';
import type { Rect } from '../../../src/web/layout/geom.js';
import type { Usage } from '../../../src/shared/model.js';
import type { Scene } from '../../../src/web/themes/theme.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { createTestEnv } from '../../support/themeSmoke.js';

const START = 1_700_000_000_000;
const MIN = 60_000;
const at = (h: number, m: number, day = 3) => new Date(2026, 11, day, h, m).getTime();   // local time, 2026-12-03 is a Thursday
const RED = 'hsl(352 100% 64%)';

/** A recording context that keeps every fillText string and every fillStyle / strokeStyle value. */
function spyContext() {
  const base = createRecordingContext();
  const texts: string[] = [];
  const styles: string[] = [];
  const g = new Proxy(base, {
    get(t, k) {
      if (k === 'fillText') return (s: string, x: number, y: number) => { texts.push(s); base.fillText(s, x, y); };
      return Reflect.get(t, k);
    },
    set(t, k, v) {
      if (k === 'fillStyle' || k === 'strokeStyle') styles.push(String(v));
      return Reflect.set(t, k, v);
    },
  });
  return { g, texts, styles };
}

const isAmber = (s: string) => /hsla?\(\s*38[\s,]/.test(s) || s.includes('38 100% 62%');

function simScene(count: number, seed: number, now = START + 5 * MIN): Scene {
  const sim = createSimulator({ count, seed, start: START });
  sim.snapshot(START);
  return createSceneBuilder().build(sim.snapshot(now), false, now, true);
}

const inside = (r: Rect, w: number, h: number) => r.x >= 0 && r.y >= 0 && r.x + r.w <= w + 1e-6 && r.y + r.h <= h + 1e-6;
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('terminal usage formatting', () => {
  it('formatClock gives HH:MM in local time', () => {
    expect(formatClock(at(9, 5))).toBe('09:05');
    expect(formatClock(at(13, 25))).toBe('13:25');
  });

  it('formatIn gives hours and minutes, or just minutes', () => {
    expect(formatIn(72 * MIN)).toBe('om 1 h 12 min');
    expect(formatIn(35 * MIN)).toBe('om 35 min');
    expect(formatIn(120 * MIN)).toBe('om 2 h');
    expect(formatIn(-5 * MIN)).toBe('om 0 min');
  });

  it('formatResetWeek gives the Swedish weekday and the time', () => {
    expect(formatResetWeek(at(9, 0))).toBe('tor 09:00');
    expect(formatResetWeek(at(18, 30, 7))).toBe('mån 18:30');
    expect(formatResetWeek(at(0, 0, 6))).toBe('sön 00:00');
  });

  it('formatProjection: a warning before the reset, a calm line otherwise, nothing without a projection', () => {
    const session = { pct: 64, resetsAt: at(14, 0) };
    const now = at(12, 48);
    expect(formatProjection({ ratePerHour: 31, hitsAt: at(13, 25), beforeReset: true }, session, now))
      .toBe('▲ +31 %/h → 100 % kl 13:25, 35 min före reset');
    expect(formatProjection({ ratePerHour: 31, hitsAt: at(13, 25), beforeReset: false }, session, now))
      .toBe('+31 %/h · räcker till reset');
    expect(formatProjection({ ratePerHour: 12, beforeReset: false }, session, now)).toBe('+12 %/h · räcker till reset');
    expect(formatProjection(undefined, session, now)).toBeUndefined();
  });

  it('formatTokens: plain under 1000, then k with one decimal', () => {
    expect(formatTokens(850)).toBe('850');
    expect(formatTokens(5100)).toBe('5.1k');
    expect(formatTokens(12_430)).toBe('12.4k');
  });

  it('niceCeil rounds the chart scale up to a round number close above', () => {
    expect(niceCeil(3900)).toBe(4000);
    expect(niceCeil(4100)).toBe(5000);
    expect(niceCeil(1100)).toBe(1200);
    expect(niceCeil(8000)).toBe(8000);
    expect(niceCeil(0)).toBe(1);
  });

  it('meterColor: phosphor under 70, white 70–90, red above 90', () => {
    expect(meterColor(69)).toBe(phosphor(1));
    expect(meterColor(70)).toBe('rgba(235,255,245,1)');
    expect(meterColor(90)).toBe('rgba(235,255,245,1)');
    expect(meterColor(91)).toBe(RED);
  });
});

describe('terminal usage layout', () => {
  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    it(`usage and log do not overlap and stay inside the view at usageShare 1 (${name})`, () => {
      const v = makeViewport(vp.w, vp.h, vp.dpr);
      const a = terminalAreas(v, 1);
      expect(a.usage).toBeDefined();
      const u = a.usage!;
      expect(u.w).toBeGreaterThan(0);
      expect(u.h).toBeGreaterThan(0);
      expect(inside(a.log, v.w, v.h)).toBe(true);
      expect(inside(u, v.w, v.h)).toBe(true);
      expect(overlaps(a.log, u)).toBe(false);
      expect(overlaps(a.net, u)).toBe(false);
      // the log keeps 40 % of its column
      const full = terminalAreas(v, 0).log;
      expect(a.log.h).toBeLessThan(full.h * 0.41);
      expect(a.net).toEqual(terminalAreas(v, 0).net);
      if (v.orientation === 'portrait') expect(u.w).toBeCloseTo(full.w);
    });
  }


  it('usageShare 0 gives the same rects as before the usage panel', () => {
    const out: Record<string, unknown> = {};
    for (const [name, vp] of Object.entries(VIEWPORTS)) out[name] = terminalAreas(makeViewport(vp.w, vp.h, vp.dpr), 0);
    expect(out).toMatchInlineSnapshot(`
      {
        "dell": {
          "hudH": 52,
          "log": {
            "h": 1027.2,
            "w": 1376,
            "x": 32,
            "y": 1500.8,
          },
          "net": {
            "h": 1432.8,
            "w": 1440,
            "x": 0,
            "y": 52,
          },
          "pad": 32,
        },
        "macbook": {
          "hudH": 40.336111111111116,
          "log": {
            "h": 1051.8416666666665,
            "w": 653.9666666666667,
            "x": 1049.211111111111,
            "y": 40.336111111111116,
          },
          "net": {
            "h": 1076.6638888888888,
            "w": 1036.8,
            "x": 0,
            "y": 40.336111111111116,
          },
          "pad": 24.822222222222223,
        },
        "studio": {
          "hudH": 52,
          "log": {
            "h": 1356,
            "w": 976,
            "x": 1552,
            "y": 52,
          },
          "net": {
            "h": 1388,
            "w": 1536,
            "x": 0,
            "y": 52,
          },
          "pad": 32,
        },
      }
    `);
  });
});

/** A usage with limits, burn and top for a scene's agents. */
function usageFor(scene: Scene, o: Partial<Usage['limits'] & object> = {}, withLimits = true): Usage {
  const now = scene.now;
  const buckets = Array.from({ length: 60 }, (_, i) => ({
    at: now - (59 - i) * 5 * MIN,
    byProject: { 'nordic-shop': 2000 + i * 40, 'studio-web': 900, 'dev-env': 300 + (i % 7) * 50, 'summer-site': 150, 'shop-api': 80, 'fitness-store': 60 },
  }));
  const ids = scene.agents.map((a) => a.id);
  return {
    limits: withLimits ? {
      session: { pct: 64, resetsAt: now + 72 * MIN },
      week: { pct: 18, resetsAt: now + 3 * 24 * 60 * MIN, evenPacePct: 57 },
      updatedAt: now - 2 * MIN, stale: false,
      projection: { ratePerHour: 31, hitsAt: now + 37 * MIN, beforeReset: true },
      ...o,
    } : undefined,
    burn: { bucketMs: 5 * MIN, buckets, nowPerMin: 12_400 },
    top: [
      { agentId: ids[0], tokensPerMin: 5100 },
      { agentId: ids[1], tokensPerMin: 0 },
      { agentId: ids[2], tokensPerMin: 2200 },
    ],
  };
}

describe('terminal usage panel', () => {
  const states: [string, (s: Scene) => Usage | undefined][] = [
    ['with limits', (s) => usageFor(s)],
    ['without limits', (s) => usageFor(s, {}, false)],
    ['stale', (s) => usageFor(s, { stale: true })],
    ['after reset', (s) => usageFor(s, { projection: { ratePerHour: 12, beforeReset: false } })],
    ['no usage at all', () => undefined],
    ['empty burn', (s) => ({ burn: { bucketMs: 5 * MIN, buckets: [], nowPerMin: 0 }, top: [], limits: usageFor(s).limits })],
  ];
  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    for (const [state, mk] of states) {
      it(`draws without NaN or amber (${name}, ${state})`, () => {
        const v = makeViewport(vp.w, vp.h, vp.dpr);
        const scene = simScene(9, 7);
        const usage = mk(scene);
        const p = createUsagePanel();
        p.update(scene);
        const { g, texts, styles } = spyContext();
        const area = terminalAreas(v, 1).usage!;
        for (const alpha of [0.3, 1]) p.draw(g, area, usage, v, scene.now, alpha);
        expect(g.nanCount).toBe(0);
        expect(styles.filter(isAmber)).toEqual([]);
        expect(texts.some((t) => t.includes('NaN') || t.includes('undefined'))).toBe(false);
        expect(texts).toContain('$ claude usage --watch');
        expect(texts.some((t) => t.startsWith('TOKENS/MIN · senaste 5 h'))).toBe(true);
        if (state === 'without limits' || state === 'no usage at all') {
          expect(texts).toContain('Ingen usage-data än');
          expect(texts).toContain('Lägg till statusraden: npm run statusline');
        } else {
          expect(texts).not.toContain('Ingen usage-data än');
        }
      });
    }
  }

  it('shows the exact texts for a session that runs out before the reset', () => {
    const v = makeViewport(2560, 1440, 2);
    const scene = simScene(9, 7);
    const usage = usageFor(scene);
    const p = createUsagePanel();
    p.update(scene);
    const { g, texts, styles } = spyContext();
    p.draw(g, terminalAreas(v, 1).usage!, usage, v, scene.now, 1);
    const all = texts.join('\n');
    expect(texts).toContain('SESSION');
    expect(texts).toContain('WEEK');
    expect(texts).toContain(`uppdaterad ${formatClock(scene.now - 2 * MIN)}`);
    expect(all).toContain(`reset ${formatClock(scene.now + 72 * MIN)} · om 1 h 12 min`);
    expect(all).toContain(`▲ +31 %/h → 100 % kl ${formatClock(scene.now + 37 * MIN)}, 35 min före reset`);
    expect(all).toContain(`reset ${formatResetWeek(scene.now + 3 * 24 * 60 * MIN)} · jämn takt: 57 % · du ligger under`);
    expect(all).toContain('nu 12.4k');
    expect(styles).toContain(RED);
  });

  it('"just nu" lists only agents burning tokens, by name', () => {
    const v = makeViewport(2560, 1440, 2);
    const scene = simScene(9, 7);
    const usage = usageFor(scene);
    const p = createUsagePanel();
    p.update(scene);
    const { g, texts } = spyContext();
    p.draw(g, terminalAreas(v, 1).usage!, usage, v, scene.now, 1);
    const [a0, a1, a2] = scene.agents;
    expect(texts).toContain('just nu:');
    expect(texts).toContain(`${a0.name} 5.1k`);
    expect(texts).toContain(`${a2.name} 2.2k`);
    expect(texts).not.toContain(`${a1.name} 0`);   // live, but no burn right now
  });

  it('a stale reading dims the meters and shows no projection; the week says "över" above even pace', () => {
    const v = makeViewport(2560, 1440, 2);
    const scene = simScene(9, 7);
    const p = createUsagePanel();
    p.update(scene);
    const stale = spyContext();
    p.draw(stale.g, terminalAreas(v, 1).usage!, usageFor(scene, { stale: true, week: { pct: 70, resetsAt: scene.now + 3 * 24 * 60 * MIN, evenPacePct: 57 } }), v, scene.now, 1);
    const all = stale.texts.join('\n');
    expect(all).not.toContain('▲');
    expect(all).not.toContain('räcker till reset');
    expect(all).toContain('jämn takt: 57 % · du ligger över');
    expect(stale.styles).not.toContain(RED);
  });

  it('a calm projection is not red', () => {
    const v = makeViewport(2560, 1440, 2);
    const scene = simScene(9, 7);
    const p = createUsagePanel();
    p.update(scene);
    const { g, texts, styles } = spyContext();
    p.draw(g, terminalAreas(v, 1).usage!, usageFor(scene, { projection: { ratePerHour: 12, beforeReset: false } }), v, scene.now, 1);
    expect(texts.join('\n')).toContain('+12 %/h · räcker till reset');
    expect(styles).not.toContain(RED);
  });
});

describe('terminal U toggle', () => {
  function drive(theme: ReturnType<typeof createTerminalTheme>, panel: boolean, seconds: number) {
    const scene = simScene(5, 7);
    scene.usagePanel = panel;
    const g = createRecordingContext();
    for (let i = 0; i < seconds * 30; i++) {
      theme.update(scene, 1 / 30);
      theme.render(g, scene, i / 30);
    }
    expect(g.nanCount).toBe(0);
  }

  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    it(`hiding the panel eases usageShare to 0 and gives the log its full height (${name})`, () => {
      const v = makeViewport(vp.w, vp.h, vp.dpr);
      const theme = createTerminalTheme();
      theme.init(createTestEnv());
      theme.resize(v);
      drive(theme, true, 0.2);
      expect(theme.usageShare()).toBe(1);   // the first frame shows the saved state at once
      drive(theme, false, 0.2);
      expect(theme.usageShare()).toBeGreaterThan(0);
      expect(theme.usageShare()).toBeLessThan(1);
      drive(theme, false, 0.5);
      expect(theme.usageShare()).toBe(0);
      expect(theme.areas().log).toEqual(terminalAreas(v, 0).log);
      expect(theme.areas().usage).toBeUndefined();
      drive(theme, true, 0.5);
      expect(theme.usageShare()).toBe(1);
      expect(theme.areas().usage).toEqual(terminalAreas(v, 1).usage);
    });
  }
});

describe('terminal usage panel during the U transition', () => {
  /** Records fillText (text, x, y) and the rect set as the clip (the rect path right before clip()). */
  function layoutSpy() {
    const base = createRecordingContext();
    const texts: string[] = [];
    const clips: number[][] = [];
    let lastRect: number[] = [];
    const g = new Proxy(base, {
      get(t, k) {
        if (k === 'fillText') return (s: string, x: number, y: number) => { texts.push(`${s}@${x.toFixed(2)},${y.toFixed(2)}`); base.fillText(s, x, y); };
        if (k === 'rect') return (...a: number[]) => { lastRect = a; (base.rect as (...b: number[]) => void)(...a); };
        if (k === 'clip') return () => { clips.push(lastRect); base.clip(); };
        return Reflect.get(t, k);
      },
      set(t, k, v) { return Reflect.set(t, k, v); },
    });
    return { g, texts, clips };
  }

  for (const [name, vp] of Object.entries(VIEWPORTS)) {
    it(`content is laid out against the open panel and only clipped while it opens (${name})`, () => {
      const v = makeViewport(vp.w, vp.h, vp.dpr);
      const scene = simScene(9, 7);
      const usage = usageFor(scene);
      const full = terminalAreas(v, 1).usage!;
      const p = createUsagePanel();
      p.update(scene);
      const open = layoutSpy();
      p.draw(open.g, full, usage, v, scene.now, 1, full);
      for (const share of [0.25, 0.5, 0.75]) {
        const area = terminalAreas(v, share).usage!;
        const s = layoutSpy();
        p.draw(s.g, area, usage, v, scene.now, share * share, full);
        // same mode and the same positions for every text as when fully open
        expect(s.texts).toEqual(open.texts);
        // clipped to the current rect
        expect(s.clips).toEqual([[area.x, area.y, area.w, area.h]]);
      }
    });

    it(`the theme reveals the open layout while U opens the panel (${name})`, () => {
      const v = makeViewport(vp.w, vp.h, vp.dpr);
      const theme = createTerminalTheme();
      theme.init(createTestEnv());
      theme.resize(v);
      const scene = simScene(5, 7);
      const panelTexts = (texts: string[]) => texts.filter((t) => /^(\$ claude usage|SESSION@|WEEK@|TOKENS\/MIN|just nu:)/.test(t));
      const frame = (panel: boolean, n: number) => {
        scene.usagePanel = panel;
        let spy = layoutSpy();
        for (let i = 0; i < n; i++) {
          spy = layoutSpy();
          theme.update(scene, 1 / 30);
          theme.render(spy.g, scene, i / 30);
        }
        return spy;
      };
      const open = panelTexts(frame(true, 3).texts);
      expect(open.length).toBeGreaterThanOrEqual(5);
      frame(false, 30);
      expect(theme.usageShare()).toBe(0);
      const seen: number[] = [];
      for (let i = 0; i < 11; i++) {
        const spy = frame(true, 1);
        const share = theme.usageShare();
        if (share > 0.05 && share < 0.95) {
          seen.push(share);
          expect(panelTexts(spy.texts)).toEqual(open);
          const u = theme.areas().usage!;
          expect(spy.clips).toContainEqual([u.x, u.y, u.w, u.h]);
        }
      }
      expect(seen.length).toBeGreaterThan(3);
    });
  }
});

describe('terminal usage chart newest bar', () => {
  it('draws the partial newest bucket in a lower alpha than the others', () => {
    const v = makeViewport(2560, 1440, 2);
    const scene = simScene(9, 7);
    const p = createUsagePanel();
    p.update(scene);
    const base = createRecordingContext();
    const rects: { x: number; w: number; alpha: number }[] = [];
    const g = new Proxy(base, {
      get(t, k) {
        if (k === 'fillRect') return (x: number, y: number, w: number, h: number) => { rects.push({ x, w, alpha: base.globalAlpha }); base.fillRect(x, y, w, h); };
        return Reflect.get(t, k);
      },
      set: (t, k, val) => Reflect.set(t, k, val),
    });
    p.draw(g, terminalAreas(v, 1).usage!, usageFor(scene), v, scene.now, 1);
    // The bars share one width (the most common one); the newest has the largest x.
    const count = new Map<number, number>();
    for (const r of rects) count.set(r.w, (count.get(r.w) ?? 0) + 1);
    const bw = [...count.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    const bars = rects.filter((r) => r.w === bw);
    const maxX = Math.max(...bars.map((r) => r.x));
    const newest = bars.filter((r) => r.x === maxX);
    const older = bars.filter((r) => r.x !== maxX);
    expect(newest.length).toBeGreaterThan(0);
    expect(older.length).toBeGreaterThan(0);
    expect(Math.max(...newest.map((r) => r.alpha))).toBeLessThan(Math.min(...older.map((r) => r.alpha)));
  });
});
