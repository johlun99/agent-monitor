import { svgCursor } from '../shared/cursor.js';

/** Terminalen: a green phosphor crosshair around a small block cursor, outlined in near-black. Hotspot at the block. */
export const TERMINAL_CURSOR = svgCursor(
  "<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'>"
  + "<path d='M14 2.5v7M14 18.5v7M2.5 14h7M18.5 14h7' stroke='#010a04' stroke-opacity='0.9' stroke-width='4.5' stroke-linecap='square'/>"
  + "<path d='M14 2.5v7M14 18.5v7M2.5 14h7M18.5 14h7' stroke='#6effa5' stroke-width='2' stroke-linecap='square'/>"
  + "<rect x='11.5' y='11' width='5' height='6' fill='#6effa5' stroke='#010a04' stroke-width='1.5'/>"
  + '</svg>',
  14, 14,
);
