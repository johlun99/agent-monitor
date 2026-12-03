import { describe, it, expect } from 'vitest';
import { FADE_OUT_MS } from '../../../src/shared/model.js';
import { FADE_IN_MS, fadeAlpha } from '../../../src/web/themes/shared/fade.js';
import { placeWithFallback, taskText } from '../../../src/web/themes/shared/labels.js';
import type { LabelRequest } from '../../../src/web/layout/labels.js';
import type { SceneAgent } from '../../../src/web/themes/theme.js';

describe('shared › fadeAlpha', () => {
  it('is 0 at appearedAt and rises to 1 over FADE_IN_MS', () => {
    const a = { appearedAt: 1000 };
    expect(fadeAlpha(a, 1000)).toBe(0);
    const mid = fadeAlpha(a, 1000 + FADE_IN_MS / 2);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(fadeAlpha(a, 1000 + FADE_IN_MS)).toBe(1);
    expect(fadeAlpha(a, 1000 + 10 * FADE_IN_MS)).toBe(1);
  });

  it('falls from 1 to 0 over FADE_OUT_MS after leavingSince', () => {
    const a = { appearedAt: 0, leavingSince: 10_000 };
    expect(fadeAlpha(a, 10_000)).toBe(1);
    expect(fadeAlpha(a, 10_000 + FADE_OUT_MS / 2)).toBeCloseTo(0.5);
    expect(fadeAlpha(a, 10_000 + FADE_OUT_MS)).toBe(0);
    expect(fadeAlpha(a, 10_000 + 2 * FADE_OUT_MS)).toBe(0);
  });
});

describe('shared › placeWithFallback', () => {
  // 'a' blocks y 0..200; the only free room (200..260) is out of reach from b's own anchor.
  const bounds = { x: 0, y: 0, w: 100, h: 260 };
  const reqs: LabelRequest[] = [
    { id: 'a', anchor: { x: 50, y: 0 }, w: 100, h: 200, taskH: 0, priority: 1000 },
    { id: 'b', anchor: { x: 50, y: 0 }, w: 100, h: 40, taskH: 0, priority: 10 },
  ];

  it('keeps a hidden label hidden when it has no alternative anchor', () => {
    expect(placeWithFallback(reqs, new Map(), bounds).map((p) => [p.id, p.hidden])).toEqual([['a', false], ['b', true]]);
  });

  it('places a hidden label at its alternative anchor without moving the others', () => {
    const out = placeWithFallback(reqs, new Map([['b', { x: 50, y: 210 }]]), bounds);
    expect(out.map((p) => p.id)).toEqual(['a', 'b']);
    expect(out[0]).toMatchObject({ x: 0, y: 0, hidden: false });
    expect(out[1]).toMatchObject({ x: 0, y: 210, hidden: false });
  });
});

describe('shared › taskText', () => {
  const base = { state: 'idle', parked: false, lastActivityAt: 0 } as unknown as SceneAgent;
  it('describes each state', () => {
    expect(taskText({ ...base, state: 'waiting', waitingFor: 'Vill köra: git push' }, 0)).toBe('Vill köra: git push');
    expect(taskText({ ...base, state: 'waiting', parked: true, waitingSince: 0, waitingFor: 'Q?' }, 9 * 3_600_000)).toBe('9 h · Q?');
    expect(taskText({ ...base, state: 'working', activity: { tool: 'Read', target: 'a.ts', at: 0 } }, 0)).toBe('Read · a.ts');
    expect(taskText({ ...base }, 30_000)).toBe('Klar nyss');
    expect(taskText({ ...base }, 12 * 60_000)).toBe('Klar · 12 min sedan');
    expect(taskText({ ...base }, 3 * 3_600_000)).toBe('Klar · 3 h sedan');
  });
});
