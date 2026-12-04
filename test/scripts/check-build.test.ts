import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { missingBuildFiles } from '../../scripts/check-build.mjs';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });
const root = async (files: string[]) => {
  const d = await mkdtemp(join(tmpdir(), 'ai-monitor-build-test-'));
  dirs.push(d);
  for (const f of files) {
    await mkdir(join(d, f, '..'), { recursive: true });
    await writeFile(join(d, f), '');
  }
  return d;
};

describe('missingBuildFiles', () => {
  it('lists both when nothing is built', async () => {
    expect(missingBuildFiles(await root([]))).toEqual(['dist/server/main.js', 'dist/web/index.html']);
  });
  it('lists only the missing one', async () => {
    expect(missingBuildFiles(await root(['dist/server/main.js']))).toEqual(['dist/web/index.html']);
    expect(missingBuildFiles(await root(['dist/web/index.html']))).toEqual(['dist/server/main.js']);
  });
  it('lists nothing when the build is complete', async () => {
    expect(missingBuildFiles(await root(['dist/server/main.js', 'dist/web/index.html']))).toEqual([]);
  });
});

describe('scripts/check-build.mjs', () => {
  const script = resolve(import.meta.dirname, '../../scripts/check-build.mjs');
  it('exits 1 and names the missing files in Swedish, given a directory without a build', async () => {
    const d = await root([]);
    const r = spawnSync(process.execPath, [script, d], { encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Bygget är ofullständigt');
    expect(r.stderr).toContain('dist/web/index.html');
  });
  it('is quiet and exits 0 when the build is complete', async () => {
    const d = await root(['dist/server/main.js', 'dist/web/index.html']);
    const r = spawnSync(process.execPath, [script, d], { encoding: 'utf8' });
    expect(r.status).toBe(0);
  });
});
