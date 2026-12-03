import type { Viewport } from '../../layout/viewport.js';
import { drawSeaLabelBlend, easeSeaLabel, newSeaLabel } from '../deepsea/labels.js';
import { fadeAlpha } from '../shared/fade.js';
import { lookBlend, newParkMemo, trackParked, type LookBlend } from '../shared/look.js';
import { createTrail, type TrailHook } from '../shared/trail.js';
import { registerTheme } from '../store.js';
import type { Scene, SceneAgent, Theme, ThemeEnv } from '../theme.js';
import { createGlowCache, type PlanetLook } from './glow.js';
import { drawEmptyNotice, drawOfflineVeil, drawSpaceHud } from './hud.js';
import { drawProjectName, placeStarLabels, starFontSize } from './labels.js';
import { drawMoons, drawPlanet, drawTrail, LOOK_SCALE, newTrail, pushTrail } from './planet.js';
import { createSpaceBackground, type SpaceBackground } from './space.js';
import { planConstellation } from './layout.js';
import { angleDiff, hashPhase, lookOf, orbitSpeed, type Planet, type Slot, type Sys } from './state.js';
import { drawOrbits, drawSun, SYSTEM_TILT } from './system.js';
import { CONSTELLATION_CURSOR } from './cursor.js';
import { drawSparkTrail, SPARK_TRAIL } from './sparks.js';

export { hudParts } from './hud.js';

/** Planets keep moving, so labels are re-placed often; their offsets ease, so this never jitters. */
const LABEL_REFRESH_S = 0.25;
const TAU = Math.PI * 2;
/** Planets in front of the sun are drawn a little larger, behind it a little smaller. */
const DEPTH = 0.12;

/** The constellation theme, plus test hooks. */
export interface ConstellationTheme extends Theme, TrailHook {
  /** Ids the theme currently keeps per-agent state for. */
  trackedIds(): string[];
  /** A planet's angle and eased orbit radius, and its system's far orbit (for tests). */
  planetOf(id: string): { angle: number; orbit: number; farOrbit: number } | undefined;
}

/**
 * Konstellationen: one solar system per project in a grid that adapts to the screen. The sun glows in the
 * project hue; its agents orbit as planets. Working planets race round with comet tails, waiting ones stop with
 * pulsing amber rings, idle ones are grey and slow, and parked ones rest small and dim on a far orbit at the edge
 * of the cell. Sub-agents are moons.
 */
export function createConstellationTheme(): ConstellationTheme {
  let view: Viewport = { w: 1, h: 1, dpr: 1, orientation: 'landscape', s: 1 / 360 };
  let space: SpaceBackground | undefined;
  const glows = createGlowCache();
  const planets = new Map<string, Planet>();
  const systems = new Map<string, Sys>();
  let slots = new Map<string, Slot>();
  let layoutKey = '';
  let viewDirty = true;
  let snap = false;
  let placedAt = -Infinity;
  let labelsDirty = true;
  let frame = 0;
  let fs = 12;
  const draw: SceneAgent[] = [];
  const fade: LookBlend = { blend: 1, prevState: 'idle', prevParked: false };   // reused by lookBlend
  const order = new Map<string, number>();
  const radii = new Float32Array(64);

  function relayout(scene: Scene) {
    let key = '';
    for (const a of scene.agents) if (a.leavingSince === undefined) key += `${a.id}:${a.project}:${a.parked && a.state === 'waiting'}|`;
    if (key === layoutKey && !viewDirty) return;
    layoutKey = key;
    snap = viewDirty;
    viewDirty = false;
    labelsDirty = true;
    const plan = planConstellation(scene, view);
    slots = plan.slots;
    for (const gr of plan.systems) {
      const geo = gr.geo;
      let sys = systems.get(gr.name);
      if (!sys) {
        sys = {
          name: gr.name, hue: gr.hue, phase: hashPhase(gr.name), nameColor: `hsl(${Math.round(gr.hue)} 65% 82%)`,
          x: geo.sun.x, y: geo.sun.y, sunR: geo.sunR, rmax: geo.rmax, outer: geo.outer, far: geo.farOrbit, planetR: geo.planetR,
          geo, energy: 0.6, energyTarget: 0.6, alpha: 0, hasParked: false, seen: frame,
        };
        systems.set(gr.name, sys);
      }
      sys.geo = geo;
      sys.hasParked = gr.parked > 0;
    }
  }

  function updateSystems(k: number, ke: number) {
    for (const [name, sys] of systems) {
      if (sys.seen !== frame) { systems.delete(name); continue; }
      const geo = sys.geo;
      const f = snap ? 1 : k;
      sys.x += (geo.sun.x - sys.x) * f;
      sys.y += (geo.sun.y - sys.y) * f;
      sys.sunR += (geo.sunR - sys.sunR) * f;
      sys.rmax += (geo.rmax - sys.rmax) * f;
      sys.outer += (geo.outer - sys.outer) * f;
      sys.far += (geo.farOrbit - sys.far) * f;
      sys.planetR += (geo.planetR - sys.planetR) * f;
      sys.energy += (sys.energyTarget - sys.energy) * ke;
    }
  }

  function updatePlanet(a: SceneAgent, sys: Sys, now: number, dt: number) {
    const slot = slots.get(a.id);
    let p = planets.get(a.id);
    const look = lookOf(a);
    if (!p) {
      if (!slot) return;   // leaving before it was ever seen
      const phase = hashPhase(a.id);
      p = {
        ...newSeaLabel(), project: a.project, hue: a.hue, phase, angle: slot.parkAngle ?? phase * 0.6283,
        speed: orbitSpeed(look, slot.k), orbit: slot.orbit, r: sys.planetR * LOOK_SCALE[look], x: sys.x, y: sys.y,
        trail: newTrail(), trailHead: `hsla(${Math.round(a.hue)} 100% 80% / 0.85)`, trailTail: `hsla(${Math.round(a.hue)} 100% 70% / 0)`,
        seen: frame, park: newParkMemo(a.parked),
      };
      planets.set(a.id, p);
      labelsDirty = true;
    }
    p.seen = frame;
    trackParked(p.park, a.parked, now);
    const kSpeed = 1 - Math.exp(-1.5 * dt);
    const kOrbit = snap ? 1 : 1 - Math.exp(-1.6 * dt);
    if (slot) {
      p.speed += (orbitSpeed(look, slot.k) - p.speed) * kSpeed;
      p.orbit += (slot.orbit - p.orbit) * kOrbit;
      if (slot.parkAngle !== undefined) p.angle += angleDiff(p.angle, slot.parkAngle) * (1 - Math.exp(-1.2 * dt));
    }
    p.angle += p.speed * dt;
    if (p.angle > TAU) p.angle -= TAU;
    else if (p.angle < 0) p.angle += TAU;
    p.r += (sys.planetR * LOOK_SCALE[look] - p.r) * (snap ? 1 : 1 - Math.exp(-3 * dt));
    p.x = sys.x + Math.cos(p.angle) * p.orbit;
    p.y = sys.y + Math.sin(p.angle) * p.orbit * SYSTEM_TILT;
    if (snap) p.trail.len = 0;
    pushTrail(p.trail, p.x, p.y, look === 'working', dt);
    easeSeaLabel(p, 1 - Math.exp(-6 * dt), 1 - Math.exp(-5 * dt));
  }

  function drawAgent(g: CanvasRenderingContext2D, a: SceneAgent, sys: Sys, now: number, t: number) {
    const p = planets.get(a.id)!;
    const alpha = fadeAlpha(a, now);
    const r = p.r * (1 + DEPTH * Math.sin(p.angle));
    drawTrail(g, p.trail, p.x, p.y, r, p.trailHead, p.trailTail, alpha);
    const { blend, prevState, prevParked } = lookBlend(a, p.park, now, fade);
    if (blend < 1) {
      // cross-fade from the previous look so a state change or the parked flip never snaps
      const prev: PlanetLook = lookOf({ state: prevState, parked: prevParked });
      drawPlanet(g, glows, p.x, p.y, r, sys.x, sys.y, prev, p.hue, alpha * (1 - blend), t, p.phase);
    }
    drawPlanet(g, glows, p.x, p.y, r, sys.x, sys.y, lookOf(a), p.hue, alpha * blend, t, p.phase);
    let moons = 0;
    for (const sa of a.subagents) if (sa.active) moons++;
    drawMoons(g, p.x, p.y, r, moons, glows.get(g, 'moon', p.hue), alpha, t, p.phase);
  }

  const trail = createTrail(SPARK_TRAIL);

  return {
    id: 'constellation',
    name: 'Konstellationen',
    cursor: CONSTELLATION_CURSOR,
    init(env: ThemeEnv) {
      space = createSpaceBackground(env);
      space.resize(view);
      planets.clear();
      systems.clear();
      glows.clear();
      layoutKey = '';
      viewDirty = true;
    },
    resize(v) {
      view = v;
      space?.resize(v);
      viewDirty = true;
    },
    update(scene, dt) {
      trail.track(scene.pointer, scene.now, view.s);
      frame++;
      relayout(scene);
      for (const sys of systems.values()) sys.energyTarget = 0.35;
      for (const a of scene.agents) {
        const sys = systems.get(a.project);
        if (!sys) continue;
        sys.seen = frame;
        const e = a.state === 'working' ? 1 : a.state === 'waiting' && !a.parked ? 0.7 : 0.35;
        if (a.leavingSince === undefined && e > sys.energyTarget) sys.energyTarget = e;
      }
      updateSystems(1 - Math.exp(-1.6 * dt), 1 - Math.exp(-1 * dt));
      for (const a of scene.agents) {
        const sys = systems.get(a.project);
        if (sys) updatePlanet(a, sys, scene.now, dt);
      }
      for (const [id, p] of planets) if (p.seen !== frame) planets.delete(id);
      snap = false;
    },
    render(g, scene, t) {
      if (!space) return;
      space.render(g, t);
      let minR = Infinity;
      for (const sys of systems.values()) {
        sys.alpha = 0;
        if (sys.geo.orbits.length + (sys.hasParked ? 1 : 0) > 0) minR = Math.min(minR, sys.planetR);
      }
      fs = starFontSize(minR === Infinity ? 0 : minR, view.s);

      draw.length = 0;
      for (const a of scene.agents) {
        const sys = systems.get(a.project);
        if (!sys || !planets.has(a.id)) continue;
        sys.alpha = Math.max(sys.alpha, fadeAlpha(a, scene.now));
        draw.push(a);
      }
      order.clear();
      for (const name of systems.keys()) order.set(name, order.size);
      draw.sort((p, q) => order.get(p.project)! - order.get(q.project)!
        || Math.sin(planets.get(p.id)!.angle) - Math.sin(planets.get(q.id)!.angle));

      if (labelsDirty || t - placedAt > LABEL_REFRESH_S || t < placedAt) {
        placeStarLabels(g, scene, planets, systems, fs, view);
        placedAt = t;
        labelsDirty = false;
      }

      // per system, back to front: orbits, planets behind the sun, the sun, planets in front of it
      let i = 0;
      for (const sys of systems.values()) {
        const start = i;
        let n = 0;
        while (i < draw.length && draw[i].project === sys.name) {
          if (n < radii.length && lookOf(draw[i]) !== 'parked') radii[n++] = planets.get(draw[i].id)!.orbit;
          i++;
        }
        drawOrbits(g, sys.x, sys.y, radii, n, sys.hasParked ? sys.far : 0, sys.alpha, view.s);
        let j = start;
        while (j < i && Math.sin(planets.get(draw[j].id)!.angle) < 0) drawAgent(g, draw[j++], sys, scene.now, t);
        drawSun(g, glows, sys.x, sys.y, sys.sunR, sys.hue, sys.energy, sys.alpha, t, sys.phase);
        while (j < i) drawAgent(g, draw[j++], sys, scene.now, t);
      }
      for (const sys of systems.values()) drawProjectName(g, sys, fs);
      for (const a of draw) {
        const p = planets.get(a.id)!;
        const { blend, prevState, prevParked } = lookBlend(a, p.park, scene.now, fade);
        drawSeaLabelBlend(g, p, p.x, p.y, lookOf(a), lookOf({ state: prevState, parked: prevParked }), blend, fadeAlpha(a, scene.now), fs, view);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';

      drawSparkTrail(g, trail, scene.now, view.s);
      if (scene.offline) drawOfflineVeil(g, view);
      drawSpaceHud(g, scene, view);
      if (scene.agents.length === 0 && !scene.loading) drawEmptyNotice(g, view);
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      g.globalAlpha = 1;
    },
    dispose() {
      trail.clear();
      planets.clear();
      systems.clear();
      slots.clear();
      glows.clear();
      space = undefined;
    },
    trackedIds: () => [...planets.keys()],
    trailStats: () => ({ live: trail.live(), drawn: trail.drawn, cap: trail.cap }),
    planetOf(id) {
      const p = planets.get(id);
      const sys = p && systems.get(p.project);
      return p && sys ? { angle: p.angle, orbit: p.orbit, farOrbit: sys.far } : undefined;
    },
  };
}

registerTheme(createConstellationTheme);
