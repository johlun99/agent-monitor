import { describe, expect, it, vi } from 'vitest';
import { countResources, createStallHandler, logLine } from '../../src/server/recovery.js';

describe('logLine', () => {
  it('is `<ISO time> ai-monitor: <text>`', () => {
    expect(logLine('hej', new Date('2026-12-04T08:54:01.234Z'))).toBe('2026-12-04T08:54:01.234Z ai-monitor: hej');
  });
});

describe('countResources', () => {
  it('aggregates names as counts, most frequent first', () => {
    expect(countResources(['FSReqPromise', 'TCPServerWrap', 'FSReqPromise', 'FSReqPromise'])).toBe('FSReqPromise×3 TCPServerWrap×1');
    expect(countResources([])).toBe('inga');
  });
});

describe('stall handler', () => {
  const make = (env: Record<string, string | undefined>, spawn: ReturnType<typeof vi.fn>, ready = true, platform: NodeJS.Platform = 'darwin') => {
    const lines: string[] = [];
    const exit = vi.fn();
    const onStall = createStallHandler({
      env, uid: 501, ready: () => ready, log: (t) => lines.push(t), resources: () => ['FSReqPromise', 'FSReqPromise', 'TCPServerWrap'],
      spawn: spawn as never, exit: exit as never, platform,
    });
    return { onStall, lines, exit };
  };

  it('logs one line with the resource counts, then kickstarts -k the job with spawnSync and a 10 s timeout, without exiting itself', () => {
    const spawn = vi.fn(() => ({ status: 0, error: undefined }));
    const { onStall, lines, exit } = make({ AI_MONITOR_LAUNCHD_LABEL: 'local.ai-monitor.test-x' }, spawn);
    onStall();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('watchdog');
    expect(lines[0]).toContain('FSReqPromise×2 TCPServerWrap×1');
    expect(spawn).toHaveBeenCalledWith('launchctl', ['kickstart', '-k', 'gui/501/local.ai-monitor.test-x'], expect.objectContaining({ timeout: 10_000 }));
    expect(exit).not.toHaveBeenCalled();
  });

  it('a process that never completed a poll does not ask launchd for a restart (a persistent error would restart for ever): one Swedish line, exit 1', () => {
    const spawn = vi.fn();
    const { onStall, lines, exit } = make({ AI_MONITOR_LAUNCHD_LABEL: 'local.ai-monitor.test-x' }, spawn, false);
    onStall();
    expect(spawn).not.toHaveBeenCalled();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('ingen pollning har blivit klar sedan start');
    expect(lines[0]).toContain('startar inte om');
    expect(lines[0]).toContain('FSReqPromise×2 TCPServerWrap×1');
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('exits 1 and says why when the label is not set (no launchctl call): on macOS the same line as before Linux support', () => {
    const spawn = vi.fn();
    const { onStall, lines, exit } = make({}, spawn);
    onStall();
    expect(spawn).not.toHaveBeenCalled();
    expect(lines.at(-1)).toBe('watchdog: AI_MONITOR_LAUNCHD_LABEL är inte satt, kan inte be launchd starta om. Avslutar (status 1).');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('ignores AI_MONITOR_SYSTEMD_UNIT on macOS: no systemctl, the macOS line, exit 1', () => {
    const spawn = vi.fn();
    const { onStall, lines, exit } = make({ AI_MONITOR_SYSTEMD_UNIT: 'local.ai-monitor.test-x.service' }, spawn, true, 'darwin');
    onStall();
    expect(spawn).not.toHaveBeenCalled();
    expect(lines.at(-1)).toBe('watchdog: AI_MONITOR_LAUNCHD_LABEL är inte satt, kan inte be launchd starta om. Avslutar (status 1).');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('exits 1 and logs the reason when kickstart fails or times out', () => {
    for (const result of [{ status: 113, stderr: 'Could not find service' }, { status: null, error: new Error('spawnSync launchctl ETIMEDOUT') }]) {
      const { onStall, lines, exit } = make({ AI_MONITOR_LAUNCHD_LABEL: 'local.ai-monitor.test-x' }, vi.fn(() => result));
      onStall();
      expect(lines.length).toBeGreaterThan(1);
      expect(lines.at(-1)).toMatch(/Could not find service|ETIMEDOUT/);
      expect(exit).toHaveBeenCalledWith(1);
    }
  });

  it('asks systemd --user to restart the unit with --no-block (so the process does not wait for systemd to stop it) and does not exit itself', () => {
    const spawn = vi.fn(() => ({ status: 0, error: undefined }));
    const { onStall, lines, exit } = make({ AI_MONITOR_SYSTEMD_UNIT: 'local.ai-monitor.test-x.service' }, spawn, true, 'linux');
    onStall();
    expect(spawn).toHaveBeenCalledWith(
      'systemctl',
      ['--user', '--no-block', 'restart', 'local.ai-monitor.test-x.service'],
      expect.objectContaining({ timeout: 10_000 }),
    );
    expect(exit).not.toHaveBeenCalled();
    expect(lines.at(-1)).toBe('watchdog: systemd startar om local.ai-monitor.test-x.service.');
  });

  it('uses launchctl, not systemctl, when both the label and the unit are set', () => {
    const spawn = vi.fn(() => ({ status: 0, error: undefined }));
    const { onStall } = make({ AI_MONITOR_LAUNCHD_LABEL: 'local.ai-monitor.test-x', AI_MONITOR_SYSTEMD_UNIT: 'local.ai-monitor.test-x.service' }, spawn, true, 'linux');
    onStall();
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn).toHaveBeenCalledWith('launchctl', expect.anything(), expect.anything());
    expect(spawn).not.toHaveBeenCalledWith('systemctl', expect.anything(), expect.anything());
  });

  it('exits 1 and logs the reason when systemctl fails or times out', () => {
    for (const result of [{ status: 1, stderr: 'Failed to restart local.ai-monitor.test-x.service' }, { status: null, error: new Error('spawnSync systemctl ETIMEDOUT') }]) {
      const { onStall, lines, exit } = make({ AI_MONITOR_SYSTEMD_UNIT: 'local.ai-monitor.test-x.service' }, vi.fn(() => result), true, 'linux');
      onStall();
      expect(lines.length).toBeGreaterThan(1);
      expect(lines.at(-1)).toMatch(/Failed to restart|ETIMEDOUT/);
      expect(exit).toHaveBeenCalledWith(1);
    }
  });

  it('treats a systemctl killed by the stop of its own unit (signal, no error) as a queued restart: no exit, one expected line', () => {
    const spawn = vi.fn(() => ({ status: null, signal: 'SIGTERM', error: undefined, stderr: '' }));
    const { onStall, lines, exit } = make({ AI_MONITOR_SYSTEMD_UNIT: 'local.ai-monitor.test-x.service' }, spawn, true, 'linux');
    onStall();
    expect(exit).not.toHaveBeenCalled();
    expect(lines.at(-1)).toBe('watchdog: systemd startar om local.ai-monitor.test-x.service (systemctl avbröts av stoppet, väntat).');
    expect(lines.join('\n')).not.toContain('misslyckades');
  });

  it('a systemctl timeout (error and signal) still exits 1', () => {
    const spawn = vi.fn(() => ({ status: null, signal: 'SIGTERM', error: new Error('spawnSync systemctl ETIMEDOUT') }));
    const { onStall, lines, exit } = make({ AI_MONITOR_SYSTEMD_UNIT: 'local.ai-monitor.test-x.service' }, spawn, true, 'linux');
    onStall();
    expect(lines.at(-1)).toMatch(/misslyckades.*ETIMEDOUT/);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('exits 1 with the Swedish reason when neither the label nor the unit is set on Linux (no spawn)', () => {
    const spawn = vi.fn();
    const { onStall, lines, exit } = make({}, spawn, true, 'linux');
    onStall();
    expect(spawn).not.toHaveBeenCalled();
    expect(lines.at(-1)).toBe('watchdog: varken AI_MONITOR_LAUNCHD_LABEL eller AI_MONITOR_SYSTEMD_UNIT är satt, kan inte be om omstart. Avslutar (status 1).');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('does not ask systemd for a restart before the first completed poll, even with a unit set', () => {
    const spawn = vi.fn();
    const { onStall, exit } = make({ AI_MONITOR_SYSTEMD_UNIT: 'local.ai-monitor.test-x.service' }, spawn, false, 'linux');
    onStall();
    expect(spawn).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  });
});
