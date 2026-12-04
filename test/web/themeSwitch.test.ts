import { describe, it, expect, vi, afterEach } from 'vitest';
import { keyAction, screenKeyOf, themeForScreen, watchScreen } from '../../src/web/themeSwitch.js';

const mem = (init: Record<string, string> = {}): Storage => {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
};
const url = (q = '') => new URL(`http://127.0.0.1:4317/${q}`);
const stored = mem({ 'ai-monitor.theme.2560x1440': 'terminal', 'ai-monitor.theme.1440x2560': 'reef' });

describe('screen key', () => {
  it('is width x height of the screen, read when called', () => {
    const screen = { width: 1728, height: 1117 };
    expect(screenKeyOf(screen)).toBe('1728x1117');
    screen.width = 1440; screen.height = 2560;
    expect(screenKeyOf(screen)).toBe('1440x2560');
  });
});

describe('themeForScreen', () => {
  it('moving to another screen switches to the theme remembered for it', () => {
    expect(themeForScreen(url(), stored, '2560x1440', '1440x2560', 'terminal')).toBe('reef');
  });

  it('a screen without a remembered theme gets the default', () => {
    expect(themeForScreen(url(), stored, '2560x1440', '1728x1117', 'terminal')).toBe('deepsea');
  });

  it('the same screen (a plain resize) changes nothing', () => {
    expect(themeForScreen(url(), stored, '2560x1440', '2560x1440', 'deepsea')).toBeUndefined();
  });

  it('nothing to do when the new screen already shows its theme', () => {
    expect(themeForScreen(url(), stored, '2560x1440', '1440x2560', 'reef')).toBeUndefined();
  });

  it('a ?theme in the URL always wins', () => {
    expect(themeForScreen(url('?theme=constellation'), stored, '2560x1440', '1440x2560', 'constellation')).toBeUndefined();
  });

  it('works without storage', () => {
    expect(themeForScreen(url(), undefined, '2560x1440', '1440x2560', 'reef')).toBe('deepsea');
  });
});

describe('keyAction', () => {
  const key = (k: string, o: Partial<{ repeat: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}) =>
    ({ key: k, repeat: false, metaKey: false, ctrlKey: false, altKey: false, ...o });

  it('1–4 pick a theme, T cycles, S toggles the simulator', () => {
    expect(keyAction(key('1'), 'reef')).toEqual({ kind: 'theme', id: 'deepsea' });
    expect(keyAction(key('4'), 'deepsea')).toEqual({ kind: 'theme', id: 'reef' });
    expect(keyAction(key('t'), 'deepsea')).toEqual({ kind: 'theme', id: 'terminal' });
    expect(keyAction(key('T'), 'reef')).toEqual({ kind: 'theme', id: 'deepsea' });
    expect(keyAction(key('t'), 'debug')).toEqual({ kind: 'theme', id: 'deepsea' });
    expect(keyAction(key('s'), 'deepsea')).toEqual({ kind: 'sim' });
  });

  it('U toggles the usage panel, in either case', () => {
    expect(keyAction(key('u'), 'terminal')).toEqual({ kind: 'usage' });
    expect(keyAction(key('U'), 'reef')).toEqual({ kind: 'usage' });
    expect(keyAction(key('u'), undefined)).toEqual({ kind: 'usage' });
    expect(keyAction(key('u', { repeat: true }), 'terminal')).toBeUndefined();
    expect(keyAction(key('u', { metaKey: true }), 'terminal')).toBeUndefined();
    expect(keyAction(key('u', { ctrlKey: true }), 'terminal')).toBeUndefined();
    expect(keyAction(key('u', { altKey: true }), 'terminal')).toBeUndefined();
  });

  it('ignores auto-repeat and modified keys', () => {
    expect(keyAction(key('2', { repeat: true }), 'deepsea')).toBeUndefined();
    expect(keyAction(key('t', { repeat: true }), 'deepsea')).toBeUndefined();
    expect(keyAction(key('s', { repeat: true }), 'deepsea')).toBeUndefined();
    expect(keyAction(key('1', { metaKey: true }), 'reef')).toBeUndefined();
    expect(keyAction(key('1', { ctrlKey: true }), 'reef')).toBeUndefined();
    expect(keyAction(key('1', { altKey: true }), 'reef')).toBeUndefined();
  });

  it('other keys do nothing', () => {
    expect(keyAction(key('5'), 'deepsea')).toBeUndefined();
    expect(keyAction(key('0'), 'deepsea')).toBeUndefined();
    expect(keyAction(key('x'), 'deepsea')).toBeUndefined();
  });
});

describe('watchScreen (a move to another screen without any resize)', () => {
  afterEach(() => vi.useRealTimers());

  function setup(withTarget = true) {
    vi.useFakeTimers();
    const screen = { width: 2560, height: 1440 };
    const listeners: (() => void)[] = [];
    const target = withTarget ? {
      addEventListener: (_t: string, l: () => void) => { listeners.push(l); },
      removeEventListener: (_t: string, l: () => void) => { listeners.splice(listeners.indexOf(l), 1); },
    } : undefined;
    const changes: [string, string][] = [];
    const stop = watchScreen(() => screenKeyOf(screen), (prev, next) => changes.push([prev, next]), { target });
    return { screen, listeners, changes, stop };
  }

  it('the 2 s check notices a new screen size once', () => {
    const w = setup();
    vi.advanceTimersByTime(4000);
    expect(w.changes).toEqual([]);
    w.screen.width = 1440; w.screen.height = 2560;
    vi.advanceTimersByTime(1999);
    expect(w.changes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(w.changes).toEqual([['2560x1440', '1440x2560']]);
    vi.advanceTimersByTime(6000);
    expect(w.changes).toHaveLength(1);
    w.stop();
  });

  it('the screen change event checks at once; stop ends both', () => {
    const w = setup();
    expect(w.listeners).toHaveLength(1);
    w.screen.width = 1728; w.screen.height = 1117;
    w.listeners[0]();
    expect(w.changes).toEqual([['2560x1440', '1728x1117']]);
    w.stop();
    expect(w.listeners).toHaveLength(0);
    w.screen.width = 1440; w.screen.height = 2560;
    vi.advanceTimersByTime(10_000);
    expect(w.changes).toHaveLength(1);
  });

  it('works without a change event (timer only)', () => {
    const w = setup(false);
    w.screen.width = 1728; w.screen.height = 1117;
    vi.advanceTimersByTime(2000);
    expect(w.changes).toEqual([['2560x1440', '1728x1117']]);
    w.stop();
  });
});
