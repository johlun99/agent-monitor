import { describe, it, expect, vi } from 'vitest';
import { createThemeHost } from '../../src/web/themeHost.js';
import type { Theme, ThemeEnv, ThemeFactory, ThemeId } from '../../src/web/themes/theme.js';
import { makeViewport } from '../../src/web/layout/viewport.js';

const env = {} as ThemeEnv;
const view = makeViewport(100, 100, 1);

function fake(id: ThemeId, o: { initThrows?: boolean; resizeThrows?: boolean } = {}) {
  const t = {
    id, name: id,
    init: vi.fn(() => { if (o.initThrows) throw new Error('init failed'); }),
    resize: vi.fn(() => { if (o.resizeThrows) throw new Error('resize failed'); }),
    update: vi.fn(), render: vi.fn(), dispose: vi.fn(),
  } satisfies Theme;
  return { t, factory: (() => t) as ThemeFactory };
}

function host(map: Partial<Record<ThemeId, ThemeFactory>>) {
  return createThemeHost({
    env, view: () => view, log: () => {},
    getFactory(id) { const f = map[id]; if (!f) throw new Error(`Theme not registered: ${id}`); return f; },
  });
}

describe('theme host', () => {
  it('activates a theme with init and resize and disposes the previous one', () => {
    const a = fake('deepsea'); const b = fake('terminal');
    const h = host({ deepsea: a.factory, terminal: b.factory, debug: fake('debug').factory });
    expect(h.set('deepsea')).toBe('deepsea');
    expect(a.t.init).toHaveBeenCalledWith(env);
    expect(a.t.resize).toHaveBeenCalledWith(view);
    expect(h.set('terminal')).toBe('terminal');
    expect(a.t.dispose).toHaveBeenCalledTimes(1);
    expect(h.current()).toBe(b.t);
  });

  it('falls back to debug when the first theme is not registered', () => {
    const d = fake('debug');
    const h = host({ debug: d.factory });
    expect(h.set('deepsea')).toBe('debug');
    expect(h.current()).toBe(d.t);
  });

  it('keeps the previous theme when a later one is not registered', () => {
    const a = fake('deepsea');
    const h = host({ deepsea: a.factory, debug: fake('debug').factory });
    h.set('deepsea');
    expect(h.set('reef')).toBe('deepsea');
    expect(h.current()).toBe(a.t);
    expect(a.t.dispose).not.toHaveBeenCalled();
  });

  it('a failing init/resize never leaves the host without a theme', () => {
    for (const bad of [{ initThrows: true }, { resizeThrows: true }]) {
      const a = fake('deepsea'); const broken = fake('terminal', bad);
      const h = host({ deepsea: a.factory, terminal: broken.factory, debug: fake('debug').factory });
      h.set('deepsea');
      expect(h.set('terminal')).toBe('deepsea');
      expect(h.current()).toBe(a.t);
      expect(a.t.dispose).not.toHaveBeenCalled();
      expect(broken.t.dispose).toHaveBeenCalledTimes(1);   // the half-initialised theme is cleaned up

      const first = host({ terminal: broken.factory, debug: fake('debug').factory });
      expect(first.set('terminal')).toBe('debug');
      expect(first.current()?.id).toBe('debug');
    }
  });

  it('applies the theme cursor on switch and falls back to default', () => {
    const body = { style: { cursor: '' } };
    const a = { ...fake('deepsea').t, cursor: 'url("data:image/svg+xml,a") 1 1, auto' };
    const b = fake('terminal', { initThrows: true });
    const d = fake('debug');
    const h = createThemeHost({
      env, view: () => view, log: () => {}, body,
      getFactory(id) {
        const f = ({ deepsea: () => a, terminal: b.factory, debug: d.factory } as Partial<Record<ThemeId, ThemeFactory>>)[id];
        if (!f) throw new Error(`Theme not registered: ${id}`);
        return f;
      },
    });
    // a broken first theme falls back to debug, which has no cursor of its own
    expect(h.set('terminal')).toBe('debug');
    expect(body.style.cursor).toBe('default');
    expect(h.set('deepsea')).toBe('deepsea');
    expect(body.style.cursor).toBe(a.cursor);
    // a failed switch keeps the previous theme and its cursor
    expect(h.set('terminal')).toBe('deepsea');
    expect(body.style.cursor).toBe(a.cursor);
    expect(h.set('debug')).toBe('debug');
    expect(body.style.cursor).toBe('default');
  });

  it('setting the active theme again keeps it running (no restart, no dispose)', () => {
    let made = 0;
    const a = fake('deepsea');
    const h = host({ deepsea: () => { made++; return a.t; }, debug: fake('debug').factory });
    expect(h.set('deepsea')).toBe('deepsea');
    expect(h.set('deepsea')).toBe('deepsea');
    expect(h.set('deepsea')).toBe('deepsea');
    expect(made).toBe(1);
    expect(a.t.init).toHaveBeenCalledTimes(1);
    expect(a.t.dispose).not.toHaveBeenCalled();
    expect(h.current()).toBe(a.t);
  });

  it('resize forwards to the current theme', () => {
    const a = fake('deepsea');
    const h = host({ deepsea: a.factory });
    h.set('deepsea');
    const v2 = makeViewport(200, 100, 2);
    h.resize(v2);
    expect(a.t.resize).toHaveBeenLastCalledWith(v2);
  });
});
