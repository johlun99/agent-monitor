// Ruling R21: parked labels are always visible (priority 100, fresh waiting 120): crowded scenes never hide a
// parked agent's name or its `N h · waitingFor` line, and fresh waiting labels are still placed first.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PlacementCall } from '../../support/labelObstacles.js';
import { createTestEnv } from '../../support/themeSmoke.js';
import { createRecordingContext } from '../../support/fakeCanvas.js';
import { createSceneBuilder } from '../../../src/web/scene.js';
import { makeViewport, VIEWPORTS } from '../../../src/web/layout/viewport.js';
import { PARKED_AFTER_MS, type Agent } from '../../../src/shared/model.js';
import type { ThemeFactory } from '../../../src/web/themes/theme.js';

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

const { createDeepSeaTheme } = await import('../../../src/web/themes/deepsea/index.js');
const { createReefTheme } = await import('../../../src/web/themes/reef/index.js');
const { createConstellationTheme } = await import('../../../src/web/themes/constellation/index.js');

const START = 1_700_000_000_000;
const PROJECTS = ['shop-api', 'ai-monitor', 'status-board', 'fitness-store', 'reviews-sync'];

/** 45 agents in 5 projects: 25 working, 6 fresh waiting, 8 parked, 6 idle, with long names. */
function crowd(): Agent[] {
  return Array.from({ length: 45 }, (_, i): Agent => {
    const kind = i < 25 ? 'working' : i < 31 ? 'waiting' : i < 39 ? 'parked' : 'idle';
    const waiting = kind === 'waiting' || kind === 'parked';
    return {
      id: `a${i}`, source: 'claude-code', name: `${PROJECTS[i % 5]} – agent med långt namn ${i}`, project: PROJECTS[i % 5],
      cwd: `/x/${PROJECTS[i % 5]}`, kind: 'interactive', state: waiting ? 'waiting' : (kind as Agent['state']),
      parked: kind === 'parked', hasProcess: true, subagents: [], startedAt: START, lastActivityAt: START,
      ...(kind === 'working' && { activity: { tool: 'Bash', target: 'npm run build && npm test -- --coverage', at: START } }),
      ...(waiting && {
        waitingFor: 'Vill du att jag tar bort den gamla migreringen innan jag kör om testerna?',
        waitingSince: kind === 'parked' ? START - PARKED_AFTER_MS - 3_600_000 : START - 60_000,
      }),
    };
  });
}

const THEMES: [string, ThemeFactory][] = [
  ['deepsea', createDeepSeaTheme], ['reef', createReefTheme], ['constellation', createConstellationTheme],
];

describe('parked labels are always visible with their task line', () => {
  beforeEach(() => { placed.length = 0; });

  for (const [id, factory] of THEMES) {
    for (const view of Object.keys(VIEWPORTS) as (keyof typeof VIEWPORTS)[]) {
      it(`${id} (${view}, 45 agents)`, () => {
        const vp = VIEWPORTS[view];
        const theme = factory();
        theme.init(createTestEnv());
        theme.resize(makeViewport(vp.w, vp.h, vp.dpr));
        const builder = createSceneBuilder();
        const agents = crowd();
        const g = createRecordingContext();
        for (let f = 0; f < 60; f++) {
          const now = START + f * 33;
          const scene = builder.build({ at: now, agents }, false, now);
          theme.update(scene, 1 / 30);
          theme.render(g, scene, f / 30);
        }
        const last = placed[placed.length - 1];
        const byId = new Map(agents.map((a) => [a.id, a]));
        const parked = last.out.filter((p) => byId.get(p.id)?.parked);
        expect(parked).toHaveLength(8);
        for (const p of parked) {
          expect(p.hidden, `${p.id} hidden`).toBe(false);
          expect(p.showTask, `${p.id} task line`).toBe(true);
        }
        // fresh waiting is still placed before parked
        const prio = new Map(last.reqs.map((q) => [q.id, q.priority]));
        for (const a of agents) {
          if (a.state !== 'waiting') continue;
          expect(prio.get(a.id)).toBe(a.parked ? 100 : 120);
        }
      });
    }
  }
});
