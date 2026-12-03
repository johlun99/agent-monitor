import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTailReader } from '../../../src/server/sources/claude/tail.js';

let dir: string;
beforeEach(async () => { dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tail-')); });
afterEach(async () => { vi.restoreAllMocks(); await fsp.rm(dir, { recursive: true, force: true }); });

describe('tail', () => {
  it('reads only last 256 KB of a big file', async () => {
    const file = path.join(dir, 'big.jsonl');
    const lines: string[] = [];
    let size = 0;
    for (let i = 0; size < 5 * 1024 * 1024; i++) {
      const line = JSON.stringify({ i, pad: 'x'.repeat(100 + (i % 50)) });
      lines.push(line);
      size += line.length + 1;
    }
    await fsp.writeFile(file, lines.join('\n') + '\n');
    const maxLine = Math.max(...lines.map((l) => l.length + 1));

    let bytesRead = 0;
    const realOpen = fsp.open.bind(fsp);
    vi.spyOn(fsp, 'open').mockImplementation(async (...args: Parameters<typeof fsp.open>) => {
      const handle = await realOpen(...args);
      const realRead = handle.read.bind(handle) as (...a: unknown[]) => Promise<{ bytesRead: number }>;
      (handle as unknown as { read: unknown }).read = async (...a: unknown[]) => {
        const res = await realRead(...a);
        bytesRead += res.bytesRead;
        return res;
      };
      return handle;
    });
    vi.spyOn(fsp, 'readFile');

    const out = await createTailReader().read(file);
    expect(fsp.readFile).not.toHaveBeenCalled();
    expect(bytesRead).toBeLessThanOrEqual(262_144 + maxLine);
    expect(out.length).toBeGreaterThan(100);
    for (const l of out) expect(() => JSON.parse(l)).not.toThrow();
    expect(out[out.length - 1]).toBe(lines[lines.length - 1]);
    // contiguous tail: the first returned line is a whole line from the file
    expect(lines).toContain(out[0]);
  });

  it('returns only new complete lines', async () => {
    const file = path.join(dir, 'a.jsonl');
    await fsp.writeFile(file, '{"n":1}\n{"n":2}\n');
    const tail = createTailReader();
    expect(await tail.read(file)).toEqual(['{"n":1}', '{"n":2}']);
    expect(await tail.read(file)).toEqual([]);
    await fsp.appendFile(file, '{"n":3}\n');
    expect(await tail.read(file)).toEqual(['{"n":3}']);
  });

  it('keeps partial trailing line until completed', async () => {
    const file = path.join(dir, 'p.jsonl');
    await fsp.writeFile(file, '{"n":1}\n{"n":');
    const tail = createTailReader();
    expect(await tail.read(file)).toEqual(['{"n":1}']);
    await fsp.appendFile(file, '"två"}');
    expect(await tail.read(file)).toEqual([]);
    await fsp.appendFile(file, '\n');
    expect(await tail.read(file)).toEqual(['{"n":"två"}']);
  });

  it('resets when file shrinks', async () => {
    const file = path.join(dir, 's.jsonl');
    await fsp.writeFile(file, '{"n":1}\n{"n":2}\n{"n":3}\n');
    const tail = createTailReader();
    expect(await tail.read(file)).toHaveLength(3);
    await fsp.writeFile(file, '{"m":1}\n');
    expect(await tail.read(file)).toEqual(['{"m":1}']);
  });

  it('returns nothing for a missing file', async () => {
    expect(await createTailReader().read(path.join(dir, 'nope.jsonl'))).toEqual([]);
  });

  it('honours initialBytes and drops the cut first line', async () => {
    const file = path.join(dir, 'i.jsonl');
    await fsp.writeFile(file, '{"n":"aaaaaaaaaa"}\n{"n":2}\n');
    expect(await createTailReader({ initialBytes: 12 }).read(file)).toEqual(['{"n":2}']);
    expect(await createTailReader({ initialBytes: 8 }).read(file)).toEqual(['{"n":2}']);
  });
});
