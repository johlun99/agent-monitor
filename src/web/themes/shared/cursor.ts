/**
 * A CSS `cursor` value from an inline SVG: `url("data:image/svg+xml,…") x y, auto`. The browser draws it, so it
 * never lags behind the mouse. Use single quotes inside the SVG; keep it 24–32 px with a dark outline so it shows
 * on every dark background.
 */
export function svgCursor(svg: string, hotX: number, hotY: number): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotX} ${hotY}, auto`;
}
