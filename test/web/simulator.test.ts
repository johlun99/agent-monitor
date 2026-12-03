import { describe, it, expect } from 'vitest';
import { createSimulator } from '../../src/web/simulator.js';
import { PARKED_AFTER_MS } from '../../src/shared/model.js';

const START = 1_700_000_000_000;

describe('simulator', () => {
  it('same seed gives identical snapshots over 10 steps', () => {
    const a = createSimulator({ count: 12, seed: 5, start: START });
    const b = createSimulator({ count: 12, seed: 5, start: START });
    for (let i = 0; i <= 10; i++) expect(a.snapshot(START + i * 3000)).toEqual(b.snapshot(START + i * 3000));
  });

  it('different seeds differ', () => {
    const a = createSimulator({ count: 12, seed: 1, start: START }).snapshot(START + 30000);
    const b = createSimulator({ count: 12, seed: 2, start: START }).snapshot(START + 30000);
    expect(a).not.toEqual(b);
  });

  it('respects count, with unique ids and the eight mockup project names at most', () => {
    for (const n of [0, 1, 5, 24, 45]) {
      const s = createSimulator({ count: n, seed: 1, start: START }).snapshot(START);
      expect(s.agents).toHaveLength(n);
      expect(new Set(s.agents.map((a) => a.id)).size).toBe(n);
      expect(new Set(s.agents.map((a) => a.project)).size).toBeLessThanOrEqual(8);
      expect(s.at).toBe(START);
    }
  });

  it('exactly one agent changes state at +3000 ms, and none before', () => {
    for (const n of [3, 12, 30]) {
      const sim = createSimulator({ count: n, seed: 3, start: START });
      const s0 = sim.snapshot(START);
      expect(sim.snapshot(START + 2999).agents.map((a) => a.state)).toEqual(s0.agents.map((a) => a.state));
      const s1 = sim.snapshot(START + 3000);
      const changed = s1.agents.filter((a, i) => a.state !== s0.agents[i].state);
      expect(changed).toHaveLength(1);
    }
  });

  it('keeps exactly one change per step over a long run', () => {
    const sim = createSimulator({ count: 24, seed: 9, start: START });
    let prev = sim.snapshot(START);
    for (let k = 1; k <= 40; k++) {
      const cur = sim.snapshot(START + k * 3000);
      expect(cur.agents.filter((a, i) => a.state !== prev.agents[i].state)).toHaveLength(1);
      prev = cur;
    }
  });

  it('with count >= 12 there is a parked agent and one with sub-agents, throughout', () => {
    for (const n of [12, 24, 45]) {
      const sim = createSimulator({ count: n, seed: 1, start: START });
      for (let k = 0; k <= 20; k++) {
        const now = START + k * 3000;
        const s = sim.snapshot(now);
        expect(s.agents.some((a) => a.state === 'waiting' && a.waitingSince! <= now - PARKED_AFTER_MS && a.parked)).toBe(true);
        expect(s.agents.some((a) => a.subagents.length > 0)).toBe(true);
      }
    }
  });

  it('waiting agents carry waitingFor and waitingSince; parked flag matches the 8 h rule', () => {
    const sim = createSimulator({ count: 30, seed: 4, start: START });
    for (let k = 0; k <= 10; k++) {
      const now = START + k * 3000;
      for (const a of sim.snapshot(now).agents) {
        if (a.state === 'waiting') {
          expect(a.waitingFor).toBeTruthy();
          expect(a.waitingSince).toBeDefined();
          expect(a.parked).toBe(now - a.waitingSince! >= PARKED_AFTER_MS);
        } else {
          expect(a.parked).toBe(false);
        }
      }
    }
  });
});
