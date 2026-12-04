import { describe, it, expect } from 'vitest';
import { createSceneBuilder } from '../../src/web/scene.js';
import { FADE_OUT_MS, PARKED_AFTER_MS, type Agent } from '../../src/shared/model.js';
import { projectHue } from '../../src/shared/color.js';

const agent = (id: string, o: Partial<Agent> = {}): Agent => ({
  id, source: 'claude-code', name: id, project: 'p', cwd: '/p', kind: 'interactive', state: 'working',
  parked: false, hasProcess: true, subagents: [], startedAt: 0, lastActivityAt: 0, ...o,
});
const snap = (at: number, agents: Agent[]) => ({ at, agents });

describe('scene', () => {
  it('a new agent gets appearedAt = now', () => {
    const b = createSceneBuilder();
    const s = b.build(snap(0, [agent('a')]), false, 1000);
    expect(s.agents[0]).toMatchObject({ id: 'a', appearedAt: 1000, stateChangedAt: 1000 });
    const s2 = b.build(snap(0, [agent('a'), agent('b')]), false, 2000);
    expect(s2.agents.find((a) => a.id === 'a')!.appearedAt).toBe(1000);
    expect(s2.agents.find((a) => a.id === 'b')!.appearedAt).toBe(2000);
  });

  it('a removed agent lingers with leavingSince for FADE_OUT_MS and is then dropped', () => {
    const b = createSceneBuilder();
    b.build(snap(0, [agent('a'), agent('b')]), false, 0);
    const s1 = b.build(snap(0, [agent('a')]), false, 100);
    expect(s1.agents.find((a) => a.id === 'b')).toMatchObject({ leavingSince: 100 });
    const s2 = b.build(snap(0, [agent('a')]), false, 100 + FADE_OUT_MS - 1);
    expect(s2.agents.find((a) => a.id === 'b')!.leavingSince).toBe(100);
    const s3 = b.build(snap(0, [agent('a')]), false, 100 + FADE_OUT_MS);
    expect(s3.agents.map((a) => a.id)).toEqual(['a']);
  });

  it('a returning agent stops leaving', () => {
    const b = createSceneBuilder();
    b.build(snap(0, [agent('a')]), false, 0);
    b.build(snap(0, []), false, 100);
    const s = b.build(snap(0, [agent('a')]), false, 200);
    expect(s.agents[0].leavingSince).toBeUndefined();
  });

  it('a state change sets stateChangedAt and prevState', () => {
    const b = createSceneBuilder();
    b.build(snap(0, [agent('a')]), false, 0);
    const s = b.build(snap(0, [agent('a', { state: 'idle' })]), false, 500);
    expect(s.agents[0]).toMatchObject({ state: 'idle', prevState: 'working', stateChangedAt: 500 });
    const s2 = b.build(snap(0, [agent('a', { state: 'idle' })]), false, 900);
    expect(s2.agents[0]).toMatchObject({ prevState: 'working', stateChangedAt: 500 });
  });

  it('counts.waiting excludes parked, leaving agents are not counted', () => {
    const b = createSceneBuilder();
    const parked = agent('p', { state: 'waiting', parked: true, waitingSince: -PARKED_AFTER_MS });
    const s = b.build(snap(0, [
      agent('w1'), agent('w2'), agent('q', { state: 'waiting', waitingSince: 0 }), parked, agent('i', { state: 'idle' }),
    ]), true, 0);
    expect(s.counts).toEqual({ working: 2, waiting: 1, parked: 1, idle: 1 });
    expect(s.offline).toBe(true);
    const s2 = b.build(snap(0, [agent('w1')]), false, 10);
    expect(s2.counts).toEqual({ working: 1, waiting: 0, parked: 0, idle: 0 });
  });

  it('projects keep a stable order by first appearance, with hue', () => {
    const b = createSceneBuilder();
    const s1 = b.build(snap(0, [agent('a', { project: 'zeta' }), agent('b', { project: 'alpha' }), agent('c', { project: 'zeta' })]), false, 0);
    expect(s1.projects.map((p) => p.name)).toEqual(['zeta', 'alpha']);
    expect(s1.projects[0].agentIds).toEqual(['a', 'c']);
    // order of agents in the snapshot changes; project order must not
    const s2 = b.build(snap(0, [agent('b', { project: 'alpha' }), agent('a', { project: 'zeta' })]), false, 10);
    expect(s2.projects.map((p) => p.name)).toEqual(['zeta', 'alpha']);
    for (const p of s2.projects) expect(p.hue).toBe(projectHue(p.name));
  });

  it('hue === projectHue(project)', () => {
    const b = createSceneBuilder();
    const s = b.build(snap(0, [agent('a', { project: 'dev-env' })]), false, 0);
    expect(s.agents[0].hue).toBe(projectHue('dev-env'));
  });

  describe('before the first snapshot', () => {
    it('no snapshot yet → empty scene marked loading', () => {
      const s = createSceneBuilder().build(null, false, 1000);
      expect(s.loading).toBe(true);
      expect(s.agents).toEqual([]);
      expect(s.counts).toEqual({ working: 0, waiting: 0, parked: 0, idle: 0 });
    });

    it('offline before any snapshot is not loading (the offline view is shown)', () => {
      expect(createSceneBuilder().build(null, true, 1000).loading).toBe(false);
    });

    it('a real snapshot, also an empty one, is not loading', () => {
      expect(createSceneBuilder().build(snap(0, []), false, 1000).loading).toBe(false);
      expect(createSceneBuilder().build(snap(0, [agent('a')]), false, 1000).loading).toBe(false);
    });
  });

  it('carries usage and tokensPerMin into the scene; usagePanel defaults to true', () => {
    const usage = { burn: { bucketMs: 60000, buckets: [], nowPerMin: 1200 }, top: [{ agentId: 'a', tokensPerMin: 1200 }] };
    const b = createSceneBuilder();
    const s = b.build({ at: 0, agents: [agent('a', { tokensPerMin: 1200 })], usage }, false, 1000);
    expect(s.usage).toBe(usage);
    expect(s.agents[0].tokensPerMin).toBe(1200);
    expect(s.usagePanel).toBe(true);
    expect(b.build({ at: 0, agents: [agent('a')], usage }, false, 2000, false).usagePanel).toBe(false);
  });

  it('without usage, scene.usage is undefined', () => {
    const b = createSceneBuilder();
    expect(b.build(snap(0, [agent('a')]), false, 0).usage).toBeUndefined();
    expect(b.build(null, false, 0).usage).toBeUndefined();
  });
});
