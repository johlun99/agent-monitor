import type { ScenePointer } from '../theme.js';

/** One trail particle. Its look is a function of its age, so the theme draws it without stepping it per frame. */
export interface TrailParticle {
  /** Where it was spawned, CSS px. */
  x: number; y: number;
  /** The mouse's direction there (unit vector; 0,0 when unknown). */
  dx: number; dy: number;
  /** Spawn time and lifetime, ms on the scene clock. Dead slots have born = -Infinity. */
  born: number; life: number;
  /** Stable random 0..1 per particle, for size, drift and so on. */
  r1: number; r2: number;
}

export interface TrailOptions {
  /** Fixed number of slots; the oldest particle is reused when all are taken. */
  cap: number;
  /** Distance between spawns along the mouse path, in units of the view scale `s`. */
  spacing: number;
  /** Lifetime range, ms. Keep the maximum ≤ 1000 so the trail is gone about 1 s after the mouse stops. */
  lifeMs: [number, number];
  /** Spawns per frame at most (a fast flick or a jump never floods the pool). */
  maxPerFrame?: number;
}

export interface Trail {
  readonly cap: number;
  readonly particles: readonly TrailParticle[];
  /** Feeds this frame's pointer (or undefined outside the window); spawns along the path the mouse moved. */
  track(pointer: ScenePointer | undefined, now: number, s: number): void;
  /** Age 0..1 of the particle at `now`, or -1 when it is dead. */
  age(p: TrailParticle, now: number): number;
  /** Number of live particles at the time of the last `track`. */
  live(): number;
  /** Particles drawn in the last render; the theme's draw function sets it. */
  drawn: number;
  clear(): void;
}

/** Test hook every theme with a trail exposes. */
export interface TrailHook {
  trailStats(): { live: number; drawn: number; cap: number };
}

/** No new particles once the mouse has rested this long (a pointer that is merely present spawns nothing). */
const STILL_MS = 200;

const frac = (v: number) => v - Math.floor(v);
const rnd = (i: number, c: number) => frac(Math.sin(i * 127.1 + c * 311.7) * 43758.5453);

/** A fixed pool of trail particles spawned along the mouse path. No allocation after creation. */
export function createTrail(o: TrailOptions): Trail {
  const maxPerFrame = o.maxPerFrame ?? 4;
  const particles: TrailParticle[] = [];
  for (let i = 0; i < o.cap; i++) particles.push({ x: 0, y: 0, dx: 0, dy: 0, born: -Infinity, life: 1, r1: 0, r2: 0 });
  let next = 0;
  let serial = 0;
  let has = false;
  let lx = 0;
  let ly = 0;
  let acc = 0;
  let lastNow = -Infinity;

  const age = (p: TrailParticle, now: number) => {
    const a = (now - p.born) / p.life;
    return a >= 0 && a < 1 ? a : -1;
  };

  return {
    cap: o.cap,
    particles,
    drawn: 0,
    track(pointer, now, s) {
      if (now < lastNow) for (const p of particles) p.born = -Infinity;   // the clock went back: start over
      lastNow = now;
      if (!pointer || !Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) { has = false; return; }
      const { x, y } = pointer;
      if (!has || now - pointer.movedAt > STILL_MS) { has = true; lx = x; ly = y; acc = 0; return; }
      const mx = x - lx;
      const my = y - ly;
      const d = Math.hypot(mx, my);
      if (d === 0) return;
      const step = Math.max(1, o.spacing * s);
      const ux = mx / d;
      const uy = my / d;
      let spawned = 0;
      // spawn at every `step` along the segment from the last position, newest last
      let along = step - acc;
      while (along <= d && spawned < maxPerFrame) {
        const p = particles[next];
        next = (next + 1) % particles.length;
        serial++;
        p.x = lx + ux * along;
        p.y = ly + uy * along;
        p.dx = ux;
        p.dy = uy;
        p.r1 = rnd(serial, 1);
        p.r2 = rnd(serial, 2);
        p.life = o.lifeMs[0] + (o.lifeMs[1] - o.lifeMs[0]) * rnd(serial, 3);
        p.born = now;
        spawned++;
        along += step;
      }
      acc = spawned === maxPerFrame ? 0 : (acc + d) % step;
      lx = x;
      ly = y;
    },
    age,
    live() {
      let n = 0;
      for (const p of particles) if (age(p, lastNow) >= 0) n++;
      return n;
    },
    clear() {
      for (const p of particles) p.born = -Infinity;
      has = false;
      acc = 0;
      this.drawn = 0;
    },
  };
}
