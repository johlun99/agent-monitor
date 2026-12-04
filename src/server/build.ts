import { statSync } from 'node:fs';

/**
 * The id of the code a server process runs: the mtime of its own dist/server/main.js in whole seconds, read synchronously
 * at startup. `npm run build` always rewrites that file (tsc emits it again, there is no incremental build), so any
 * rebuild changes the id. The launcher computes the same number with `stat -f %m dist/server/main.js`.
 */
export const readBuildId = (mainJs: string): string => String(Math.floor(statSync(mainJs).mtimeMs / 1000));
