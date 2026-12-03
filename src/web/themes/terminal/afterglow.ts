import type { Trail } from '../shared/trail.js';

/** The theme's phosphor green (`phosphor()` in style.ts) as a fixed colour; alpha goes through globalAlpha. */
const PHOSPHOR = 'rgb(110,255,165)';

/** Trail settings: block cursors left along the path. */
export const BLOCK_TRAIL = { cap: 28, spacing: 4, lifeMs: [700, 950] as [number, number], maxPerFrame: 3 };

/**
 * Pale green `▮` blocks snapped to a character grid where the mouse went. They dim in a few steps, like phosphor
 * after-glow, with a faint halo. Sizes scale with `s`. Sets `trail.drawn`.
 */
export function drawBlockTrail(g: CanvasRenderingContext2D, trail: Trail, now: number, s: number): void {
  let drawn = 0;
  const cw = s * 2.2;
  const ch = s * 3.4;
  const bw = cw * 0.72;
  const bh = ch * 0.82;
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = PHOSPHOR;
  for (const p of trail.particles) {
    const a = trail.age(p, now);
    if (a < 0) continue;
    const x = Math.floor(p.x / cw) * cw + (cw - bw) / 2;
    const y = Math.floor(p.y / ch) * ch + (ch - bh) / 2;
    // stepped decay (four levels) with one short blink near the start
    const level = Math.ceil((1 - a) * 4) / 4;
    const blink = a > 0.18 && a < 0.26 && p.r1 > 0.5 ? 0.45 : 1;
    const alpha = level * level * blink * 0.42;
    g.globalAlpha = alpha * 0.25;
    g.fillRect(x - s * 0.5, y - s * 0.5, bw + s, bh + s);
    g.globalAlpha = alpha;
    g.fillRect(x, y, bw, bh);
    drawn++;
  }
  g.restore();
  trail.drawn = drawn;
}
