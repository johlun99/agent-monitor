import { describe, expect, it } from 'vitest';
import { formatSseEvent } from '../../src/server/sse.js';

describe('formatSseEvent', () => {
  it('formats event and json data', () => {
    expect(formatSseEvent('snapshot', { a: 1 })).toBe('event: snapshot\ndata: {"a":1}\n\n');
  });
});
