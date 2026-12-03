export const AMBER = 'hsl(38 100% 62%)';

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Stable hue in [0,360), never inside the amber band [25,55]. */
export function projectHue(project: string): number {
  const h = fnv1a(project) % 330;
  // h + 31 reaches 360 when h = 329; wrap to 0 to stay in [0,360)
  return h < 25 ? h : (h + 31) % 360;
}
