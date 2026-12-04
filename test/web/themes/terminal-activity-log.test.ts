import { describe, it, expect } from 'vitest';
import { createActivityLog } from '../../../src/web/themes/terminal/activityLog.js';
import type { Scene, SceneAgent } from '../../../src/web/themes/theme.js';

const T0 = 1_700_000_000_000;

function agent(id: string, o: Partial<SceneAgent> = {}): SceneAgent {
  return {
    id, source: 'claude-code', name: `name-${id}`, project: 'proj', cwd: '/x', kind: 'interactive',
    state: 'working', parked: false, hasProcess: true, subagents: [], startedAt: T0, lastActivityAt: T0,
    hue: 200, appearedAt: T0, stateChangedAt: T0, ...o,
  };
}

function scene(now: number, agents: SceneAgent[]): Scene {
  return { now, offline: false, agents, counts: { working: 0, waiting: 0, parked: 0, idle: 0 }, projects: [], usagePanel: true };
}

/** A log that has already seen `agents` once (the baseline), so later ingests only report changes. */
function primed(agents: SceneAgent[], max?: number) {
  const log = createActivityLog(max);
  log.ingest(scene(T0, agents));
  return log;
}

describe('terminal activity log', () => {
  it('loading scenes (no snapshot yet) do not use up the baseline window', () => {
    const log = createActivityLog();
    for (let t = 0; t <= 10_000; t += 1000) log.ingest({ ...scene(T0 + t, []), loading: true });
    log.ingest(scene(T0 + 11_000, [agent('a', { activity: { tool: 'Read', target: 'x', at: T0 } })]));
    expect(log.lines().map((l) => l.kind)).toEqual(['tool']);   // baseline: no `join` for an agent already running
  });

  it('a changed activity.at gives a tool line with verb = tool and the target', () => {
    const log = primed([agent('a', { activity: { tool: 'Read', target: 'Sync.php', at: T0 } })]);
    const before = log.lines().length;
    log.ingest(scene(T0 + 1000, [agent('a', { activity: { tool: 'Asana · get_task', target: '1209', at: T0 + 900 } })]));
    const added = log.lines().slice(before);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ kind: 'tool', agentId: 'a', name: 'name-a', hue: 200, verb: 'Asana · get_task', target: '1209', at: T0 + 900 });
  });

  it('a tool without a target gives an empty target', () => {
    const log = primed([agent('a')]);
    log.ingest(scene(T0 + 1000, [agent('a', { activity: { tool: 'Bash', at: T0 + 1000 } })]));
    expect(log.lines().at(-1)).toMatchObject({ kind: 'tool', verb: 'Bash', target: '' });
  });

  it('a change to waiting (not parked) gives a wait line with waitingFor', () => {
    const log = primed([agent('a')]);
    log.ingest(scene(T0 + 1000, [agent('a', { state: 'waiting', waitingFor: 'Vill köra: git push', waitingSince: T0 + 1000 })]));
    expect(log.lines().at(-1)).toMatchObject({ kind: 'wait', agentId: 'a', target: 'Vill köra: git push', at: T0 + 1000 });
  });

  it('a change to waiting that is already parked gives no wait line', () => {
    const log = primed([agent('a')]);
    const n = log.lines().length;
    log.ingest(scene(T0 + 1000, [agent('a', { state: 'waiting', parked: true, waitingFor: 'x' })]));
    expect(log.lines().length).toBe(n);
  });

  it('waiting → working gives resume, → idle gives done', () => {
    const log = primed([agent('a', { state: 'waiting', waitingFor: 'q' }), agent('b')]);
    log.ingest(scene(T0 + 1000, [agent('a'), agent('b', { state: 'idle' })]));
    const kinds = log.lines().slice(-2).map((l) => [l.agentId, l.kind]);
    expect(kinds).toEqual([['a', 'resume'], ['b', 'done']]);
  });

  it('a new agent gives join, and leavingSince gives exit (once)', () => {
    const log = primed([agent('a')]);
    log.ingest(scene(T0 + 1000, [agent('a'), agent('b', { name: 'rig #2' })]));
    expect(log.lines().at(-1)).toMatchObject({ kind: 'join', agentId: 'b', name: 'rig #2', at: T0 + 1000 });
    log.ingest(scene(T0 + 2000, [agent('a', { leavingSince: T0 + 2000 }), agent('b')]));
    expect(log.lines().at(-1)).toMatchObject({ kind: 'exit', agentId: 'a', at: T0 + 2000 });
    const n = log.lines().length;
    log.ingest(scene(T0 + 2500, [agent('a', { leavingSince: T0 + 2000 }), agent('b')]));
    expect(log.lines().length).toBe(n);
  });

  it('an agent that comes back after leaving joins again', () => {
    const log = primed([agent('a')]);
    log.ingest(scene(T0 + 1000, [agent('a', { leavingSince: T0 + 1000 })]));
    log.ingest(scene(T0 + 4000, []));
    log.ingest(scene(T0 + 5000, [agent('a')]));
    expect(log.lines().map((l) => l.kind).slice(-2)).toEqual(['exit', 'join']);
  });

  it('an unchanged scene gives no new lines', () => {
    const agents = [
      agent('a', { activity: { tool: 'Edit', target: 'x.ts', at: T0 } }),
      agent('b', { state: 'waiting', waitingFor: 'q' }),
      agent('c', { state: 'idle' }),
    ];
    const log = primed(agents);
    const n = log.lines().length;
    for (let i = 1; i <= 5; i++) log.ingest(scene(T0 + i * 33, agents.map((a) => ({ ...a }))));
    expect(log.lines().length).toBe(n);
  });

  it('the first scene is the baseline: current tools and waits, no joins', () => {
    const log = createActivityLog();
    log.ingest(scene(T0, [
      agent('a', { activity: { tool: 'Read', target: 'a.ts', at: T0 - 500 } }),
      agent('b', { state: 'waiting', waitingFor: 'q' }),
      agent('c', { state: 'idle' }),
    ]));
    expect(log.lines().map((l) => [l.agentId, l.kind])).toEqual([['a', 'tool'], ['b', 'wait']]);
  });

  it('empty scenes before the data has loaded do not end the baseline', () => {
    const log = createActivityLog();
    log.ingest(scene(T0, []));
    log.ingest(scene(T0 + 500, [agent('a', { activity: { tool: 'Read', target: 'a.ts', at: T0 - 500 } })]));
    expect(log.lines().map((l) => l.kind)).toEqual(['tool']);
  });

  it('after a few seconds of an empty screen, a new agent joins', () => {
    const log = createActivityLog();
    log.ingest(scene(T0, []));
    log.ingest(scene(T0 + 10_000, [agent('a')]));
    expect(log.lines().map((l) => l.kind)).toEqual(['join']);
  });

  it('seeded lines use the real times (waitingSince for waits) and come in time order', () => {
    const log = createActivityLog();
    log.ingest(scene(T0, [
      agent('a', { activity: { tool: 'Read', target: 'a.ts', at: T0 - 500 } }),
      agent('b', { state: 'waiting', waitingFor: 'q', waitingSince: T0 - 60_000 }),
      agent('c', { state: 'waiting', waitingFor: 'r', stateChangedAt: T0 - 2000 }),
    ]));
    expect(log.lines().map((l) => [l.agentId, l.at])).toEqual([['b', T0 - 60_000], ['c', T0 - 2000], ['a', T0 - 500]]);
  });

  it('forgets per-agent state once agents are gone from the scene', () => {
    const log = primed([agent('a'), agent('b')]);
    expect(log.trackedIds().sort()).toEqual(['a', 'b']);
    log.ingest(scene(T0 + 1000, [agent('a', { leavingSince: T0 + 1000 }), agent('b')]));
    expect(log.trackedIds().sort()).toEqual(['a', 'b']);
    log.ingest(scene(T0 + 3000, [agent('b')]));
    expect(log.trackedIds()).toEqual(['b']);
    log.ingest(scene(T0 + 4000, []));
    expect(log.trackedIds()).toEqual([]);
  });

  it('keeps at most `max` lines, dropping the oldest', () => {
    const log = primed([agent('a')], 3);
    for (let i = 1; i <= 5; i++) {
      log.ingest(scene(T0 + i * 1000, [agent('a', { activity: { tool: 'Read', target: `f${i}`, at: T0 + i * 1000 } })]));
    }
    expect(log.lines().map((l) => l.target)).toEqual(['f3', 'f4', 'f5']);
  });
});
