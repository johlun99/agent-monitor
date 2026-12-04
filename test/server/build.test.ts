import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readBuildId } from '../../src/server/build.js';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });

describe('readBuildId', () => {
  it('is the mtime in whole seconds, and changes when the file is rewritten', async () => {
    const d = await mkdtemp(join(tmpdir(), 'ai-monitor-build-id-'));
    dirs.push(d);
    const f = join(d, 'main.js');
    await writeFile(f, '');
    await utimes(f, 1796377080.9, 1796377080.9);
    expect(readBuildId(f)).toBe('1796377080');
    await utimes(f, 1796377100, 1796377100);
    expect(readBuildId(f)).toBe('1796377100');
  });
  it('throws for a missing file (startup must not pretend)', () => {
    expect(() => readBuildId('/nonexistent/main.js')).toThrow();
  });
});
