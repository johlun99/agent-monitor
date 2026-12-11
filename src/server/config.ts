import { isAbsolute, join, resolve, sep } from 'node:path';
import { PARKED_AFTER_MS } from '../shared/model.js';

const HOUR_MS = 3_600_000;

export type ParkHours = { ok: true; ms: number } | { ok: false; message: string };

/**
 * `AI_MONITOR_PARK_HOURS`: after how many hours a waiting agent counts as parked. A positive
 * number (decimals allowed); unset or empty gives the default (`PARKED_AFTER_MS`, 8 h).
 */
export function parseParkHours(raw: string | undefined): ParkHours {
  if (raw === undefined || raw.trim() === '') return { ok: true, ms: PARKED_AFTER_MS };
  const text = raw.trim();
  const hours = Number(text);
  if (!/^(\d+\.?\d*|\.\d+)$/.test(text) || !Number.isFinite(hours) || hours <= 0) {
    return { ok: false, message: `ai-monitor: ogiltigt AI_MONITOR_PARK_HOURS-värde "${raw}" (förväntade ett positivt antal timmar, t.ex. 8 eller 0.5)` };
  }
  return { ok: true, ms: hours * HOUR_MS };
}

// Same XDG rule as scripts/platform.mjs: an absolute XDG_DATA_HOME, else ~/.local/share (Linux); Application Support (macOS).
function dataBase(env: Record<string, string | undefined>, home: string, platform: NodeJS.Platform): string {
  if (platform !== 'linux') return join(home, 'Library', 'Application Support');
  const xdg = env.XDG_DATA_HOME;
  return xdg && isAbsolute(xdg) ? xdg : join(home, '.local', 'share');
}

/**
 * Where the statusline script saves rate limits: `AI_MONITOR_DATA_DIR`, else under Application Support.
 * Same rule as scripts/statusline.mjs; refuses a path under `<home>/.claude` (the monitor never writes there).
 */
export function dataDir(env: Record<string, string | undefined>, home: string, platform: NodeJS.Platform = process.platform): string {
  const dir = resolve(env.AI_MONITOR_DATA_DIR || join(dataBase(env, home, platform), 'ai-monitor', 'usage'));
  const claude = join(resolve(home), '.claude');
  if (dir === claude || dir.startsWith(claude + sep)) throw new Error(`ai-monitor: datakatalogen får inte ligga under ${claude}`);
  return dir;
}
