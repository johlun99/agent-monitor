export type RecordingContext = CanvasRenderingContext2D & { calls: number; nanCount: number };

const FONT_PX = /(\d+(?:\.\d+)?)px/;
const isBadPrimitive = (v: unknown) => (typeof v === 'number' && !Number.isFinite(v)) || (typeof v === 'string' && v.includes('NaN'));
const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
/** A bad primitive, or an array / plain object (e.g. setLineDash, roundRect radii) holding one, up to two levels deep. */
function isBad(v: unknown, depth = 2): boolean {
  if (isBadPrimitive(v)) return true;
  if (depth === 0) return false;
  if (Array.isArray(v)) return v.some((x) => isBad(x, depth - 1));
  if (isPlainObject(v)) return Object.values(v).some((x) => isBad(x, depth - 1));
  return false;
}

/**
 * A 2D context for Node tests. Every method call is counted in `calls`; every NaN/Infinity (or a string
 * containing "NaN", e.g. a broken `hsl(...)`) passed to a method or assigned to a property is counted in
 * `nanCount` (arrays and plain objects such as `setLineDash` / `roundRect` radii are inspected too, two levels
 * deep; each bad argument counts once). `measureText` gives width = text.length × font px × 0.6 (10 px when no size is set).
 */
export function createRecordingContext(): RecordingContext {
  const stats = { calls: 0, nanCount: 0 };
  let props: Record<string, unknown> = { font: '10px sans-serif', globalAlpha: 1, canvas: { width: 1, height: 1 } };
  const stack: Record<string, unknown>[] = [];
  const methods = new Map<string, (...a: unknown[]) => unknown>();

  const makeGradient = () => new Proxy({}, {
    get: (_t, name) => (name === 'addColorStop'
      ? (...a: unknown[]) => { stats.calls++; if (a.some(isBad)) stats.nanCount++; }
      : undefined),
  });

  const impl: Record<string, (...a: unknown[]) => unknown> = {
    measureText: (text) => {
      const px = Number(FONT_PX.exec(String(props.font))?.[1] ?? 10);
      return { width: String(text).length * px * 0.6 };
    },
    save: () => { stack.push({ ...props }); },
    restore: () => { const p = stack.pop(); if (p) props = p; },
    createLinearGradient: makeGradient,
    createRadialGradient: makeGradient,
    createConicGradient: makeGradient,
    createPattern: () => ({}),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };

  return new Proxy({} as RecordingContext, {
    get(_t, name) {
      if (typeof name !== 'string') return undefined;
      if (name === 'calls') return stats.calls;
      if (name === 'nanCount') return stats.nanCount;
      if (name in props) return props[name];
      let m = methods.get(name);
      if (!m) {
        m = (...args: unknown[]) => {
          stats.calls++;
          args.forEach((a) => { if (isBad(a)) stats.nanCount++; });
          return impl[name]?.(...args);
        };
        methods.set(name, m);
      }
      return m;
    },
    set(_t, name, value) {
      if (typeof name !== 'string') return true;
      if (isBad(value)) stats.nanCount++;
      props[name] = value;
      return true;
    },
  });
}
