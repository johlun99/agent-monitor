import { describe, it, expect } from 'vitest';
import { createTestEnv } from '../../support/themeSmoke.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { getThemeFactory } from '../../../src/web/themes/registry.js';
import { ALL_THEME_IDS } from '../../../src/web/themes/ids.js';
import { createSceneBuilder } from '../../../src/web/scene.js';
import { makeViewport } from '../../../src/web/layout/viewport.js';

const EMPTY = 'Inga agenter igång';

/** Renders a few frames of a theme and returns every string drawn with fillText. */
function drawnTexts(id: (typeof ALL_THEME_IDS)[number], snapshot: { at: number; agents: [] } | null, offline = false): string[] {
  const base = createRecordingContext();
  const texts: string[] = [];
  const g = new Proxy(base, {
    get(t, k) {
      if (k === 'fillText') return (s: string, x: number, y: number) => { texts.push(s); base.fillText(s, x, y); };
      return Reflect.get(t, k);
    },
    set(t, k, v) { return Reflect.set(t, k, v); },
  });
  const theme = getThemeFactory(id)();
  theme.init(createTestEnv());
  theme.resize(makeViewport(1728, 1117, 2));
  const builder = createSceneBuilder();
  for (let i = 0; i < 5; i++) {
    const now = 1_700_000_000_000 + i * 33;
    const scene = builder.build(snapshot, offline, now);
    theme.update(scene, 1 / 30);
    theme.render(g, scene, i / 30);
  }
  theme.dispose();
  return texts;
}

describe('before the first snapshot (scene.loading)', () => {
  for (const id of ALL_THEME_IDS) {
    it(`${id}: no "${EMPTY}" while loading, but it is shown for a real empty snapshot and when offline`, () => {
      const loading = drawnTexts(id, null);
      expect(loading.length).toBeGreaterThan(0);   // the HUD is still drawn
      expect(loading).not.toContain(EMPTY);
      expect(drawnTexts(id, { at: 0, agents: [] })).toContain(EMPTY);
      expect(drawnTexts(id, null, true)).toContain(EMPTY);
    });
  }
});
