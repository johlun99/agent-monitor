export interface Viewport { w: number; h: number; dpr: number; orientation: 'landscape' | 'portrait'; s: number }

export function makeViewport(w: number, h: number, dpr: number): Viewport {
  return { w, h, dpr: Math.min(dpr, 2), orientation: h > w ? 'portrait' : 'landscape', s: Math.min(w, h) / 360 };
}

export const VIEWPORTS: Record<'studio' | 'macbook' | 'dell', { w: number; h: number; dpr: number }> = {
  studio: { w: 2560, h: 1440, dpr: 2 },
  macbook: { w: 1728, h: 1117, dpr: 2 },
  dell: { w: 1440, h: 2560, dpr: 1 },
};
