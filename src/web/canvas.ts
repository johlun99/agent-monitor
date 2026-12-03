import { makeViewport, type Viewport } from './layout/viewport.js';

/** Sizes the backing store for `w`×`h` CSS px at `dpr` (clamped to 2) and returns the matching viewport. */
export function fitCanvas(canvas: { width: number; height: number }, w: number, h: number, dpr: number): Viewport {
  const v = makeViewport(w, h, dpr);
  canvas.width = Math.max(1, Math.round(w * v.dpr));
  canvas.height = Math.max(1, Math.round(h * v.dpr));
  return v;
}
