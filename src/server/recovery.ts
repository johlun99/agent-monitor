import type { spawnSync as SpawnSync } from 'node:child_process';
import { STALL_MS } from './watchdog.js';

/** The one log line format of the server: `<ISO time> ai-monitor: <text>`. */
export const logLine = (text: string, at: Date = new Date()): string => `${at.toISOString()} ai-monitor: ${text}`;

/** `['A', 'B', 'A']` becomes `A×2 B×1`, most frequent first. */
export function countResources(names: readonly string[]): string {
  if (names.length === 0) return 'inga';
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n}×${c}`).join(' ');
}

export interface StallHandlerOptions {
  env: Record<string, string | undefined>;
  uid: number;
  /** This process has completed at least one poll (hub.ready). */
  ready: () => boolean;
  log: (text: string) => void;
  /** process.getActiveResourcesInfo */
  resources: () => string[];
  /** Must be spawnSync: nothing here may wait on the libuv threadpool, which is what is stuck. */
  spawn: typeof SpawnSync;
  exit: (code: number) => never;
  /** Defaults to process.platform. The systemd unit is only used on Linux. */
  platform?: NodeJS.Platform;
}

/**
 * What the server does when polls have stalled: ask the service manager to restart it.
 * On macOS that is launchd (`launchctl kickstart -k`: SIGTERM, then a start), driven by AI_MONITOR_LAUNCHD_LABEL.
 * On Linux it is systemd (`systemctl --user --no-block restart <unit>`), driven by AI_MONITOR_SYSTEMD_UNIT, which is
 * ignored on other platforms so macOS behaves and logs exactly as before Linux support.
 * `--no-block` matters: without it spawnSync would wait while systemd stops this process.
 * Only when this process has completed a poll at least once; otherwise it just exits 1.
 * Without a label or unit, or when the request fails, it exits 1 itself (the next app start brings it back).
 */
export function createStallHandler(o: StallHandlerOptions): () => void {
  return () => {
    // A process that never completed a poll will not do better after a restart (for example CLAUDE_HOME on an
    // unreachable mount): restarting it would loop for ever, so it stays down until the next app start, which alerts.
    if (!o.ready()) {
      o.log(`watchdog: ingen pollning har blivit klar sedan start – startar inte om (troligen ett bestående fel). Aktiva resurser: ${countResources(o.resources())}. Se loggen och kontrollera CLAUDE_HOME.`);
      return void o.exit(1);
    }
    o.log(`watchdog: ingen pollning har blivit klar på över ${STALL_MS / 1000} s (filsystemet verkar hänga). Aktiva resurser: ${countResources(o.resources())}`);
    const label = o.env.AI_MONITOR_LAUNCHD_LABEL;
    if (label) {
      const r = o.spawn('launchctl', ['kickstart', '-k', `gui/${o.uid}/${label}`], { timeout: 10_000, encoding: 'utf8' });
      if (r.error || r.status !== 0) {
        const why = r.error?.message ?? (String(r.stderr ?? '').trim() || `status ${r.status}`);
        o.log(`watchdog: launchctl kickstart -k misslyckades (${why}). Avslutar (status 1).`);
        return void o.exit(1);
      }
      // launchd now sends SIGTERM and starts the job again; the shutdown handler does the rest.
      return;
    }
    const linux = (o.platform ?? process.platform) === 'linux';
    const unit = linux ? o.env.AI_MONITOR_SYSTEMD_UNIT : undefined;
    if (unit) {
      const r = o.spawn('systemctl', ['--user', '--no-block', 'restart', unit], { timeout: 10_000, encoding: 'utf8' });
      // systemctl runs in this unit's cgroup, so the stop it queued can SIGTERM it before it exits: a signal without an
      // error means the restart job was queued (a timeout always sets r.error, ETIMEDOUT).
      if (r.signal && !r.error) {
        o.log(`watchdog: systemd startar om ${unit} (systemctl avbröts av stoppet, väntat).`);
        return;
      }
      if (r.error || r.status !== 0) {
        const why = r.error?.message ?? (String(r.stderr ?? '').trim() || `status ${r.status}`);
        o.log(`watchdog: systemctl --user restart ${unit} misslyckades (${why}). Avslutar (status 1).`);
        return void o.exit(1);
      }
      // systemd now stops the unit and starts it again; the shutdown handler does the rest.
      o.log(`watchdog: systemd startar om ${unit}.`);
      return;
    }
    o.log(linux
      ? 'watchdog: varken AI_MONITOR_LAUNCHD_LABEL eller AI_MONITOR_SYSTEMD_UNIT är satt, kan inte be om omstart. Avslutar (status 1).'
      : 'watchdog: AI_MONITOR_LAUNCHD_LABEL är inte satt, kan inte be launchd starta om. Avslutar (status 1).');
    return void o.exit(1);
  };
}
