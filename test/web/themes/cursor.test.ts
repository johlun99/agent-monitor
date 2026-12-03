import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createTestEnv } from '../../support/themeSmoke.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { createDeepSeaTheme } from '../../../src/web/themes/deepsea/index.js';
import { createReefTheme } from '../../../src/web/themes/reef/index.js';
import { createConstellationTheme } from '../../../src/web/themes/constellation/index.js';
import { createTerminalTheme } from '../../../src/web/themes/terminal/index.js';
import type { TrailHook } from '../../../src/web/themes/shared/trail.js';
import type { Theme } from '../../../src/web/themes/theme.js';
import { createSceneBuilder } from '../../../src/web/scene.js';
import { createSimulator } from '../../../src/web/simulator.js';
import { makeViewport, VIEWPORTS } from '../../../src/web/layout/viewport.js';

const START = 1_700_000_000_000;
const CURSOR = /^url\("data:image\/svg\+xml,.+"\) \d+ \d+, auto$/;

const THEMES: [string, () => Theme & TrailHook][] = [
  ['deepsea', createDeepSeaTheme],
  ['reef', createReefTheme],
  ['constellation', createConstellationTheme],
  ['terminal', createTerminalTheme],
];

describe('index.html', () => {
  it('does not hide the mouse pointer', () => {
    const html = readFileSync(new URL('../../../src/web/index.html', import.meta.url), 'utf8');
    expect(html).not.toMatch(/cursor:\s*none/);
  });
});

for (const [id, create] of THEMES) {
  describe(`${id} pointer`, () => {
    it('cursor is a data-URI SVG with a hotspot and an auto fallback', () => {
      const cursor = create().cursor;
      expect(cursor).toMatch(CURSOR);
      const m = /^url\("data:image\/svg\+xml,(.+)"\) (\d+) (\d+), auto$/.exec(cursor!)!;
      const svg = decodeURIComponent(m[1]);
      expect(svg).toContain('<svg');
      expect(svg).toContain('</svg>');
      const w = Number(/width='(\d+)'/.exec(svg)?.[1]);
      const h = Number(/height='(\d+)'/.exec(svg)?.[1]);
      expect(w).toBeGreaterThanOrEqual(24);
      expect(w).toBeLessThanOrEqual(32);
      expect(h).toBeGreaterThanOrEqual(24);
      expect(h).toBeLessThanOrEqual(32);
      expect(Number(m[2])).toBeLessThan(w);   // hotspot inside the image
      expect(Number(m[3])).toBeLessThan(h);
      expect(svg.toLowerCase()).not.toMatch(/hsl\(38|#ffb|amber/);   // amber is for waiting only
    });

    it('trail is bounded and fades', () => {
      const v = VIEWPORTS.studio;
      const theme = create();
      const g = createRecordingContext();
      theme.init(createTestEnv());
      theme.resize(makeViewport(v.w, v.h, v.dpr));
      const sim = createSimulator({ count: 5, seed: 1, start: START });
      const builder = createSceneBuilder();
      const frame = (i: number, pointer: { x: number; y: number; movedAt: number } | undefined) => {
        const now = START + Math.round(i * 1000 / 30);
        const scene = builder.build(sim.snapshot(now), false, now);
        if (pointer) scene.pointer = pointer;
        theme.update(scene, 1 / 30);
        theme.render(g, scene, i / 30);
        return now;
      };

      let last = { x: 0, y: 0, movedAt: START };
      let maxLive = 0;
      for (let i = 0; i < 200; i++) {
        const now = START + Math.round(i * 1000 / 30);
        // fast enough to spawn many particles per frame
        last = { x: 1280 + Math.cos(i * 0.25) * 400, y: 720 + Math.sin(i * 0.25) * 300, movedAt: now };
        frame(i, last);
        const st = theme.trailStats();
        maxLive = Math.max(maxLive, st.live);
        expect(st.live).toBeLessThanOrEqual(st.cap);
        expect(st.drawn).toBeLessThanOrEqual(st.cap);
      }
      expect(theme.trailStats().cap).toBeLessThanOrEqual(40);
      expect(maxLive).toBeGreaterThan(0);   // the trail is actually drawn while moving

      // the mouse stops: 1.5 s after movedAt nothing is drawn any more
      let i = 200;
      for (;;) {
        const now = frame(i++, last);
        if (now - last.movedAt >= 1500) break;
      }
      expect(theme.trailStats()).toMatchObject({ live: 0, drawn: 0 });

      // the mouse leaves the window: nothing spawns and nothing is drawn
      frame(i++, undefined);
      expect(theme.trailStats()).toMatchObject({ live: 0, drawn: 0 });
      expect(g.nanCount).toBe(0);
    });
  });
}
