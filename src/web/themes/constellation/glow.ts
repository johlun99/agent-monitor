// Cached fills for suns and planets. Gradients are built once per (kind, hue) in unit coordinates (centre 0,0,
// radius 1); callers translate/scale/rotate to draw them, so nothing is allocated per frame.

/** Amber `hsl(38 100% 62%)` (AMBER in shared/color.ts), as a hue, for the waiting and parked looks. */
const AMBER_H = 38;

export type PlanetLook = 'working' | 'waiting' | 'idle' | 'parked';

export type GlowKind =
  | 'halo' | 'corona' | 'core' | 'moon'
  | `glow-${PlanetLook}` | `body-${PlanetLook}`;

const KINDS: GlowKind[] = [
  'halo', 'corona', 'core', 'moon',
  'glow-working', 'glow-waiting', 'glow-idle', 'glow-parked',
  'body-working', 'body-waiting', 'body-idle', 'body-parked',
];
const KIND_INDEX = new Map(KINDS.map((k, i) => [k, i]));

type Stops = [number, string][];

/** Colour stops of the glow around a planet (additive), per look. */
function glowStops(look: PlanetLook, h: number): Stops {
  switch (look) {
    case 'working': return [[0, `hsla(${h} 100% 86% / 0.95)`], [0.28, `hsla(${h} 95% 66% / 0.42)`], [0.62, `hsla(${h} 90% 56% / 0.1)`], [1, `hsla(${h} 90% 55% / 0)`]];
    case 'idle': return [[0, `hsla(${h} 12% 78% / 0.32)`], [0.4, `hsla(${h} 10% 65% / 0.08)`], [1, `hsla(${h} 10% 60% / 0)`]];
    case 'waiting': return [[0, `hsla(${AMBER_H} 100% 76% / 1)`], [0.3, `hsla(${AMBER_H} 100% 62% / 0.5)`], [0.65, `hsla(${AMBER_H} 100% 58% / 0.12)`], [1, `hsla(${AMBER_H} 100% 55% / 0)`]];
    case 'parked': return [[0, `hsla(${AMBER_H} 60% 58% / 0.26)`], [0.45, `hsla(${AMBER_H} 55% 50% / 0.06)`], [1, `hsla(${AMBER_H} 50% 45% / 0)`]];
  }
}

/** Lit sphere: bright on the side facing the sun (+x), dark on the night side. */
function bodyStops(look: PlanetLook, h: number): Stops {
  switch (look) {
    case 'working': return [[0, `hsl(${h} 100% 92%)`], [0.45, `hsl(${h} 88% 64%)`], [1, `hsl(${h} 70% 20%)`]];
    case 'idle': return [[0, `hsl(${h} 10% 80%)`], [0.45, `hsl(${h} 7% 50%)`], [1, `hsl(${h} 6% 16%)`]];
    case 'waiting': return [[0, `hsl(${AMBER_H} 100% 90%)`], [0.45, `hsl(${AMBER_H} 100% 62%)`], [1, `hsl(${AMBER_H} 85% 24%)`]];
    case 'parked': return [[0, `hsl(${AMBER_H} 55% 66%)`], [0.45, `hsl(${AMBER_H} 48% 42%)`], [1, `hsl(${AMBER_H} 40% 14%)`]];
  }
}

export interface GlowCache {
  /** The fill for `kind` in `hue` (amber looks ignore the hue). Built on first use. */
  get(g: CanvasRenderingContext2D, kind: GlowKind, hue: number): CanvasGradient | string;
  clear(): void;
}

export function createGlowCache(): GlowCache {
  const cache = new Map<number, CanvasGradient | string>();

  function build(g: CanvasRenderingContext2D, kind: GlowKind, h: number): CanvasGradient | string {
    const radial = (stops: Stops, x0 = 0, x1 = 0, r0 = 0) => {
      const gr = g.createRadialGradient(x0, 0, r0, x1, 0, 1);
      for (const [o, c] of stops) gr.addColorStop(o, c);
      return gr;
    };
    switch (kind) {
      case 'halo': return radial([[0, `hsla(${h} 90% 62% / 0.2)`], [0.35, `hsla(${h} 90% 55% / 0.06)`], [1, `hsla(${h} 90% 50% / 0)`]]);
      case 'corona': return radial([
        [0, `hsla(${h} 100% 97% / 1)`], [0.13, `hsla(${h} 100% 80% / 0.9)`], [0.32, `hsla(${h} 95% 62% / 0.33)`],
        [0.65, `hsla(${h} 90% 55% / 0.07)`], [1, `hsla(${h} 90% 50% / 0)`],
      ]);
      case 'core': return radial([[0, 'rgb(255,255,250)'], [0.55, `hsl(${h} 100% 94%)`], [1, `hsl(${h} 100% 80%)`]]);
      case 'moon': return `hsl(${h} 70% 88%)`;
      default: {
        const look = kind.slice(5) as PlanetLook;
        if (kind.startsWith('glow-')) return radial(glowStops(look, h));
        return radial(bodyStops(look, h), 0.45, 0.12, 0.04);
      }
    }
  }

  return {
    get(g, kind, hue) {
      const amber = kind.endsWith('waiting') || kind.endsWith('parked');
      const h = amber ? 0 : Math.round(hue) % 360;
      const key = KIND_INDEX.get(kind)! * 360 + h;
      let v = cache.get(key);
      if (v === undefined) {
        v = build(g, kind, h);
        cache.set(key, v);
      }
      return v;
    },
    clear() { cache.clear(); },
  };
}
