import fs from 'node:fs/promises';

export const DEFAULT_INITIAL_BYTES = 262_144;

export interface TailReader { read(path: string): Promise<string[]>; forget(path: string): void }

interface FileState { offset: number; pending: Buffer }

const NEWLINE = 0x0a;

/**
 * Incremental line reader. The first read of a file only looks at the last `initialBytes`
 * (dropping the cut first line); later reads return only lines completed since the previous
 * read. A partial trailing line is kept until its newline arrives. A file that shrinks is read
 * again from the start of its (new) tail. Read-only: files are opened with flag 'r'.
 */
export function createTailReader(opts: { initialBytes?: number } = {}): TailReader {
  const initialBytes = opts.initialBytes ?? DEFAULT_INITIAL_BYTES;
  const files = new Map<string, FileState>();

  async function read(path: string): Promise<string[]> {
    let handle: fs.FileHandle;
    try {
      handle = await fs.open(path, 'r');
    } catch {
      files.delete(path);
      return [];
    }
    try {
      const { size } = await handle.stat();
      let state = files.get(path);
      if (state && size < state.offset) state = undefined; // truncated or replaced
      let start: number;
      let dropFirst = false;
      if (state) {
        start = state.offset;
      } else if (size > initialBytes) {
        // Read one byte before the window to know whether the window starts on a line boundary.
        start = size - initialBytes - 1;
        dropFirst = true;
      } else {
        start = 0;
      }
      const length = size - start;
      let chunk: Buffer = Buffer.alloc(0);
      if (length > 0) {
        const buf = Buffer.alloc(length);
        let got = 0;
        while (got < length) {
          const { bytesRead } = await handle.read(buf, got, length - got, start + got);
          if (bytesRead === 0) break;
          got += bytesRead;
        }
        chunk = buf.subarray(0, got);
      }
      const end = start + chunk.length;
      let data = state ? Buffer.concat([state.pending, chunk]) : chunk;
      if (dropFirst) {
        const nl = data.indexOf(NEWLINE);
        data = nl === -1 ? Buffer.alloc(0) : data.subarray(nl + 1);
      }
      const lastNl = data.lastIndexOf(NEWLINE);
      const complete = lastNl === -1 ? Buffer.alloc(0) : data.subarray(0, lastNl);
      const pending = Buffer.from(lastNl === -1 ? data : data.subarray(lastNl + 1));
      files.set(path, { offset: end, pending });
      if (complete.length === 0) return [];
      return complete
        .toString('utf8')
        .split('\n')
        .map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
        .filter((l) => l.trim() !== '');
    } finally {
      await handle.close();
    }
  }

  return { read, forget: (path: string) => { files.delete(path); } };
}
