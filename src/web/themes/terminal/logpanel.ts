// The live log panel: real tool calls and state changes scrolling by, with the PARKED list at the bottom.
import { AMBER } from '../../../shared/color.js';
import type { Rect } from '../../layout/geom.js';
import type { Viewport } from '../../layout/viewport.js';
import type { Scene } from '../theme.js';
import type { LogLine } from './activityLog.js';
import { clamp, clock, MONO, phosphor, phosphorDim } from './style.js';

const HEADER = '$ tail -f ~/.claude/projects/*/*.jsonl';
const FRESH_S = 0.9;
/** Chars of a string, cut to `n` with '…' when longer. Code-point safe. */
function cut(text: string, n: number): string {
  if (n <= 0) return '';
  const chars = Array.from(text);
  return chars.length <= n ? text : chars.slice(0, Math.max(0, n - 1)).join('').trimEnd() + '…';
}
const pad = (text: string, n: number) => {
  const len = Array.from(text).length;
  return len >= n ? text : text + ' '.repeat(n - len);
};

interface Cells { cols: number; time: string; name: string; verb: string; target: string; nameColor: string }
interface ParkedRow { name: string; question: string; a: number; on: boolean; cols: number; text: string; hours: string }

export interface LogPanel {
  /** Eases the PARKED rows (fade in/out) from the scene. */
  update(scene: Scene, dt: number): void;
  draw(g: CanvasRenderingContext2D, area: Rect, lines: readonly LogLine[], v: Viewport, t: number): void;
  /** Ids with a PARKED row (also while it fades out), for tests. */
  parkedIds(): string[];
}

/**
 * The log: a header (`$ tail -f …`), one line per event (`HH:MM:SS name verb target`, newest at the bottom,
 * scrolling smoothly, fresh lines lit for a moment, a blinking cursor below the last) and, when any agent is
 * parked, a PARKED box at the bottom in dim amber without any pulse (`name — waitingFor`, cut to fit).
 * Column texts are cut by character count (monospace), cached per line, so a frame does no measuring.
 */
export function createLogPanel(): LogPanel {
  const cells = new WeakMap<LogLine, Cells>();
  const born = new WeakMap<LogLine, number>();
  const parked = new Map<string, ParkedRow>();
  let prevLast: LogLine | undefined;
  let scroll = 0;
  let lastT = 0;
  let boxH = 0;            // eased PARKED box height (px)
  let parkedVisible = 0;   // rows with a > 0
  /** Agents that are fresh waiting now: only their latest WAIT row is amber (amber is only for waiting). */
  const waitingNow = new Set<string>();
  const latestWait = new Set<string>();   // per draw: agents whose newest WAIT row has been drawn

  function cellsOf(L: LogLine, cols: number, nameCols: number, verbCols: number): Cells {
    let c = cells.get(L);
    if (c && c.cols === cols) return c;
    c = {
      cols,
      time: clock(L.at),
      name: pad(cut(L.name, nameCols - 1), nameCols),
      verb: pad(cut(L.verb, verbCols), verbCols + 1),   // fixed width, so targets stay aligned (`Asana · get…`)
      target: cut(L.target, cols - (9 + nameCols + verbCols + 1)),
      nameColor: `hsla(${L.hue} 85% 66% / 0.95)`,
    };
    cells.set(L, c);
    return c;
  }

  return {
    update(scene, dt) {
      waitingNow.clear();
      for (const a of scene.agents) if (a.state === 'waiting' && !a.parked && a.leavingSince === undefined) waitingNow.add(a.id);
      for (const r of parked.values()) r.on = false;
      for (const a of scene.agents) {
        if (!(a.state === 'waiting' && a.parked) || a.leavingSince !== undefined) continue;
        let r = parked.get(a.id);
        if (!r) {
          r = { name: a.name, question: '', a: 0, on: true, cols: 0, text: '', hours: '' };
          parked.set(a.id, r);
        }
        r.on = true;
        if (r.question !== (a.waitingFor ?? '') || r.name !== a.name) { r.question = a.waitingFor ?? ''; r.name = a.name; r.cols = 0; }
        const since = a.waitingSince ?? scene.now;
        const hours = `${Math.floor((scene.now - since) / 3_600_000)} h`;
        if (hours !== r.hours) { r.hours = hours; r.cols = 0; }
      }
      const k = 1 - Math.exp(-3 * dt);
      parkedVisible = 0;
      for (const [id, r] of parked) {
        r.a += ((r.on ? 1 : 0) - r.a) * k;
        if (!r.on && r.a < 0.01) parked.delete(id);
        else parkedVisible++;
      }
    },

    draw(g, A, lines, v, t) {
      const dt = clamp(t - lastT, 0, 0.1);
      lastT = t;
      const fs = clamp(A.w / 48, 11, 5 * v.s);
      const lh = fs * 1.5;
      const px = fs * 0.8;
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = 'rgba(0,9,4,0.84)';
      g.fillRect(A.x, A.y, A.w, A.h);
      g.strokeStyle = phosphor(0.3);
      g.lineWidth = 1;
      g.strokeRect(A.x + 0.5, A.y + 0.5, A.w - 1, A.h - 1);

      g.font = `${fs}px ${MONO}`;
      const charW = g.measureText('0').width || fs * 0.6;
      const cols = Math.max(20, Math.floor((A.w - 2 * px) / charW));
      const nameCols = clamp(Math.floor(cols * 0.24), 10, 18);
      const verbCols = clamp(Math.floor(cols * 0.16), 7, 12);

      // header
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      g.font = `600 ${fs}px ${MONO}`;
      g.fillStyle = phosphor(0.9);
      g.fillText(cut(HEADER, cols), A.x + px, A.y + fs * 1.55);
      g.fillStyle = phosphor(0.22);
      g.fillRect(A.x + px, A.y + fs * 2.25, A.w - 2 * px, 1);

      // PARKED box height, eased
      const maxRows = Math.max(1, Math.floor((A.h * 0.3) / lh) - 1);
      const shown = Math.min(parkedVisible, maxRows);
      const targetH = parkedVisible > 0 ? lh * (shown + (parkedVisible > maxRows ? 1 : 0)) + lh * 1.5 + fs * 0.8 : 0;
      boxH += (targetH - boxH) * (1 - Math.exp(-4 * dt));
      if (Math.abs(targetH - boxH) < 0.5) boxH = targetH;

      // the log lines
      const top = A.y + fs * 2.9;
      const bottom = A.y + A.h - (boxH > 1 ? boxH + fs * 0.6 : fs * 0.6);
      let added = 0;
      const last = lines.length ? lines[lines.length - 1] : undefined;
      if (last !== prevLast) {
        const i = prevLast ? lines.lastIndexOf(prevLast) : -1;
        added = i >= 0 ? lines.length - 1 - i : lines.length;
        for (let j = Math.max(0, lines.length - added); j < lines.length; j++) born.set(lines[j], t);
        if (!prevLast) added = 0;   // the first lines just appear, they do not scroll in
        prevLast = last;
      }
      // The cursor row sits under the last line; once the list is full it is anchored to the bottom, so a PARKED
      // box opening or closing slides the list instead of making it jump a row.
      const cursorY = Math.min(top + lines.length * lh, bottom - lh);
      const full = top + lines.length * lh > bottom - lh;
      if (added > 0 && full) scroll += Math.min(added, Math.ceil((bottom - top) / lh)) * lh;
      scroll *= Math.exp(-9 * dt);
      if (scroll < 0.3) scroll = 0;

      g.save();
      g.beginPath();
      g.rect(A.x + 1, top - fs * 0.2, A.w - 2, bottom - top + fs * 0.2);
      g.clip();
      g.font = `${fs}px ${MONO}`;
      latestWait.clear();
      for (let k = 0; k < lines.length; k++) {
        const L = lines[lines.length - 1 - k];
        // newest first: a WAIT row is amber only while it is its agent's latest and the agent still waits (fresh)
        const wait = L.kind === 'wait' && waitingNow.has(L.agentId) && !latestWait.has(L.agentId);
        if (L.kind === 'wait') latestWait.add(L.agentId);
        const y = cursorY - (k + 1) * lh + scroll;
        if (y < top - lh) break;
        if (y > bottom) continue;
        g.globalAlpha = y < top ? clamp(1 + (y - top) / lh, 0, 1) : 1;   // the top row fades as it scrolls off
        const c = cellsOf(L, cols, nameCols, verbCols);
        const b = born.get(L);
        const fresh = b === undefined ? 0 : clamp(1 - (t - b) / FRESH_S, 0, 1);
        if (fresh > 0) {
          g.fillStyle = wait ? `hsla(38 100% 62% / ${fresh * 0.14})` : phosphor(fresh * 0.12);
          g.fillRect(A.x + 1, y, A.w - 2, lh);
        }
        const by = y + lh * 0.72;
        let x = A.x + px;
        g.fillStyle = phosphorDim(0.5);
        g.fillText(c.time, x, by);
        x += 9 * charW;
        g.font = `600 ${fs}px ${MONO}`;
        g.fillStyle = wait ? AMBER : c.nameColor;
        g.fillText(c.name, x, by);
        x += nameCols * charW;
        // an answered or parked WAIT row is history: dim, like DONE and EXIT
        g.fillStyle = wait ? AMBER : L.kind === 'tool' ? 'rgba(205,255,222,0.95)'
          : L.kind === 'done' || L.kind === 'exit' || L.kind === 'wait' ? phosphorDim(0.55) : phosphor(0.85);
        g.fillText(c.verb, x, by);
        g.font = `${fs}px ${MONO}`;
        x += (verbCols + 1) * charW;
        g.fillStyle = wait ? 'hsla(38 100% 76% / 0.88)' : phosphorDim(0.75);
        g.fillText(c.target, x, by);
      }
      g.globalAlpha = 1;
      if (Math.sin(t * 3.4) > 0) {
        g.fillStyle = phosphor(0.85);
        g.fillRect(A.x + px, cursorY + scroll + lh * 0.15, fs * 0.6, fs);
      }
      g.restore();

      // PARKED box
      if (boxH > 1) {
        const bx = A.x + px * 0.6;
        const bw = A.w - px * 1.2;
        const by = A.y + A.h - boxH - fs * 0.6;
        g.save();
        g.beginPath();
        g.rect(bx, by, bw, boxH);
        g.clip();
        g.fillStyle = 'rgba(14,8,0,0.7)';
        g.fillRect(bx, by, bw, boxH);
        g.strokeStyle = 'hsla(38 50% 50% / 0.4)';
        g.strokeRect(bx + 0.5, by + 0.5, bw - 1, boxH - 1);
        g.font = `600 ${fs}px ${MONO}`;
        g.fillStyle = 'hsla(38 55% 58% / 0.75)';
        g.fillText(`PARKED (${parkedVisible})`, bx + px * 0.6, by + lh * 0.95);
        g.fillStyle = 'hsla(38 50% 50% / 0.25)';
        g.fillRect(bx + px * 0.6, by + lh * 1.3, bw - px * 1.2, 1);
        g.font = `${fs}px ${MONO}`;
        const rowCols = Math.max(10, Math.floor((bw - px * 1.2) / charW));
        let row = 0;
        for (const r of parked.values()) {
          if (row >= shown) break;
          if (r.cols !== rowCols) {
            r.cols = rowCols;
            r.text = cut(`${r.name} — ${r.question}`, rowCols - r.hours.length - 2);
          }
          const y = by + lh * 1.5 + row * lh + lh * 0.72;
          g.globalAlpha = r.a;
          g.textAlign = 'left';
          g.fillStyle = 'hsla(38 50% 60% / 0.7)';
          g.fillText(r.text, bx + px * 0.6, y);
          g.textAlign = 'right';
          g.fillStyle = 'hsla(38 40% 50% / 0.55)';
          g.fillText(r.hours, bx + bw - px * 0.6, y);
          row++;
        }
        g.globalAlpha = 1;
        g.textAlign = 'left';
        if (parkedVisible > shown) {
          g.fillStyle = 'hsla(38 40% 50% / 0.55)';
          g.fillText(`… +${parkedVisible - shown}`, bx + px * 0.6, by + lh * 1.5 + shown * lh + lh * 0.72);
        }
        g.restore();
      }
    },
    parkedIds: () => [...parked.keys()],
  };
}
