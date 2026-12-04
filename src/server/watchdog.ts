/** How often the watchdog looks. */
export const WATCHDOG_TICK_MS = 5000;
/** No poll has finished for longer than this: the server counts as stalled. */
export const STALL_MS = 30_000;
/** A gap between two ticks longer than this means the process was suspended (the Mac slept), not that polls stalled. */
export const SLEEP_GAP_MS = 15_000;

export interface WatchdogOptions {
  now: () => number;
  setInterval: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearInterval: (handle: ReturnType<typeof setInterval>) => void;
  /** When the most recent poll finished (hub.lastPollAt). */
  lastPollAt: () => number;
  /** Called once when the server is stalled; the watchdog has stopped by then. */
  onStall: () => void;
}

/**
 * Notices that polls have stopped finishing. After a sleep every timer fires late, so a long gap between ticks
 * resets the baseline: the poll is then treated as fresh from that tick instead of as stalled.
 */
export function createWatchdog(o: WatchdogOptions) {
  let handle: ReturnType<typeof setInterval> | undefined;
  let baseline = 0;
  let previousTick = 0;

  function tick(): void {
    const t = o.now();
    const gap = t - previousTick;
    previousTick = t;
    if (gap > SLEEP_GAP_MS) {
      baseline = t;
      return;
    }
    if (t - Math.max(o.lastPollAt(), baseline) > STALL_MS) {
      stop();
      o.onStall();
    }
  }

  function stop(): void {
    if (handle === undefined) return;
    o.clearInterval(handle);
    handle = undefined;
  }

  return {
    start(): void {
      if (handle !== undefined) return;
      baseline = previousTick = o.now();
      handle = o.setInterval(tick, WATCHDOG_TICK_MS);
    },
    stop,
  };
}

export type Watchdog = ReturnType<typeof createWatchdog>;
