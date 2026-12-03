const ELLIPSIS = '…';

/**
 * Returns `text` unchanged if `measure(text) <= maxW`. Otherwise the longest prefix (whole code points,
 * trailing whitespace trimmed) followed by '…' whose measured width is <= maxW. Returns '' when not even
 * '…' fits. Assumes `measure` grows with string length.
 */
export function truncateToWidth(text: string, maxW: number, measure: (s: string) => number): string {
  if (text === '' || measure(text) <= maxW) return text;
  const chars = Array.from(text);
  const withEllipsis = (n: number) => chars.slice(0, n).join('').trimEnd() + ELLIPSIS;
  if (measure(ELLIPSIS) > maxW) return '';
  let lo = 0;
  let hi = chars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(withEllipsis(mid)) <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return withEllipsis(lo);
}
