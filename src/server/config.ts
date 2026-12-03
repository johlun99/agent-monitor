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
