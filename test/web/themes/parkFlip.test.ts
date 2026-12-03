// Item: crossing the 8 h mark (fresh waiting → parked) keeps `state`, so the scene has no state change to blend;
// every theme must still cross-fade the old look into the parked one (body and label colour), never snap.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createTestEnv } from '../../support/themeSmoke.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { createSceneBuilder } from '../../../src/web/scene.js';
import { makeViewport } from '../../../src/web/layout/viewport.js';
import { PARKED_AFTER_MS, type Agent } from '../../../src/shared/model.js';
import type { ThemeFactory } from '../../../src/web/themes/theme.js';

/** Every body draw: whether it drew the parked look, and with which alpha. */
const bodies = vi.hoisted(() => [] as { parked: boolean; alpha: number }[]);

vi.mock('../../../src/web/themes/deepsea/jelly.js', async (orig) => {
  const m = await orig<typeof import('../../../src/web/themes/deepsea/jelly.js')>();
  return {
    ...m,
    drawJelly: (...args: Parameters<typeof m.drawJelly>) => {
      const o = args[4];
      bodies.push({ parked: o.state === 'waiting' && o.parked, alpha: o.alpha });
      return m.drawJelly(...args);
    },
  };
});
vi.mock('../../../src/web/themes/constellation/planet.js', async (orig) => {
  const m = await orig<typeof import('../../../src/web/themes/constellation/planet.js')>();
  return {
    ...m,
    drawPlanet: (...args: Parameters<typeof m.drawPlanet>) => {
      bodies.push({ parked: args[7] === 'parked', alpha: args[9] });
      return m.drawPlanet(...args);
    },
  };
});
vi.mock('../../../src/web/themes/terminal/network.js', async (orig) => {
  const m = await orig<typeof import('../../../src/web/themes/terminal/network.js')>();
  return {
    ...m,
    drawMarker: (...args: Parameters<typeof m.drawMarker>) => {
      bodies.push({ parked: args[4] === 'parked', alpha: args[6] });
      return m.drawMarker(...args);
    },
  };
});

const { createDeepSeaTheme } = await import('../../../src/web/themes/deepsea/index.js');
const { createReefTheme } = await import('../../../src/web/themes/reef/index.js');
const { createConstellationTheme } = await import('../../../src/web/themes/constellation/index.js');
const { createTerminalTheme } = await import('../../../src/web/themes/terminal/index.js');

const START = 1_700_000_000_000;
const NAME = 'Lambda-migrering';
const DT = 1 / 30;

const agent = (parked: boolean): Agent => ({
  id: 'w1', source: 'claude-code', name: NAME, project: 'status-board', cwd: '/x/status-board', kind: 'background',
  state: 'waiting', waitingFor: 'Granska PR:en', waitingSince: START - PARKED_AFTER_MS + 2000, parked,
  hasProcess: false, subagents: [], startedAt: START - PARKED_AFTER_MS, lastActivityAt: START - PARKED_AFTER_MS,
});

/** A recording context that also keeps every fill of the agent's name: its colour and the alpha it was drawn with. */
function nameSpy() {
  const base = createRecordingContext();
  const fills: { style: string; alpha: number }[] = [];
  const g = new Proxy(base, {
    get(t, k) {
      if (k === 'fillText') {
        return (s: string, x: number, y: number) => {
          if (s === NAME) fills.push({ style: String(base.fillStyle), alpha: Number(base.globalAlpha) });
          base.fillText(s, x, y);
        };
      }
      return Reflect.get(t, k);
    },
    set(t, k, v) { return Reflect.set(t, k, v); },
  });
  return { g, fills };
}

const THEMES: [string, ThemeFactory][] = [
  ['deepsea', createDeepSeaTheme], ['reef', createReefTheme], ['constellation', createConstellationTheme], ['terminal', createTerminalTheme],
];

describe('fresh waiting → parked cross-fades (no snap at 8 h)', () => {
  beforeEach(() => { bodies.length = 0; });

  for (const [id, factory] of THEMES) {
    it(id, () => {
      const theme = factory();
      theme.init(createTestEnv());
      theme.resize(makeViewport(1728, 1117, 2));
      const builder = createSceneBuilder();
      let frame = 0;
      const step = (parked: boolean) => {
        const now = START + frame * 1000 * DT;
        const scene = builder.build({ at: now, agents: [agent(parked)] }, false, now);
        const spy = nameSpy();
        bodies.length = 0;
        theme.update(scene, DT);
        theme.render(spy.g, scene, frame * DT);
        frame++;
        return { fills: spy.fills.filter((f) => f.alpha > 0.01), drawn: bodies.filter((b) => b.alpha > 0.001) };
      };

      // settled fresh waiting (well past the fade-in and any state blend)
      let last = step(false);
      for (let i = 0; i < 90; i++) last = step(false);
      expect(last.drawn.every((b) => !b.parked)).toBe(true);
      const waitingStyles = new Set(last.fills.map((f) => f.style));
      expect(waitingStyles.size).toBeGreaterThan(0);

      // the frame of the flip still shows the previous (fresh waiting) look, body and label colour
      const flip = step(true);
      expect(flip.drawn.some((b) => !b.parked), 'previous body look still drawn').toBe(true);
      expect(flip.fills.some((f) => waitingStyles.has(f.style)), 'previous label colour still drawn').toBe(true);
      // the frame after it draws both: the previous look fading out, the parked one fading in
      const next = step(true);
      expect(next.drawn.some((b) => !b.parked), 'previous body look fading out').toBe(true);
      expect(next.drawn.some((b) => b.parked), 'parked body look fading in').toBe(true);
      expect(next.fills.some((f) => waitingStyles.has(f.style)), 'previous label colour fading out').toBe(true);
      expect(next.fills.some((f) => !waitingStyles.has(f.style)), 'parked label colour fading in').toBe(true);

      // and once the blend is over only the parked look remains
      let settled = next;
      for (let i = 0; i < 60; i++) settled = step(true);
      expect(settled.drawn.every((b) => b.parked)).toBe(true);
      expect(settled.fills.every((f) => !waitingStyles.has(f.style))).toBe(true);
      theme.dispose();
    });
  }
});
