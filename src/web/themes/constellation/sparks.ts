import type { Trail } from '../shared/trail.js';

/** Trail settings: a short comet tail of sparks. */
export const SPARK_TRAIL = { cap: 36, spacing: 3.5, lifeMs: [500, 900] as [number, number], maxPerFrame: 3 };

/**
 * Sparks that drift sideways off the mouse path, slow down, twinkle and fade, like a short comet tail in blue-white.
 * Additive, sizes scale with `s`. Sets `trail.drawn`.
 */
export function drawSparkTrail(g: CanvasRenderingContext2D, trail: Trail, now: number, s: number): void {
  let drawn = 0;
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';
  g.lineWidth = Math.max(1, s * 0.2);
  for (const p of trail.particles) {
    const a = trail.age(p, now);
    if (a < 0) continue;
    // drift off to one side of the path (perpendicular), easing out, and lag slightly behind
    const side = (p.r1 - 0.5) * 2;
    const ease = 1 - (1 - a) * (1 - a);
    const x = p.x + (-p.dy * side * 3.2 - p.dx * 1.5) * s * ease;
    const y = p.y + (p.dx * side * 3.2 - p.dy * 1.5) * s * ease + a * s * 1.2;
    const fade = (1 - a) * (1 - a);
    const twinkle = 0.75 + 0.25 * Math.sin((now - p.born) * 0.025 + p.r2 * 6.28);
    const alpha = Math.min(1, a * 10) * fade * twinkle;
    const size = s * (0.35 + 0.45 * p.r2) * (1 - a * 0.5);
    g.globalAlpha = alpha * 0.85;
    g.fillStyle = 'rgb(215,228,255)';
    g.beginPath();
    g.arc(x, y, size, 0, Math.PI * 2);
    g.fill();
    if (p.r2 > 0.55) {
      // the bigger sparks get a tiny four-pointed glint
      const l = size * 3;
      g.globalAlpha = alpha * 0.5;
      g.strokeStyle = 'rgb(150,180,255)';
      g.beginPath();
      g.moveTo(x - l, y); g.lineTo(x + l, y);
      g.moveTo(x, y - l); g.lineTo(x, y + l);
      g.stroke();
    }
    drawn++;
  }
  g.restore();
  trail.drawn = drawn;
}
