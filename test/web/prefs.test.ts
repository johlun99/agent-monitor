import { describe, it, expect } from 'vitest';
import { loadUsagePanel, resolveThemeId, saveThemeId, saveUsagePanel } from '../../src/web/prefs.js';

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
const throwing = {
  getItem() { throw new Error('denied'); },
  setItem() { throw new Error('denied'); },
} as unknown as Storage;
const url = (q = '') => new URL(`http://127.0.0.1:5173/${q}`);

describe('prefs', () => {
  it('the URL ?theme= wins over storage', () => {
    const s = mem({ 'ai-monitor.theme.2560x1440': 'reef' });
    expect(resolveThemeId(url('?theme=terminal'), s, '2560x1440')).toBe('terminal');
  });
  it('falls back to localStorage keyed by screen size, then deepsea', () => {
    const s = mem({ 'ai-monitor.theme.2560x1440': 'reef' });
    expect(resolveThemeId(url(), s, '2560x1440')).toBe('reef');
    expect(resolveThemeId(url(), s, '1440x2560')).toBe('deepsea');
    expect(resolveThemeId(url(), undefined, '1440x2560')).toBe('deepsea');
  });
  it('accepts the debug theme from the URL', () => {
    expect(resolveThemeId(url('?theme=debug'), undefined, 'x')).toBe('debug');
  });
  it('invalid values give the default', () => {
    const s = mem({ 'ai-monitor.theme.a': 'nope' });
    expect(resolveThemeId(url('?theme=nope'), s, 'a')).toBe('deepsea');
    expect(resolveThemeId(url('?theme=constellation&x=1'), mem({ 'ai-monitor.theme.a': 'nope' }), 'a')).toBe('constellation');
  });
  it('a throwing storage does not crash', () => {
    expect(resolveThemeId(url(), throwing, 'a')).toBe('deepsea');
    expect(() => saveThemeId(throwing, 'a', 'reef')).not.toThrow();
  });
  it('saveThemeId stores under the screen key', () => {
    const s = mem();
    saveThemeId(s, '1728x1117', 'terminal');
    expect(s.getItem('ai-monitor.theme.1728x1117')).toBe('terminal');
    expect(() => saveThemeId(undefined, 'a', 'reef')).not.toThrow();
  });
});

describe('usage panel pref', () => {
  it('is on by default, also without storage', () => {
    expect(loadUsagePanel(mem())).toBe(true);
    expect(loadUsagePanel(undefined)).toBe(true);
  });
  it('remembers the choice under ai-monitor.usagePanel', () => {
    const s = mem();
    saveUsagePanel(s, false);
    expect(s.getItem('ai-monitor.usagePanel')).toBe('0');
    expect(loadUsagePanel(s)).toBe(false);
    saveUsagePanel(s, true);
    expect(loadUsagePanel(s)).toBe(true);
  });
  it('survives a storage that throws', () => {
    expect(loadUsagePanel(throwing)).toBe(true);
    expect(() => saveUsagePanel(throwing, false)).not.toThrow();
    expect(() => saveUsagePanel(undefined, false)).not.toThrow();
  });
});
