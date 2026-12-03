import { svgCursor } from '../shared/cursor.js';

/** Konstellationen: a small four-pointed star, blue-white with a dark outline and a soft blue halo. Hotspot at its centre. */
export const CONSTELLATION_CURSOR = svgCursor(
  "<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'>"
  + "<circle cx='14' cy='14' r='6.5' fill='#8fb0ff' fill-opacity='0.28'/>"
  + "<path d='M14 2.5 Q15.7 12.3 25.5 14 Q15.7 15.7 14 25.5 Q12.3 15.7 2.5 14 Q12.3 12.3 14 2.5 Z' fill='none' stroke='#03031a' stroke-opacity='0.9' stroke-width='3' stroke-linejoin='round'/>"
  + "<path d='M14 2.5 Q15.7 12.3 25.5 14 Q15.7 15.7 14 25.5 Q12.3 15.7 2.5 14 Q12.3 12.3 14 2.5 Z' fill='#dde8ff'/>"
  + "<circle cx='14' cy='14' r='2' fill='#ffffff'/>"
  + '</svg>',
  14, 14,
);
