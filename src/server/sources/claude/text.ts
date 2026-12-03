/** Strips light markdown, collapses whitespace and shortens to `max` characters (ending in '…'). */
export function cleanText(s: string, max = 140): string {
  const plain = s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // [text](url) → text
    .replace(/^\s{0,3}#{1,6}\s+/gm, '') // heading hashes
    .replace(/^\s{0,3}>\s?/gm, '') // block quotes
    .replace(/(\*\*|__)(.+?)\1/g, '$2') // bold
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,:;!?]|$)/g, '$1$2') // italics
    .replace(/`+/g, '') // inline code / fences
    .replace(/\s+/g, ' ')
    .trim();
  return shorten(plain, max);
}

/** Only collapses whitespace and shortens to `max` characters; the text is otherwise kept as written. */
export function collapseText(s: string, max = 140): string {
  return shorten(s.replace(/\s+/g, ' ').trim(), max);
}

function shorten(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, Math.max(0, max - 1)) + '…';
}

/** The final sentence of a (markdown) text, cleaned and shortened. */
export function lastSentence(s: string, max = 140): string {
  const plain = cleanText(s, Number.MAX_SAFE_INTEGER);
  const parts = plain.split(/(?<=[.!?])\s+/).filter((p) => p.length > 0);
  return cleanText(parts[parts.length - 1] ?? '', max);
}
