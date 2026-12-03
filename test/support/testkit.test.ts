import { describe, it, expect } from 'vitest';
import { createRecordingContext } from './fakeCanvas.js';
import { runThemeSmoke } from './themeSmoke.js';
import type { Scene, Theme, ThemeEnv } from '../../src/web/themes/theme.js';

describe('testkit', () => {
  it('measureText is length x font px x 0.6, default 10px', () => {
    const g = createRecordingContext();
    expect(g.measureText('abcde').width).toBeCloseTo(30);
    g.font = '12px Menlo, monospace';
    expect(g.measureText('abcde').width).toBeCloseTo(36);
    g.font = 'bold 20.5px sans-serif';
    expect(g.measureText('ab').width).toBeCloseTo(24.6);
  });
  it('counts calls and NaN arguments / values', () => {
    const g = createRecordingContext();
    g.beginPath(); g.arc(1, 2, 3, 0, 6.28);
    expect(g.calls).toBe(2);
    expect(g.nanCount).toBe(0);
    g.arc(NaN, 2, 3, 0, 1);
    g.globalAlpha = NaN;
    g.fillStyle = 'hsl(NaN 50% 50%)';
    g.createLinearGradient(0, 0, Infinity, 1).addColorStop(0, 'red');
    expect(g.nanCount).toBe(4);
  });
  it('save/restore restore the font', () => {
    const g = createRecordingContext();
    g.font = '20px x';
    g.save(); g.font = '10px x'; g.restore();
    expect(g.measureText('a').width).toBeCloseTo(12);
  });
  it('runThemeSmoke fails for a theme that draws NaN', () => {
    const bad = (): Theme => ({
      id: 'debug', name: 'bad', init() {}, resize() {}, update() {},
      render(g) { g.fillRect(NaN, 0, 1, 1); }, dispose() {},
    });
    expect(() => runThemeSmoke(bad, { frames: 3, counts: [1] })).toThrow();
  });
  it('runThemeSmoke fails for a theme that throws', () => {
    const bad = (): Theme => ({
      id: 'debug', name: 'bad', init() {}, resize() {}, update() { throw new Error('boom'); },
      render() {}, dispose() {},
    });
    expect(() => runThemeSmoke(bad, { frames: 3, counts: [1] })).toThrow('boom');
  });
  it('counts NaN inside arrays and plain objects (one level deep)', () => {
    const g = createRecordingContext();
    g.setLineDash([4, NaN]);
    g.roundRect(0, 0, 10, 10, [1, 2, NaN, 4]);
    g.roundRect(0, 0, 10, 10, { x: NaN, y: 1 });
    g.setLineDash([4, 2]);
    g.roundRect(0, 0, 10, 10, [1, 2]);
    expect(g.nanCount).toBe(3);
  });
  it('runThemeSmoke fails when NaN is drawn into an offscreen layer', () => {
    const bad = (): Theme => {
      let layer: ReturnType<ThemeEnv['createLayer']>;
      return {
        id: 'debug', name: 'bad', init(env) { layer = env.createLayer(10, 10); }, resize() {}, update() {},
        render(g) { g.fillRect(0, 0, 1, 1); layer.ctx.fillRect(NaN, 0, 1, 1); }, dispose() {},
      };
    };
    expect(() => runThemeSmoke(bad, { frames: 3, counts: [1] })).toThrow(/NaN/);
  });
  it('the default run drops a removed agent for good and reaches simulator state changes', () => {
    const runs: Scene[][] = [];
    const probe = (): Theme => {
      const seen: Scene[] = [];
      runs.push(seen);
      return { id: 'debug', name: 'probe', init() {}, resize() {}, update(scene) { seen.push(scene); }, render(g) { g.fillRect(0, 0, 1, 1); }, dispose() {} };
    };
    runThemeSmoke(probe, { counts: [6] });
    expect(runs.length).toBe(3);
    for (const seen of runs) {
      expect(seen.some((s) => s.agents.some((a) => a.leavingSince !== undefined))).toBe(true);
      const last = seen[seen.length - 1];
      expect(last.agents.every((a) => a.leavingSince === undefined)).toBe(true);
      expect(last.agents).toHaveLength(3);
      const changes = new Set(seen.flatMap((s) => s.agents.filter((a) => a.prevState !== undefined).map((a) => `${a.id}@${a.stateChangedAt}`)));
      // runThemeSmoke itself asserts that the simulator made >= 2 changes; some of them hit agents removed later
      expect(changes.size).toBeGreaterThanOrEqual(1);
    }
  });
});
