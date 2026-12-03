import { expect } from 'vitest';
import type { Scene, Theme, ThemeEnv, ThemeFactory } from '../../src/web/themes/theme.js';
import { FADE_OUT_MS } from '../../src/shared/model.js';
import { createRecordingContext, type RecordingContext } from './fakeCanvas.js';
import { createSceneBuilder } from '../../src/web/scene.js';
import { createSimulator } from '../../src/web/simulator.js';
import { makeViewport, VIEWPORTS } from '../../src/web/layout/viewport.js';

const START = 1_700_000_000_000;

/** A ThemeEnv whose layers are recording contexts, kept in `layers` so callers can assert on them. */
export function createTestEnv(): ThemeEnv & { layers: RecordingContext[] } {
  const layers: RecordingContext[] = [];
  return {
    layers,
    createLayer(w, h) {
      const canvas = { width: w, height: h };
      const ctx = createRecordingContext();
      layers.push(ctx);
      return {
        canvas: canvas as unknown as CanvasImageSource,
        ctx,
        resize(nw, nh) { canvas.width = nw; canvas.height = nh; },
      };
    },
  };
}

/**
 * Runs a theme through every viewport × agent count × `frames` frames of 1/30 s (default 240 = 8 s), driven by
 * the simulator and the real scene builder. Within a run:
 * - the viewport switches to the next one halfway,
 * - the simulator changes state every 3 s, so the default run sees two changes,
 * - at 40 % of the run the second half of the agents is removed and, when the run is long enough, is fully
 *   dropped from the scene (> FADE_OUT_MS) before the end,
 * - the scene is offline for the last 10 frames,
 * - the mouse pointer is outside the window for the first 10 frames, then circles over the canvas (so the theme's
 *   trail is drawn) until 60 % of the run, rests until 85 % (the trail fades) and leaves the window for the rest.
 * Fails on any exception, on NaN/Infinity drawn to the main context or to any layer context, or when nothing is drawn.
 */
export function runThemeSmoke(f: ThemeFactory, o: { frames?: number; counts?: number[] } = {}): void {
  const frames = o.frames ?? 240;
  const counts = o.counts ?? [0, 5, 30, 45];
  const dt = 1 / 30;
  const keys = Object.keys(VIEWPORTS) as (keyof typeof VIEWPORTS)[];
  const removeAt = Math.max(1, Math.floor(frames * 0.4));
  const runMs = frames * dt * 1000;
  const dropsFully = (frames - removeAt) * dt * 1000 > FADE_OUT_MS + 2 * dt * 1000;

  for (const [vi, key] of keys.entries()) {
    for (const count of counts) {
      const first = VIEWPORTS[key];
      const second = VIEWPORTS[keys[(vi + 1) % keys.length]];
      const label = `${key} × ${count}`;
      const g = createRecordingContext();
      const env = createTestEnv();
      const theme: Theme = f();
      const sim = createSimulator({ count, seed: 1 + count, start: START });
      const builder = createSceneBuilder();
      const kept = Math.ceil(count / 2);
      let scene: Scene | undefined;
      let prevStates: string[] | undefined;
      let simChanges = 0;
      const pointer = { x: 0, y: 0, movedAt: START };
      try {
        theme.init(env);
        theme.resize(makeViewport(first.w, first.h, first.dpr));
        for (let i = 0; i < frames; i++) {
          if (i === Math.floor(frames / 2)) theme.resize(makeViewport(second.w, second.h, second.dpr));
          const now = START + Math.round(i * dt * 1000);
          const snap = sim.snapshot(now);
          const states = snap.agents.map((a) => a.state);
          if (prevStates) simChanges += states.filter((st, k) => st !== prevStates![k]).length;
          prevStates = states;
          if (i >= removeAt) snap.agents = snap.agents.slice(0, kept);
          scene = builder.build(snap, i >= frames - 10, now);
          if (i >= 10 && i < Math.floor(frames * 0.85)) {
            const moving = i < Math.floor(frames * 0.6);
            if (moving) {
              const v = i < Math.floor(frames / 2) ? first : second;
              const a = i * 0.2;
              pointer.x = v.w * (0.5 + 0.35 * Math.cos(a));
              pointer.y = v.h * (0.5 + 0.35 * Math.sin(a));
              pointer.movedAt = now;
            }
            scene.pointer = pointer;
          }
          theme.update(scene, dt);
          theme.render(g, scene, i * dt);
        }
        theme.dispose();
      } catch (e) {
        throw new Error(`theme smoke failed (${label}): ${e instanceof Error ? e.message : String(e)}`, { cause: e });
      }
      const layerNaN = env.layers.reduce((sum, l) => sum + l.nanCount, 0);
      expect(g.nanCount, `NaN drawn (${label})`).toBe(0);
      expect(layerNaN, `NaN drawn into a layer (${label})`).toBe(0);
      expect(g.calls, `nothing drawn (${label})`).toBeGreaterThan(0);
      if (count > 0) expect(simChanges, `simulator state changes (${label})`).toBeGreaterThanOrEqual(Math.min(2, Math.floor(runMs / 3000)));
      if (dropsFully) expect(scene!.agents, `removed agents dropped (${label})`).toHaveLength(kept);
    }
  }
}
