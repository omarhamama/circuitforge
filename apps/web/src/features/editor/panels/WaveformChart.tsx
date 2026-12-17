'use client';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatEngineering } from '@circuitforge/core-model';
import { useI18n } from '@/i18n/client';
import { useTheme } from '@/lib/theme';

export interface Series {
  id: string;
  label: string;
  color: string;
  unit: string;
  values: number[];
}

interface Props {
  x: { values: number[]; unit: string; label: string };
  series: Series[];
  cursorIndex: number | null;
  onCursor: (index: number | null) => void;
}

/**
 * Fills `{name}` placeholders of a translated message with React nodes, so
 * values (engineering numbers, times) can be isolated left-to-right inside
 * text that follows the interface direction.
 */
export function fillNodes(template: string, values: Record<string, ReactNode>): ReactNode {
  return template.split(/(\{\w+\})/).map((part, i) => {
    const key = /^\{(\w+)\}$/.exec(part)?.[1];
    return <Fragment key={i}>{key !== undefined && key in values ? values[key] : part}</Fragment>;
  });
}

/** A value that reads left-to-right in any interface direction ("-1.2 V", "V(OUT)"). */
export const Ltr = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span dir="ltr" className={className}>
    {children}
  </span>
);

const PAD = { left: 64, right: 14, top: 8, bottom: 22 };
const PANE_GAP = 10;

function niceTicks(min: number, max: number, count: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [min];
  const span = max - min;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

function nearestIndex(values: number[], target: number): number {
  let lo = 0;
  let hi = values.length - 1;
  const ascending = (values[hi] ?? 0) >= (values[0] ?? 0);
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((values[mid]! < target) === ascending) lo = mid;
    else hi = mid;
  }
  return Math.abs(values[lo]! - target) <= Math.abs(values[hi]! - target) ? lo : hi;
}

/**
 * Canvas waveform viewer: one pane per unit (V, A, W), shared x axis,
 * min/max decimation per pixel column, drag-to-zoom, double-click to reset,
 * hover readout, click to pin the cursor used by schematic readouts.
 */
export function WaveformChart({ x, series, cursorIndex, onCursor }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 600, h: 200 });
  const [range, setRange] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const theme = useTheme();
  const { t } = useI18n();

  const fullRange = useMemo<[number, number]>(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of x.values) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return lo < hi ? [lo, hi] : [lo - 1, hi + 1];
  }, [x.values]);
  const [x0, x1] = range ?? fullRange;

  useEffect(() => setRange(null), [x.values]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(200, r.width), h: Math.max(120, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const panes = useMemo(() => {
    const groups = new Map<string, Series[]>();
    for (const s of series) {
      const list = groups.get(s.unit) ?? [];
      list.push(s);
      groups.set(s.unit, list);
    }
    return [...groups.entries()].map(([unit, list]) => ({ unit, series: list }));
  }, [series]);

  const plotW = size.w - PAD.left - PAD.right;
  const paneH = panes.length > 0 ? (size.h - PAD.top - PAD.bottom - PANE_GAP * (panes.length - 1)) / panes.length : 0;
  const sx = (v: number) => PAD.left + ((v - x0) / (x1 - x0 || 1)) * plotW;
  const xAt = (px: number) => x0 + ((px - PAD.left) / plotW) * (x1 - x0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size.w * dpr;
    canvas.height = size.h * dpr;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement);
    const fg = css.getPropertyValue('--fg-muted').trim() || '#9aa5b4';
    const grid = css.getPropertyValue('--border').trim() || '#222a35';
    const bg = css.getPropertyValue('--panel').trim() || '#10141b';
    const font = `${css.getPropertyValue('--font-jetbrains').trim() || 'ui-monospace'}, monospace`;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size.w, size.h);
    ctx.font = `10px ${font}`;

    const n = x.values.length;
    panes.forEach((pane, pi) => {
      const top = PAD.top + pi * (paneH + PANE_GAP);
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of pane.series) {
        for (let i = 0; i < n; i++) {
          const xv = x.values[i]!;
          if (xv < x0 || xv > x1) continue;
          const v = s.values[i]!;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      if (!Number.isFinite(lo)) [lo, hi] = [-1, 1];
      if (hi - lo < 1e-15 + Math.abs(hi) * 1e-9) {
        const pad = Math.abs(hi) * 0.1 || 1;
        lo -= pad;
        hi += pad;
      } else {
        const pad = (hi - lo) * 0.06;
        lo -= pad;
        hi += pad;
      }
      const sy = (v: number) => top + paneH - ((v - lo) / (hi - lo)) * paneH;

      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.fillStyle = fg;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const t of niceTicks(lo, hi, Math.max(2, Math.floor(paneH / 28)))) {
        const y = Math.round(sy(t)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(PAD.left, y);
        ctx.lineTo(PAD.left + plotW, y);
        ctx.stroke();
        ctx.fillText(formatEngineering(t, pane.unit, 3), PAD.left - 6, y);
      }
      ctx.strokeRect(PAD.left + 0.5, top + 0.5, plotW - 1, paneH - 1);

      ctx.save();
      ctx.beginPath();
      ctx.rect(PAD.left, top, plotW, paneH);
      ctx.clip();
      for (const s of pane.series) {
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let started = false;
        if (n > plotW * 2) {
          // Min/max per pixel column keeps peaks visible without drawing every point.
          let col = -1;
          let mn = 0;
          let mx = 0;
          const flush = () => {
            if (col < 0) return;
            if (!started) {
              ctx.moveTo(col, sy(mn));
              started = true;
            }
            ctx.lineTo(col, sy(mn));
            ctx.lineTo(col, sy(mx));
          };
          for (let i = 0; i < n; i++) {
            const xv = x.values[i]!;
            if (xv < x0 || xv > x1) continue;
            const c = Math.round(sx(xv));
            const v = s.values[i]!;
            if (c !== col) {
              flush();
              col = c;
              mn = v;
              mx = v;
            } else {
              if (v < mn) mn = v;
              if (v > mx) mx = v;
            }
          }
          flush();
        } else {
          for (let i = 0; i < n; i++) {
            const px = sx(x.values[i]!);
            const py = sy(s.values[i]!);
            if (!started) {
              ctx.moveTo(px, py);
              started = true;
            } else ctx.lineTo(px, py);
          }
        }
        ctx.stroke();
      }
      ctx.restore();
    });

    // X axis
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const t of niceTicks(x0, x1, Math.max(2, Math.floor(plotW / 90)))) {
      ctx.fillText(formatEngineering(t, x.unit, 3), sx(t), size.h - PAD.bottom + 6);
    }

    const drawCursor = (index: number, color: string, dash: number[]) => {
      const xv = x.values[index];
      if (xv === undefined || xv < x0 || xv > x1) return;
      const px = Math.round(sx(xv)) + 0.5;
      ctx.strokeStyle = color;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(px, PAD.top);
      ctx.lineTo(px, size.h - PAD.bottom);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const accent = css.getPropertyValue('--accent').trim() || '#ff8a3d';
    if (cursorIndex !== null) drawCursor(cursorIndex, accent, []);
    if (hover !== null) drawCursor(hover, fg, [3, 3]);
    if (drag) {
      ctx.fillStyle = 'rgba(96,165,250,0.15)';
      ctx.fillRect(Math.min(drag.from, drag.to), PAD.top, Math.abs(drag.to - drag.from), size.h - PAD.top - PAD.bottom);
    }
  }, [size, x, panes, x0, x1, paneH, plotW, hover, cursorIndex, drag, theme]); // eslint-disable-line react-hooks/exhaustive-deps

  const readIndex = hover ?? cursorIndex;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* The plot and its axes read left-to-right in every language. */}
      <div ref={wrapRef} className="relative min-h-0 flex-1" dir="ltr">
        <canvas
          ref={canvasRef}
          style={{ width: size.w, height: size.h }}
          className="block cursor-crosshair"
          data-testid="waveform-canvas"
          onPointerDown={(e) => {
            const px = e.nativeEvent.offsetX;
            (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
            setDrag({ from: px, to: px });
          }}
          onPointerMove={(e) => {
            const px = e.nativeEvent.offsetX;
            if (px >= PAD.left && px <= PAD.left + plotW && x.values.length > 0) setHover(nearestIndex(x.values, xAt(px)));
            else setHover(null);
            if (drag) setDrag({ ...drag, to: px });
          }}
          onPointerLeave={() => setHover(null)}
          onPointerUp={(e) => {
            const px = e.nativeEvent.offsetX;
            if (drag && Math.abs(px - drag.from) > 6) {
              const a = xAt(Math.min(drag.from, px));
              const b = xAt(Math.max(drag.from, px));
              setRange([Math.max(a, fullRange[0]), Math.min(b, fullRange[1])]);
            } else if (x.values.length > 0) {
              onCursor(nearestIndex(x.values, xAt(px)));
            }
            setDrag(null);
          }}
          onDoubleClick={() => setRange(null)}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-1.5 font-mono text-[11px]">
        {readIndex !== null ? (
          <span className="text-fg-subtle" dir="ltr">
            <bdi>{x.label}</bdi> = {formatEngineering(x.values[readIndex] ?? 0, x.unit)}
          </span>
        ) : (
          <span className="text-fg-subtle rtl:font-sans">{t.sim.waveforms.hint}</span>
        )}
        {series.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-full" style={{ background: s.color }} />
            <Ltr className="text-fg-muted">{s.label}</Ltr>
            {readIndex !== null ? <Ltr className="text-fg">{formatEngineering(s.values[readIndex] ?? NaN, s.unit)}</Ltr> : null}
          </span>
        ))}
      </div>
    </div>
  );
}
