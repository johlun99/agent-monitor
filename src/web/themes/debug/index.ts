import { AMBER } from '../../../shared/color.js';
import { FADE_OUT_MS } from '../../../shared/model.js';
import type { Viewport } from '../../layout/viewport.js';
import { registerTheme } from '../store.js';
import type { Scene, SceneAgent, Theme } from '../theme.js';

const MONO = 'Menlo, "SF Mono", monospace';
const FADE_IN_MS = 600;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Plain circles with names: the minimum a theme must do, used to exercise the runtime and the test kit. */
export function createDebugTheme(): Theme {
  let view: Viewport = { w: 1, h: 1, dpr: 1, orientation: 'landscape', s: 1 / 360 };
  const pos = new Map<string, { x: number; y: number }>();

  const target = (i: number, n: number) => {
    const cols = Math.max(1, Math.ceil(Math.sqrt((n * view.w) / Math.max(1, view.h))));
    const rows = Math.max(1, Math.ceil(n / cols));
    const cw = view.w / cols;
    const ch = (view.h * 0.84) / rows;
    return { x: (i % cols + 0.5) * cw, y: view.h * 0.08 + (Math.floor(i / cols) + 0.5) * ch };
  };

  const alpha = (a: SceneAgent, now: number) => {
    const inA = clamp01((now - a.appearedAt) / FADE_IN_MS);
    const outA = a.leavingSince === undefined ? 1 : 1 - clamp01((now - a.leavingSince) / FADE_OUT_MS);
    return inA * outA;
  };

  return {
    id: 'debug',
    name: 'Debug',
    init() { pos.clear(); },
    resize(v) { view = v; },
    update(scene, dt) {
      const live = scene.agents;
      const k = 1 - Math.exp(-6 * dt);   // frame-rate independent easing
      live.forEach((a, i) => {
        const t = target(i, live.length);
        const p = pos.get(a.id);
        if (!p) pos.set(a.id, { x: t.x, y: t.y });   // appears in place and fades in; no jump
        else { p.x += (t.x - p.x) * k; p.y += (t.y - p.y) * k; }
      });
      for (const id of pos.keys()) if (!live.some((a) => a.id === id)) pos.delete(id);
    },
    render(g, scene, t) {
      const s = view.s;
      g.fillStyle = '#0b0d12';
      g.fillRect(0, 0, view.w, view.h);
      const r0 = Math.max(6, 14 * s);
      for (const a of scene.agents) {
        const p = pos.get(a.id);
        if (!p) continue;
        const parked = a.state === 'waiting' && a.parked;
        const pulse = a.state === 'working' || (a.state === 'waiting' && !parked) ? 1 + 0.12 * Math.sin(t * 4 + a.appearedAt) : 1;
        const base = scene.offline ? 0.35 : 1;
        g.globalAlpha = alpha(a, scene.now) * base * (parked || a.state === 'idle' ? 0.55 : 1);
        g.fillStyle = a.state === 'waiting' ? AMBER : `hsl(${a.hue} 70% ${a.state === 'idle' ? 40 : 58}%)`;
        g.beginPath();
        g.arc(p.x, p.y, r0 * pulse, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#e6e8ee';
        g.font = `${Math.max(9, 7 * s)}px ${MONO}`;
        g.textAlign = 'center';
        g.fillText(a.name, p.x, p.y + r0 * 1.9);
      }
      g.globalAlpha = 1;
      g.textAlign = 'left';
      g.font = `${Math.max(10, 8 * s)}px ${MONO}`;
      g.fillStyle = '#9aa0ad';
      const c = scene.counts;
      g.fillText(`working ${c.working} · waiting ${c.waiting} · parked ${c.parked} · idle ${c.idle}`, 12 * s, view.h - 12 * s);
      if (scene.agents.length === 0 && !scene.loading) {
        g.textAlign = 'center';
        g.fillText('Inga agenter igång', view.w / 2, view.h / 2);
      }
      if (scene.offline) {
        g.textAlign = 'right';
        g.fillText('offline', view.w - 12 * s, view.h - 12 * s);
      }
      g.textAlign = 'left';
    },
    dispose() { pos.clear(); },
  };
}

registerTheme(createDebugTheme);
