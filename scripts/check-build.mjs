// Last step of `npm run build`: fails when the build is incomplete (a `✓ built` message once left dist/web empty).
//   node scripts/check-build.mjs [rootDir]      (default: the repo this script is in)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** What a complete build contains, relative to the repo root. */
export const BUILD_FILES = ['dist/server/main.js', 'dist/web/index.html'];

/** The files of a complete build that are missing under `rootDir`. */
export const missingBuildFiles = (rootDir) => BUILD_FILES.filter((f) => !existsSync(join(rootDir, f)));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url));
  const missing = missingBuildFiles(root);
  if (missing.length > 0) {
    console.error(`Bygget är ofullständigt: ${missing.join(', ')} saknas. Kör npm run build igen.`);
    process.exit(1);
  }
}
