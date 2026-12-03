import { svgCursor } from '../shared/cursor.js';

/**
 * A small glowing bubble: a light ring with a white highlight, a faint fill and a dark outline. The hotspot is its
 * centre (14, 14), marked by a tiny dot. `ring` and `fill` are CSS colours.
 */
export function bubbleCursor(ring: string, fill: string): string {
  return svgCursor(
    "<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'>"
    + "<circle cx='14' cy='14' r='9' fill='none' stroke='#010812' stroke-opacity='0.85' stroke-width='4.5'/>"
    + `<circle cx='14' cy='14' r='9' fill='${fill}' stroke='${ring}' stroke-width='2'/>`
    + "<path d='M8.6 11.6 A6.2 6.2 0 0 1 12.4 7.9' fill='none' stroke='#ffffff' stroke-width='1.8' stroke-linecap='round'/>"
    + "<circle cx='14' cy='14' r='1.6' fill='#ffffff' stroke='#010812' stroke-width='1'/>"
    + '</svg>',
    14, 14,
  );
}

/** Djuphavet: a cyan bubble. */
export const DEEPSEA_CURSOR = bubbleCursor('#7fe3ff', 'rgba(120,215,255,0.22)');
