export interface LoopOptions {
  fps: number;
  /** `t` is the rAF timestamp in seconds, `dt` the seconds since the previous frame (<= 0.1). */
  onFrame(t: number, dt: number): void;
  raf?: (cb: FrameRequestCallback) => number;
  doc?: Pick<Document, 'hidden' | 'addEventListener'> & Partial<Pick<Document, 'removeEventListener'>>;
}

const MAX_DT = 0.1;

/** Frame-capped rAF loop that pauses while the page is hidden. Returns a stop function. */
export function startLoop(o: LoopOptions): () => void {
  const raf = o.raf ?? ((cb) => requestAnimationFrame(cb));
  const doc = o.doc ?? document;
  const interval = 1000 / Math.max(1, o.fps);
  let last: number | undefined;
  let pending = false;
  let stopped = false;

  const schedule = () => {
    if (pending || stopped) return;
    pending = true;
    raf(tick);
  };
  const tick = (ts: number) => {
    pending = false;
    if (stopped || doc.hidden) return;   // paused: visibilitychange restarts us
    schedule();
    if (last === undefined) {
      last = ts;
      o.onFrame(ts / 1000, 1 / o.fps);
      return;
    }
    const elapsed = ts - last;
    if (elapsed < interval - 1) return;  // 1 ms slack so 30 fps on a 60 Hz display does not skip frames
    last = ts;
    o.onFrame(ts / 1000, Math.min(MAX_DT, elapsed / 1000));
  };
  const onVisibility = () => {
    if (doc.hidden) return;
    last = undefined;                    // first frame after resuming uses dt = 1/fps, not the time spent hidden
    schedule();
  };

  doc.addEventListener('visibilitychange', onVisibility);
  schedule();
  return () => {
    stopped = true;
    doc.removeEventListener?.('visibilitychange', onVisibility);
  };
}
