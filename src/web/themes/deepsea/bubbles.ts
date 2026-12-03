import type { Trail } from '../shared/trail.js';

/** Trail settings for the bubble themes: small bubbles every few px along the path, gone within a second. */
export const BUBBLE_TRAIL = { cap: 32, spacing: 4.5, lifeMs: [650, 1000] as [number, number], maxPerFrame: 3 };

/**
 * Small bubbles that rise, wobble and fade where the mouse went (Djuphavet and Revet). `ring` is the ring colour
 * (any CSS colour); sizes scale with `s`. Sets `trail.drawn`.
 */
export function drawBubbleTrail(g: CanvasRenderingContext2D, trail: Trail, now: number, s: number, ring: string): void {
  let drawn = 0;
  g.save();
  g.lineWidth = Math.max(1, s * 0.28);
  g.strokeStyle = ring;
  g.fillStyle = 'rgba(255,255,255,0.9)';
  for (const p of trail.particles) {
    const a = trail.age(p, now);
    if (a < 0) continue;
    const sec = (now - p.born) / 1000;
    const r = s * (0.55 + 0.7 * p.r1) * (0.85 + 0.35 * a);
    const x = p.x + Math.sin(sec * 5 + p.r2 * 6.28) * s * 0.8 * a;
    const y = p.y - sec * s * (6 + 6 * p.r1);
    // a quick swell in, then a slow fade out
    const alpha = Math.min(1, a * 8) * (1 - a) * (1 - a) * 0.6;
    g.globalAlpha = alpha;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(x - r * 0.38, y - r * 0.38, Math.max(0.6, r * 0.22), 0, Math.PI * 2);
    g.fill();
    drawn++;
  }
  g.restore();
  trail.drawn = drawn;
}
