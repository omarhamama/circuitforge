'use client';
import { Download } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatEngineering } from '@circuitforge/core-model';
import { toChar, toVcd, type Logic } from '@circuitforge/digital-simulator';
import { naturalCompare, toCsv } from '@circuitforge/schematic-engine';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n/client';
import { useTheme } from '@/lib/theme';
import { downloadBlob, safeFileName } from '@/lib/utils';
import { setLogicCursor } from '../logic';
import { derived, useEditor } from '../store';
import { fillNodes, Ltr } from './WaveformChart';

interface Row {
  key: string;
  netId: string;
  name: string;
  times: number[];
  values: Logic[];
  truncated: boolean;
  rail: boolean;
}

const LABEL_W = 132;
const ROW_H = 24;
const AXIS_H = 20;

function valueAt(row: Row, ps: number): Logic {
  let lo = 0;
  let hi = row.times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (row.times[mid]! <= ps) lo = mid;
    else hi = mid - 1;
  }
  return row.values[lo] ?? 3;
}

function ticks(min: number, max: number, count: number): number[] {
  const span = max - min;
  if (span <= 0) return [min];
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v);
  return out;
}

/** Timing diagram of logic traces: from a logic run (batch or live) or the digital half of a mixed analog run. */
export function LogicAnalyzer() {
  const logic = useEditor((s) => s.logic);
  const mixed = useEditor((s) => s.sim.bindings?.digital);
  const doc = useEditor((s) => s.doc);
  const theme = useTheme();
  const { t, f } = useI18n();
  const truncatedLabel = t.sim.logic.truncated;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 600, h: 200 });
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [range, setRange] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const [scroll, setScroll] = useState(0);

  const source = useMemo(() => {
    const conn = derived(doc).connectivity;
    const isRail = (netId: string) => {
      const net = conn.netById.get(netId);
      return !!net && (net.isGround || net.nameSource === 'power');
    };
    if (logic.traces && logic.build) {
      const rows: Row[] = logic.build.nets.map((n, i) => ({ key: `${n.netId}`, netId: n.netId, name: n.name, ...logic.traces![i]!, rail: isRail(n.netId) }));
      return { kind: logic.phase === 'live' ? ('live' as const) : ('logic' as const), rows, endPs: logic.endPs };
    }
    if (mixed) {
      const rows: Row[] = mixed.nets.map((n) => ({ key: n.netId, netId: n.netId, name: n.name, times: n.times, values: n.values, truncated: n.truncated, rail: isRail(n.netId) }));
      return { kind: 'mixed' as const, rows, endPs: mixed.endPs };
    }
    return null;
  }, [logic.traces, logic.build, logic.phase, logic.endPs, mixed, doc]);

  const rows = useMemo(
    () =>
      (source?.rows ?? [])
        .filter((r) => !(hidden[r.key] ?? r.rail))
        .sort((a, b) => {
          const named = (r: Row) => (r.name.startsWith('N_') ? 1 : 0);
          return named(a) - named(b) || naturalCompare(a.name, b.name);
        }),
    [source, hidden],
  );

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(300, r.width), h: Math.max(80, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
    // The plot (and its wrapper) only exists while there are traces: observe it again when it mounts.
  }, [source === null]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setRange(null), [source?.kind, logic.build]);

  const endPs = source?.endPs ?? 0;
  const liveWindow = logic.speed * 20e12;
  const [t0, t1] = source?.kind === 'live' ? [Math.max(0, endPs - Math.min(liveWindow, Math.max(endPs, 1))), Math.max(endPs, 1)] : (range ?? [0, Math.max(endPs, 1)]);
  const plotW = size.w - LABEL_W - 10;
  const sx = (t: number) => LABEL_W + ((t - t0) / (t1 - t0 || 1)) * plotW;
  const tAt = (px: number) => t0 + ((px - LABEL_W) / plotW) * (t1 - t0);
  const visibleRows = Math.max(1, Math.floor((size.h - AXIS_H) / ROW_H));
  const shown = rows.slice(scroll, scroll + visibleRows);
  const cursorPs = source?.kind === 'logic' ? logic.cursorPs : null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size.w * dpr;
    canvas.height = size.h * dpr;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement);
    const col = (v: string, fb: string) => css.getPropertyValue(v).trim() || fb;
    const bg = col('--panel', '#10141b');
    const fg = col('--fg', '#e6eaf0');
    const muted = col('--fg-muted', '#9aa5b4');
    const grid = col('--border', '#222a35');
    const accent = col('--accent', '#ff8a3d');
    const dark = document.documentElement.classList.contains('dark');
    const high = dark ? '#4ade80' : '#16a34a';
    const xColor = dark ? '#f87171' : '#dc2626';
    const zColor = dark ? '#60a5fa' : '#2563eb';
    // Arabic glyphs (the "truncated" note) come from the interface's Arabic font.
    const arabic = col('--font-arabic', '');
    const mono = `${col('--font-jetbrains', 'ui-monospace')}, ${arabic ? `${arabic}, ` : ''}monospace`;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size.w, size.h);
    ctx.font = `11px ${mono}`;
    ctx.direction = 'ltr';

    const tickList = ticks(t0, t1, Math.max(2, Math.floor(plotW / 110)));
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    for (const t of tickList) {
      const x = Math.round(sx(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size.h - AXIS_H);
      ctx.stroke();
    }
    const readAt = hover ?? cursorPs ?? (source?.kind === 'live' ? endPs : null);

    shown.forEach((row, i) => {
      const top = i * ROW_H;
      const yHigh = top + 5;
      const yLow = top + ROW_H - 5;
      const yMid = (yHigh + yLow) / 2;
      ctx.fillStyle = muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(row.name.length > 13 ? `${row.name.slice(0, 12)}…` : row.name, 8, yMid);
      if (readAt !== null) {
        const v = valueAt(row, readAt);
        ctx.fillStyle = v === 1 ? high : v === 2 ? xColor : v === 3 ? zColor : fg;
        ctx.textAlign = 'right';
        ctx.fillText(toChar(v), LABEL_W - 10, yMid);
      }
      ctx.strokeStyle = grid;
      ctx.beginPath();
      ctx.moveTo(0, top + ROW_H - 0.5);
      ctx.lineTo(size.w, top + ROW_H - 0.5);
      ctx.stroke();

      // Segments between changes, clipped to the visible window.
      ctx.save();
      ctx.beginPath();
      ctx.rect(LABEL_W, top, plotW, ROW_H);
      ctx.clip();
      const n = row.times.length;
      let k = 0;
      while (k + 1 < n && row.times[k + 1]! <= t0) k++;
      let prevY: number | null = null;
      for (; k < n; k++) {
        const start = Math.max(row.times[k]!, t0);
        if (start > t1) break;
        const end = Math.min(k + 1 < n ? row.times[k + 1]! : Math.max(endPs, t1), t1);
        const v = row.values[k]!;
        const x0 = sx(start);
        const x1 = Math.max(sx(end), x0 + 0.5);
        if (v === 2) {
          ctx.fillStyle = `${xColor}40`;
          ctx.fillRect(x0, yHigh, x1 - x0, yLow - yHigh);
          ctx.strokeStyle = xColor;
          ctx.strokeRect(x0 + 0.5, yHigh + 0.5, x1 - x0 - 1, yLow - yHigh - 1);
          prevY = null;
          continue;
        }
        const y = v === 1 ? yHigh : v === 0 ? yLow : yMid;
        ctx.strokeStyle = v === 1 ? high : v === 0 ? (dark ? '#2f9e66' : '#15803d') : zColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (prevY !== null && prevY !== y) {
          ctx.moveTo(x0, prevY);
          ctx.lineTo(x0, y);
        } else ctx.moveTo(x0, y);
        ctx.lineTo(x1, y);
        ctx.stroke();
        prevY = y;
      }
      ctx.restore();
      if (row.truncated) {
        ctx.fillStyle = xColor;
        ctx.textAlign = 'right';
        ctx.fillText(truncatedLabel, size.w - 12, top + 8);
      }
    });

    ctx.fillStyle = muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const t of tickList) ctx.fillText(formatEngineering(t / 1e12, 's', 3), sx(t), size.h - AXIS_H + 4);

    const vline = (t: number, color: string, dash: number[]) => {
      if (t < t0 || t > t1) return;
      const x = Math.round(sx(t)) + 0.5;
      ctx.strokeStyle = color;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size.h - AXIS_H);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    if (cursorPs !== null) vline(cursorPs, accent, []);
    if (hover !== null) vline(hover, muted, [3, 3]);
    if (drag) {
      ctx.fillStyle = 'rgba(96,165,250,0.15)';
      ctx.fillRect(Math.min(drag.from, drag.to), 0, Math.abs(drag.to - drag.from), size.h - AXIS_H);
    }
  }, [size, shown, t0, t1, hover, cursorPs, drag, theme, endPs, plotW, source?.kind, truncatedLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!source) {
    return (
      <p className="px-3 py-3 text-xs text-fg-muted">{t.sim.logic.empty}</p>
    );
  }

  const exportVcd = () => {
    const vcd = toVcd(rows.map((r) => ({ name: r.name, times: r.times, values: r.values })), { date: new Date().toISOString(), module: safeFileName(doc.meta.name), endPs });
    downloadBlob(new Blob([vcd], { type: 'text/plain' }), `${safeFileName(doc.meta.name)}.vcd`);
  };
  const exportCsv = () => {
    const changes = rows.flatMap((r) => r.times.map((t, i) => [t / 1e12, r.name, toChar(r.values[i]!)] as [number, string, string]));
    changes.sort((a, b) => a[0] - b[0] || naturalCompare(a[1], b[1]));
    downloadBlob(new Blob([toCsv([['time (s)', 'net', 'value'], ...changes])], { type: 'text/csv' }), `${safeFileName(doc.meta.name)}_logic.csv`);
  };

  return (
    <div className="flex h-full min-h-0" data-testid="logic-analyzer">
      <div className="scroll-thin w-48 shrink-0 overflow-y-auto border-e border-border p-2 text-xs">
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {source.kind === 'live' ? (
            <Badge tone="accent">{t.sim.logic.live}</Badge>
          ) : source.kind === 'mixed' ? (
            <Badge>{t.sim.logic.mixed}</Badge>
          ) : (
            <Badge tone="success">{t.sim.logic.logicRun}</Badge>
          )}
          {logic.stale && source.kind !== 'mixed' ? <Badge tone="warning">{t.sim.logic.stale}</Badge> : null}
        </div>
        {source.rows
          .slice()
          .sort((a, b) => naturalCompare(a.name, b.name))
          .map((r) => (
            <label key={r.key} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-panel-2">
              <input type="checkbox" checked={!(hidden[r.key] ?? r.rail)} onChange={(e) => setHidden((h) => ({ ...h, [r.key]: !e.target.checked }))} className="accent-[var(--accent)]" />
              <Ltr className="truncate font-mono text-fg-muted">{r.name}</Ltr>
            </label>
          ))}
        <div className="mt-2 grid gap-1">
          <Button size="sm" onClick={exportVcd} disabled={rows.length === 0}>
            <Download /> {t.sim.logic.exportVcd}
          </Button>
          <Button size="sm" variant="ghost" onClick={exportCsv} disabled={rows.length === 0}>
            <Download /> {t.sim.logic.exportCsv}
          </Button>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* The timing diagram and its axis read left-to-right in every language. */}
        <div ref={wrapRef} className="relative min-h-0 flex-1" dir="ltr" onWheel={(e) => setScroll((s) => Math.max(0, Math.min(rows.length - visibleRows, s + Math.sign(e.deltaY))))}>
          <canvas
            ref={canvasRef}
            style={{ width: size.w, height: size.h }}
            className="block cursor-crosshair"
            data-testid="logic-canvas"
            onPointerMove={(e) => {
              const px = e.nativeEvent.offsetX;
              setHover(px >= LABEL_W && px <= LABEL_W + plotW ? Math.max(0, tAt(px)) : null);
              if (drag) setDrag({ ...drag, to: px });
            }}
            onPointerLeave={() => setHover(null)}
            onPointerDown={(e) => {
              if (source.kind === 'live') return;
              (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
              setDrag({ from: e.nativeEvent.offsetX, to: e.nativeEvent.offsetX });
            }}
            onPointerUp={(e) => {
              const px = e.nativeEvent.offsetX;
              if (drag && Math.abs(px - drag.from) > 6) setRange([Math.max(0, tAt(Math.min(drag.from, px))), tAt(Math.max(drag.from, px))]);
              else if (drag && source.kind === 'logic' && px >= LABEL_W) setLogicCursor(Math.max(0, Math.round(tAt(px))));
              setDrag(null);
            }}
            onDoubleClick={() => {
              setRange(null);
              if (source.kind === 'logic') setLogicCursor(null);
            }}
          />
        </div>
        <div className="flex items-center gap-4 border-t border-border px-3 py-1 font-mono text-[11px] text-fg-subtle">
          <span className="rtl:font-sans">
            {source.kind === 'live'
              ? fillNodes(t.sim.logic.liveTime, { time: <Ltr className="font-mono">{formatEngineering(endPs / 1e12, 's')}</Ltr>, speed: logic.speed })
              : hover !== null
                ? fillNodes(t.sim.logic.time, { time: <Ltr className="font-mono">{formatEngineering(hover / 1e12, 's')}</Ltr> })
                : cursorPs !== null
                  ? fillNodes(t.sim.logic.cursor, { time: <Ltr className="font-mono">{formatEngineering(cursorPs / 1e12, 's')}</Ltr> })
                  : t.sim.logic.hint}
          </span>
          {rows.length > visibleRows ? (
            <span className="ms-auto rtl:font-sans">{f(t.sim.logic.rows, { from: scroll + 1, to: Math.min(rows.length, scroll + visibleRows), total: rows.length })}</span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
