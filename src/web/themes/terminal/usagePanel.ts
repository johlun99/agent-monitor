// The usage panel under the log: session and week meters with reset times and the session projection, a stacked
// chart of tokens per minute for the last 5 h per project, and the agents burning the most tokens right now.
import { projectHue } from '../../../shared/color.js';
import type { Usage, UsageLimits, UsageWindow } from '../../../shared/model.js';
import type { Rect } from '../../layout/geom.js';
import type { Viewport } from '../../layout/viewport.js';
import type { Scene } from '../theme.js';
import { clamp, MONO, nodeColor, phosphor, phosphorDim } from './style.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const HEADER = '$ claude usage --watch';
/** Usage warnings are red; amber stays reserved for "waiting for you". */
export const USAGE_RED = 'hsl(352 100% 64%)';
const WHITE_HOT = 'rgba(235,255,245,1)';
const DAYS = ['sön', 'mån', 'tis', 'ons', 'tor', 'fre', 'lör'];
/** Projects drawn in their own colour in the chart; the rest are summed as "others". */
const CHART_PROJECTS = 4;
const JUST_NOW_MAX = 4;
/** Meters of a stale reading are drawn at this alpha. */
const STALE_ALPHA = 0.45;
const NO_DASH: number[] = [];

const two = (n: number) => (n < 10 ? `0${n}` : String(n));

/** `HH:MM` in local time. */
export function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** `1 h 12 min`, `35 min` or `2 h` (rounded to whole minutes, never negative). */
function formatDuration(ms: number): string {
  const m = Math.max(0, Math.round(ms / MIN));
  const h = Math.floor(m / 60);
  if (h === 0) return `${m} min`;
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
}

/** `om 1 h 12 min` or `om 35 min`. */
export const formatIn = (ms: number) => `om ${formatDuration(ms)}`;

/** The weekday and time of the weekly reset: `tor 09:00`. */
export function formatResetWeek(ms: number): string {
  return `${DAYS[new Date(ms).getDay()]} ${formatClock(ms)}`;
}

/** `850`, `5.1k`, `12.4k`, `1.2M`. */
export function formatTokens(n: number): string {
  if (!(n >= 0)) return '0';
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/**
 * The session projection line: `▲ +31 %/h → 100 % kl 13:25, 35 min före reset` when the session runs out before
 * its reset (a warning, drawn red), `+12 %/h · räcker till reset` otherwise (dim), undefined without a projection.
 */
export function formatProjection(p: UsageLimits['projection'], session: UsageWindow, now: number): string | undefined {
  if (!p || !Number.isFinite(p.ratePerHour)) return undefined;
  const r = Math.round(p.ratePerHour);
  const rate = `${r < 0 ? '−' : '+'}${Math.abs(r)} %/h`;
  if (!p.beforeReset || !(p.ratePerHour > 0)) return `${rate} · räcker till reset`;
  const hitsAt = p.hitsAt ?? now + ((100 - session.pct) / p.ratePerHour) * HOUR;
  return `▲ ${rate} → 100 % kl ${formatClock(hitsAt)}, ${formatDuration(session.resetsAt - hitsAt)} före reset`;
}

/** Meter colour: phosphor green under 70 %, white-hot 70–90 %, red above 90 %. */
export function meterColor(pct: number): string {
  if (pct > 90) return USAGE_RED;
  if (pct >= 70) return WHITE_HOT;
  return phosphor(1);
}

/** The smallest of 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10^k that is at least `x` (the chart's scale). */
export function niceCeil(x: number): number {
  if (!(x > 0)) return 1;
  const e = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * e >= x - 1e-9) return m * e;
  return 10 * e;
}

/** Chars of a string, cut to `n` with '…' when longer. */
function cut(text: string, n: number): string {
  if (n <= 0) return '';
  const chars = Array.from(text);
  return chars.length <= n ? text : chars.slice(0, Math.max(0, n - 1)).join('').trimEnd() + '…';
}

interface Texts {
  updated: string; session: string; projection?: string; warn: boolean; week: string;
  ghostTo: number;   // projected session % at the reset (≤ 100), or NaN for no ghost bar
}

interface Chart {
  key: string;
  /**
   * Per series (top projects, then "others"): its colour, and per bucket its bar height and the stack below it
   * (both 0..1 of the scale).
   */
  series: { color: string; h: Float32Array; below: Float32Array }[];
  n: number;
  /** The scale (a round number) and whether any bucket has tokens at all. */
  max: number;
  any: boolean;
  scale: string;
}

interface JustNow { name: string; rate: string; text: string; len: number; color: string }

export interface UsagePanel {
  /** Picks up agent names and colours for the "just nu" row. */
  update(scene: Scene): void;
  /**
   * Draws into `area` (frame and clip). `layout`, the panel's rect when fully open, is what the content is laid
   * out against (default: `area`), so an opening or closing panel reveals the final layout instead of squashing it.
   */
  draw(
    g: CanvasRenderingContext2D, area: Rect, usage: Usage | undefined, v: Viewport, now: number, alpha: number,
    layout?: Rect,
  ): void;
}

/**
 * The panel, in the log panel's style (same frame, `MONO`, phosphor). Stacked in a tall area; in a wide one (the
 * portrait Dell) the meters sit on the left and the chart on the right. Text is laid out by character count
 * (monospace, one measurement per font size); the formatted texts and the chart's bar heights are cached and only
 * rebuilt when their inputs change.
 */
export function createUsagePanel(): UsagePanel {
  const agents = new Map<string, { name: string; hue: number; color: string; seen: number }>();
  let frame = 0;
  let charFont = '';
  let charW = 0;
  let textsKey = '';
  let texts: Texts | undefined;
  let chart: Chart | undefined;
  let justKey = '';
  let just: JustNow[] = [];
  let justMore = false;

  function measureChar(g: CanvasRenderingContext2D, fs: number): number {
    const font = `${fs}px ${MONO}`;
    if (font !== charFont) {
      g.font = font;
      charFont = font;
      charW = g.measureText('0').width || fs * 0.6;
    }
    return charW;
  }

  function textsFor(L: UsageLimits, now: number): Texts {
    const s = L.session;
    const w = L.week;
    const p = L.projection;
    const key = `${Math.floor(now / MIN)}|${L.updatedAt}|${L.stale}|${s.pct}|${s.resetsAt}|${w.pct}|${w.resetsAt}|${w.evenPacePct}|${p?.ratePerHour}|${p?.hitsAt}|${p?.beforeReset}`;
    if (key === textsKey && texts) return texts;
    textsKey = key;
    const left = s.resetsAt - now;
    const proj = L.stale ? undefined : formatProjection(p, s, now);
    const ghost = !L.stale && p && p.ratePerHour > 0 && left > 0
      ? Math.min(100, s.pct + (p.ratePerHour * left) / HOUR) : NaN;
    texts = {
      updated: `uppdaterad ${formatClock(L.updatedAt)}`,
      session: `reset ${formatClock(s.resetsAt)} · ${formatIn(left)}`,
      projection: proj,
      warn: proj !== undefined && !!p?.beforeReset && p.ratePerHour > 0,
      week: `reset ${formatResetWeek(w.resetsAt)} · jämn takt: ${Math.round(w.evenPacePct)} % · du ligger ${w.pct > w.evenPacePct ? 'över' : 'under'}`,
      ghostTo: ghost > s.pct ? ghost : NaN,
    };
    return texts;
  }

  function chartFor(burn: Usage['burn'] | undefined): Chart | undefined {
    const buckets = burn?.buckets ?? [];
    const n = buckets.length;
    if (n === 0 || !burn) return undefined;
    // a cheap signature of the data: the first bucket, the count and the total (the latest bucket keeps growing)
    let total = 0;
    for (const b of buckets) for (const k in b.byProject) total += b.byProject[k];
    // every bucket over its full length: the latest one grows as its minutes pass (dividing it by the minutes so
    // far instead would make a spike at the start of each bucket and squash the scale)
    const bucketMin = Math.max(1, burn.bucketMs / MIN);
    const key = `${buckets[0].at}|${n}|${total}`;
    if (chart && chart.key === key) return chart;
    // the projects with the most tokens over the window get their own colour
    const sums = new Map<string, number>();
    for (const b of buckets) for (const k in b.byProject) sums.set(k, (sums.get(k) ?? 0) + b.byProject[k]);
    const top = [...sums.entries()].filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, CHART_PROJECTS).map((e) => e[0]);
    const series = [
      ...top.map((name) => ({ color: nodeColor('working', projectHue(name), 0.85), h: new Float32Array(n), below: new Float32Array(n) })),
      { color: phosphorDim(0.4), h: new Float32Array(n), below: new Float32Array(n) },
    ];
    const perMin = new Float32Array(n);
    let max = 0;
    for (let i = 0; i < n; i++) {
      const mins = bucketMin;
      let rest = 0;
      for (const k in buckets[i].byProject) {
        const v = buckets[i].byProject[k] / mins;
        const j = top.indexOf(k);
        if (j >= 0) series[j].h[i] = v;
        else rest += v;
        perMin[i] += v;
      }
      series[series.length - 1].h[i] = rest;
      if (perMin[i] > max) max = perMin[i];
    }
    const scale = niceCeil(max);
    const acc = new Float32Array(n);
    for (const s of series) {
      for (let i = 0; i < n; i++) {
        s.h[i] /= scale;
        s.below[i] = acc[i];
        acc[i] += s.h[i];
      }
    }
    chart = { key, series, n, max: scale, any: max > 0, scale: formatTokens(scale) };
    return chart;
  }

  /** The agents burning the most right now (tokensPerMin > 0 only), with their names and node colours. */
  function justNowFor(usage: Usage | undefined): void {
    const top = usage?.top ?? [];
    let key = '';
    for (const t of top) {
      if (!(t.tokensPerMin > 0)) continue;
      key += `${t.agentId}:${formatTokens(t.tokensPerMin)}:${agents.get(t.agentId)?.name}|`;
    }
    if (key === justKey) return;
    justKey = key;
    just = [];
    justMore = false;
    for (const t of top) {
      if (!(t.tokensPerMin > 0)) continue;   // live agents with no burn right now are left out
      const a = agents.get(t.agentId);
      if (!a) continue;
      if (just.length >= JUST_NOW_MAX) { justMore = true; break; }
      const rate = formatTokens(t.tokensPerMin);
      const text = `${a.name} ${rate}`;
      just.push({ name: a.name, rate, text, len: Array.from(text).length, color: a.color });
    }
  }

  /** A meter: label, a dashed fill in the meter colour, an optional ghost bar and tick, and the percent. */
  function drawMeter(
    g: CanvasRenderingContext2D, label: string, pct: number, x: number, w: number, y: number, fs: number, cw: number,
    alpha: number, ghostTo: number, warn: boolean, tick: number,
  ) {
    const labelW = 8 * cw;
    const pctW = 5 * cw;
    const tx = x + labelW;
    const tw = Math.max(cw * 4, w - labelW - pctW - cw * 0.8);
    const th = Math.max(8, fs * 0.85);
    const ty = y - th / 2;
    const p = clamp(Number.isFinite(pct) ? pct : 0, 0, 100);
    const color = meterColor(p);
    g.globalAlpha = alpha;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.font = `${fs}px ${MONO}`;
    g.fillStyle = phosphorDim(0.85);
    g.fillText(label, x, y);
    // track
    g.lineWidth = 1;
    g.strokeStyle = phosphorDim(0.5);
    g.strokeRect(tx + 0.5, ty + 0.5, tw - 1, th - 1);
    const inner = th - 4;
    const fw = (tw - 4) * (p / 100);
    if (fw > 0.5) {
      // a soft glow behind, then the segmented fill (one dashed stroke)
      g.globalAlpha = alpha * 0.16;
      g.fillStyle = color;
      g.fillRect(tx + 2 - th * 0.25, ty - th * 0.3, fw + th * 0.5, th * 1.6);
      g.globalAlpha = alpha;
      g.strokeStyle = color;
      g.lineWidth = inner;
      const seg = Math.max(3, th * 0.5);
      g.setLineDash([seg, Math.max(1, seg * 0.22)]);
      g.lineDashOffset = 0;
      g.beginPath();
      g.moveTo(tx + 2, y);
      g.lineTo(tx + 2 + fw, y);
      g.stroke();
    }
    if (Number.isFinite(ghostTo) && ghostTo > p) {
      // where the session lands at its reset at the current pace: red when it runs out first
      const gx = tx + 2 + fw;
      const gw = (tw - 4) * ((Math.min(100, ghostTo) - p) / 100);
      g.globalAlpha = alpha * (warn ? 0.6 : 0.35);
      g.strokeStyle = warn ? USAGE_RED : phosphorDim(1);
      g.lineWidth = inner;
      const d = Math.max(2, th * 0.2);
      g.setLineDash([d, d]);
      g.beginPath();
      g.moveTo(gx, y);
      g.lineTo(gx + gw, y);
      g.stroke();
      g.globalAlpha = alpha;
    }
    g.setLineDash(NO_DASH);
    if (Number.isFinite(tick)) {
      // the even-pace marker
      const kx = Math.round(tx + 2 + (tw - 4) * clamp(tick, 0, 100) / 100) + 0.5;
      g.strokeStyle = 'rgba(205,255,222,0.9)';
      g.lineWidth = Math.max(1, fs * 0.1);
      g.beginPath();
      g.moveTo(kx, ty - th * 0.35);
      g.lineTo(kx, ty + th * 1.35);
      g.stroke();
    }
    g.textAlign = 'right';
    g.font = `600 ${fs * 1.1}px ${MONO}`;
    g.fillStyle = color;
    g.fillText(`${Math.round(p)}%`, x + w, y);
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    return tx;
  }

  return {
    update(scene) {
      // kept per agent and only rebuilt when its name or hue changes, so a frame allocates nothing here
      frame++;
      for (const a of scene.agents) {
        const e = agents.get(a.id);
        if (!e) agents.set(a.id, { name: a.name, hue: a.hue, color: nodeColor('working', a.hue, 0.95, 4), seen: frame });
        else {
          e.seen = frame;
          e.name = a.name;
          if (e.hue !== a.hue) { e.hue = a.hue; e.color = nodeColor('working', a.hue, 0.95, 4); }
        }
      }
      for (const [id, e] of agents) if (e.seen !== frame) agents.delete(id);
    },

    draw(g, A, usage, v, now, alpha, layout) {
      if (!(alpha > 0.005) || !(A.w > 2) || !(A.h > 2)) return;
      // content is laid out against the final rect (F) and only clipped to the current one (A), so while the panel
      // opens or closes it is revealed in place instead of being re-laid out (and flipping layout mode) every frame
      const F = layout ?? A;
      const fs = clamp(F.w / 48, 11, 5 * v.s);
      const lh = fs * 1.5;
      const px = fs * 0.8;
      const cw = measureChar(g, fs);
      g.save();
      g.beginPath();
      g.rect(A.x, A.y, A.w, A.h);
      g.clip();
      g.globalAlpha = alpha;
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = 'rgba(0,9,4,0.84)';
      g.fillRect(A.x, A.y, A.w, A.h);
      g.strokeStyle = phosphor(0.3);
      g.lineWidth = 1;
      g.strokeRect(A.x + 0.5, A.y + 0.5, A.w - 1, A.h - 1);

      const L = usage?.limits;
      const T = L ? textsFor(L, now) : undefined;
      const cols = Math.max(10, Math.floor((F.w - 2 * px) / cw));

      // header
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      g.font = `600 ${fs}px ${MONO}`;
      g.fillStyle = phosphor(0.9);
      g.fillText(HEADER, F.x + px, F.y + fs * 1.55);
      if (T && cols >= HEADER.length + T.updated.length + 2) {
        g.textAlign = 'right';
        g.font = `${fs}px ${MONO}`;
        g.fillStyle = phosphorDim(0.6);
        g.fillText(T.updated, F.x + F.w - px, F.y + fs * 1.55);
        g.textAlign = 'left';
      }
      g.fillStyle = phosphor(0.22);
      g.fillRect(F.x + px, F.y + fs * 2.25, F.w - 2 * px, 1);

      // columns: stacked, or meters and "just nu" left / chart right when the area is wide (the portrait Dell)
      const top = F.y + fs * 2.9;
      const bottom = F.y + F.h - fs * 0.5;
      const meterH = lh * 5.9;
      const titleH = lh * 1.25;
      const axisH = fs * 1.4;
      const wide = F.w > F.h * 1.6;
      const innerW = F.w - 2 * px;
      const leftW = wide ? clamp(62 * cw, innerW * 0.42, innerW * 0.58) : innerW;
      const mx = F.x + px;
      const cx = wide ? mx + leftW + px * 2 : mx;
      const cWidth = wide ? F.x + F.w - px - cx : innerW;
      let my: number;        // top of the meter block
      let chartTop: number;  // top of the chart title row
      let gh: number;        // chart height
      let justY: number;     // the "just nu" row (stacked) or its label above the list (wide)
      if (wide) {
        const leftH = meterH + lh * (1.4 + JUST_NOW_MAX);
        my = top + Math.max(lh * 0.3, (bottom - top - leftH) / 2);
        justY = my + meterH + lh * 0.9;
        chartTop = top + lh * 0.3;
        gh = bottom - lh * 0.2 - axisH - (chartTop + titleH);
        g.fillStyle = phosphor(0.12);
        g.fillRect(mx + leftW + px - 0.5, top + lh * 0.3, 1, bottom - top - lh * 0.6);
      } else {
        // the chart gets up to 0.45 of its width in height; spare height goes to air between the blocks
        const fixed = lh * 0.3 + meterH + lh * 0.6 + titleH + axisH + lh * 1.1;
        const avail = bottom - top - fixed;
        gh = Math.min(avail, cWidth * 0.45);
        const spare = Math.max(0, avail - gh);
        my = top + lh * 0.3 + spare * 0.3;
        chartTop = my + meterH + lh * 0.6 + spare * 0.4;
        justY = chartTop + titleH + gh + axisH + lh * 0.6;
      }
      const meterCols = Math.max(10, Math.floor(leftW / cw));

      // meters
      if (L && T) {
        const ma = alpha * (L.stale ? STALE_ALPHA : 1);
        let y = my + lh * 0.55;
        const tx = drawMeter(g, 'SESSION', L.session.pct, mx, leftW, y, fs, cw, ma, T.ghostTo, T.warn, NaN);
        const metaCols = Math.max(10, Math.floor((mx + leftW - tx) / cw));
        g.font = `${fs}px ${MONO}`;
        g.textBaseline = 'middle';
        y += lh * 1.1;
        g.globalAlpha = ma;
        g.fillStyle = phosphorDim(0.8);
        g.fillText(cut(T.session, metaCols), tx, y);
        y += lh;
        if (T.projection) {
          g.fillStyle = T.warn ? USAGE_RED : phosphorDim(0.6);
          g.fillText(cut(T.projection, metaCols), tx, y);
        }
        y += lh * 1.3;
        drawMeter(g, 'WEEK', L.week.pct, mx, leftW, y, fs, cw, ma, NaN, false, L.week.evenPacePct);
        y += lh * 1.1;
        g.font = `${fs}px ${MONO}`;
        g.textBaseline = 'middle';
        g.globalAlpha = ma;
        g.fillStyle = phosphorDim(0.8);
        g.fillText(cut(T.week, metaCols), tx, y);
        g.textBaseline = 'alphabetic';
      } else {
        const y = my + meterH / 2;
        g.globalAlpha = alpha;
        g.font = `${fs}px ${MONO}`;
        g.textBaseline = 'middle';
        g.fillStyle = phosphor(0.8);
        g.fillText(cut('Ingen usage-data än', meterCols), mx, y - lh * 0.5);
        g.fillStyle = phosphorDim(0.55);
        g.fillText(cut('Lägg till statusraden: npm run statusline', meterCols), mx, y + lh * 0.5);
        g.textBaseline = 'alphabetic';
      }

      // chart title
      g.globalAlpha = alpha;
      const chartCols = Math.max(10, Math.floor(cWidth / cw));
      const nowText = `nu ${formatTokens(usage?.burn.nowPerMin ?? 0)}`;
      g.textBaseline = 'middle';
      g.font = `600 ${fs}px ${MONO}`;
      g.fillStyle = phosphor(0.85);
      g.fillText(cut('TOKENS/MIN · senaste 5 h', chartCols - nowText.length - 1), cx, chartTop + lh * 0.55);
      g.textAlign = 'right';
      g.font = `${fs}px ${MONO}`;
      g.fillStyle = phosphorDim(0.75);
      g.fillText(nowText, cx + cWidth, chartTop + lh * 0.55);
      g.textAlign = 'left';

      // the chart: stacked bars per bucket, the largest project at the bottom, "others" on top
      const gTop = chartTop + titleH;
      const base = gTop + gh;
      if (gh > fs) {
        const C = chartFor(usage?.burn);
        g.fillStyle = phosphor(0.1);
        for (let k = 1; k <= 2; k++) g.fillRect(cx, base - (gh * k) / 2, cWidth, 1);   // gridlines at half and full scale
        if (C) {
          const slot = cWidth / C.n;
          const bw = Math.max(1, slot * 0.78);
          for (const s of C.series) {
            g.fillStyle = s.color;
            for (let i = 0; i < C.n; i++) {
              const h = s.h[i] * gh;
              if (!(h > 0.3)) continue;
              // the newest bucket is still filling up: dimmer, so its short bar does not read as a dip
              g.globalAlpha = i === C.n - 1 ? alpha * 0.45 : alpha;
              g.fillRect(cx + i * slot + (slot - bw) / 2, base - s.below[i] * gh - h, bw, h);
            }
            g.globalAlpha = alpha;
          }
          if (C.any) {
            g.font = `${fs * 0.8}px ${MONO}`;
            g.fillStyle = phosphorDim(0.6);
            g.textBaseline = 'top';
            g.fillText(C.scale, cx + fs * 0.2, gTop + fs * 0.25);
          }
        }
        g.fillStyle = phosphorDim(0.5);
        g.fillRect(cx, base, cWidth, 1);
        g.font = `${fs * 0.8}px ${MONO}`;
        g.textBaseline = 'top';
        g.fillStyle = phosphorDim(0.6);
        g.fillText('−5 h', cx, base + fs * 0.3);
        g.textAlign = 'right';
        g.fillStyle = phosphor(0.8);
        g.fillText('nu', cx + cWidth, base + fs * 0.3);
        g.textAlign = 'left';
      }

      // just nu: one row under the chart, or a list under the meters when wide
      justNowFor(usage);
      g.textBaseline = 'middle';
      g.font = `${fs}px ${MONO}`;
      g.fillStyle = phosphor(0.75);
      const jx = wide ? mx : cx;
      g.fillText('just nu:', jx, justY);
      if (just.length === 0) {
        g.fillStyle = phosphorDim(0.45);
        g.fillText('–', jx + 9 * cw, justY);
      } else if (wide) {
        const rows = Math.min(just.length, Math.max(0, Math.floor((bottom - justY - lh * 0.5) / lh)));
        const q = fs * 0.32;
        for (let i = 0; i < rows; i++) {
          const e = just[i];
          const y = justY + (i + 1) * lh;
          g.fillStyle = e.color;
          g.fillRect(mx + cw * 0.5 - q, y - q, q * 2, q * 2);
          g.fillText(cut(e.name, meterCols - 4 - e.rate.length), mx + cw * 2, y);
          g.textAlign = 'right';
          g.fillText(e.rate, mx + leftW, y);
          g.textAlign = 'left';
        }
      } else {
        let col = 9;
        let shown = 0;
        for (const e of just) {
          const sep = shown ? 3 : 0;   // ' · '
          if (col + sep + e.len > chartCols) break;
          if (sep) {
            g.fillStyle = phosphorDim(0.5);
            g.fillText('·', cx + (col + 1) * cw, justY);
          }
          col += sep;
          g.fillStyle = e.color;
          g.fillText(e.text, cx + col * cw, justY);
          col += e.len;
          shown++;
        }
        if ((shown < just.length || justMore) && col + 2 <= chartCols) {
          g.fillStyle = phosphorDim(0.5);
          g.fillText('…', cx + (col + 1) * cw, justY);
        }
      }
      g.textBaseline = 'alphabetic';
      g.globalAlpha = 1;
      g.restore();
    },
  };
}
