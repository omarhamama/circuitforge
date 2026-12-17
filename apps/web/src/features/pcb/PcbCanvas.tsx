'use client';
import { CircleDot, Maximize, MousePointer2, Spline, Type, ZoomIn, ZoomOut, Layers } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { formatEngineering } from '@circuitforge/core-model';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useI18n } from '@/i18n/client';
import type { Messages } from '@/i18n/messages/en';
import { editor, useEditor, type PcbTool } from '../editor/store';
import { PcbController } from './controller';
import { litLeds } from '../editor/canvas/led-glow';
import { routePreviewViolates } from './renderer';
import { boardOf, fmtMm } from './state';
import { AutorouteStatus } from './AutorouteControls';
import { updateFromSchematic } from './commands';

let current: PcbController | null = null;
export const pcbController = () => current;

export function PcbCanvas() {
  const { t } = useI18n();
  const ref = useRef<HTMLCanvasElement>(null);
  // Which LEDs the simulation lights (also drawn on the canvas).
  const litReferences = useEditor((s) => litLeds(s).map((l) => l.footprint.reference).sort().join(' '));
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const c = new PcbController(canvas);
    current = c;
    c.fit();
    return () => {
      c.dispose();
      if (current === c) current = null;
    };
  }, []);
  return (
    <div className="relative h-full w-full overflow-hidden" data-testid="pcb-canvas" data-lit-leds={litReferences}>
      <canvas ref={ref} tabIndex={0} className="block outline-none" aria-label={t.pcb.canvas.label} dir="ltr" />
      <RouteHint />
      <AutorouteStatus />
    </div>
  );
}

function RouteHint() {
  const { t, f } = useI18n();
  const tool = useEditor((s) => s.pcb.tool);
  const routing = useEditor((s) => s.pcb.route !== null);
  const violates = useEditor((s) => (s.pcb.route ? routePreviewViolates(s) : false));
  const net = useEditor((s) => s.pcb.route?.net);
  const hints: Record<PcbTool, string | null> = {
    select: null,
    route: routing ? f(t.pcb.hint.routing, { net: net || t.pcb.hint.unassignedCopper }) : t.pcb.hint.startRoute,
    text: t.pcb.hint.text,
    hole: t.pcb.hint.hole,
  };
  const hint = hints[tool];
  if (!hint) return null;
  return (
    <div className={`pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md border px-3 py-1 text-xs backdrop-blur ${violates ? 'border-danger bg-danger-soft text-danger' : 'border-border bg-panel/90 text-fg-muted'}`}>
      {violates ? t.pcb.hint.clearance : hint}
    </div>
  );
}

const TOOLS: { tool: PcbTool; label: (t: Messages) => string; key: string; icon: ReactNode }[] = [
  { tool: 'select', label: (t) => t.pcb.tools.select, key: 'Esc', icon: <MousePointer2 /> },
  { tool: 'route', label: (t) => t.pcb.tools.route, key: 'X', icon: <Spline /> },
  { tool: 'text', label: (t) => t.pcb.tools.text, key: 'T', icon: <Type /> },
  { tool: 'hole', label: (t) => t.pcb.tools.hole, key: 'H', icon: <CircleDot /> },
];

export function PcbToolRail() {
  const { t, f } = useI18n();
  const tool = useEditor((s) => s.pcb.tool);
  const readOnly = useEditor((s) => s.readOnly);
  const layer = useEditor((s) => s.pcb.activeLayer);
  return (
    <div className="flex w-10 flex-col items-center gap-0.5 border-e border-border bg-panel py-2" role="toolbar" aria-label={t.pcb.tools.label} aria-orientation="vertical">
      {TOOLS.map((x) => (
        <Tooltip key={x.tool} content={x.label(t)} shortcut={x.key} side="right">
          <Button variant="toolbar" size="icon-sm" data-active={tool === x.tool} disabled={readOnly && x.tool !== 'select'} aria-label={x.label(t)} onClick={() => editor.setPcb({ tool: x.tool, route: null })}>
            {x.icon}
          </Button>
        </Tooltip>
      ))}
      <div className="my-1.5 h-px w-6 bg-border" />
      <Tooltip content={f(t.pcb.tools.activeLayer, { layer })} shortcut="L" side="right">
        <Button
          variant="toolbar"
          size="icon-sm"
          aria-label={t.pcb.tools.switchLayer}
          onClick={() => editor.setPcb({ activeLayer: layer === 'F.Cu' ? 'B.Cu' : 'F.Cu' })}
          className={layer === 'F.Cu' ? 'text-[#d8523e]' : 'text-[#3f86d6]'}
        >
          <Layers />
        </Button>
      </Tooltip>
      <div className="mt-auto flex flex-col items-center gap-0.5">
        <Tooltip content={t.pcb.tools.zoomIn} shortcut="+" side="right">
          <Button variant="toolbar" size="icon-sm" aria-label={t.pcb.tools.zoomIn} onClick={() => current?.zoomBy(1.25)}>
            <ZoomIn />
          </Button>
        </Tooltip>
        <Tooltip content={t.pcb.tools.zoomOut} shortcut="−" side="right">
          <Button variant="toolbar" size="icon-sm" aria-label={t.pcb.tools.zoomOut} onClick={() => current?.zoomBy(0.8)}>
            <ZoomOut />
          </Button>
        </Tooltip>
        <Tooltip content={t.pcb.tools.fit} shortcut="F" side="right">
          <Button variant="toolbar" size="icon-sm" aria-label={t.pcb.tools.fit} onClick={() => current?.fit()}>
            <Maximize />
          </Button>
        </Tooltip>
      </div>
    </div>
  );
}

export function PcbStatusBar() {
  const { t, f, p } = useI18n();
  const cursor = useEditor((s) => s.pcb.cursor);
  const zoom = useEditor((s) => s.pcb.viewport.zoom);
  const grid = useEditor((s) => s.doc.pcb?.settings.grid ?? 0);
  const layer = useEditor((s) => s.pcb.activeLayer);
  const unrouted = useEditor((s) => boardOf(s.doc)?.ratsnest.length ?? 0);
  const lit = useEditor((s) =>
    litLeds(s)
      .map((l) => `${l.footprint.reference} ${formatEngineering(l.glow.current, 'A')}`)
      .sort()
      .join(', '),
  );
  return (
    <div className="flex h-6 items-center gap-4 whitespace-nowrap border-t border-border bg-panel px-3 font-mono text-[11px] text-fg-subtle">
      <span dir="ltr">{cursor ? `X ${fmtMm(cursor.x, 3)}  Y ${fmtMm(cursor.y, 3)}` : 'X —  Y —'}</span>
      <span>{f(t.pcb.status.grid, { size: fmtMm(grid) })}</span>
      <span dir="ltr">{Math.round(zoom * 1e6 * 10) / 10} px/mm</span>
      <span className={layer === 'F.Cu' ? 'text-[#d8523e]' : 'text-[#3f86d6]'}>{layer}</span>
      <span className={unrouted > 0 ? 'text-warning' : 'text-success'} data-testid="pcb-unrouted">
        {p(t.pcb.status.unrouted, unrouted)}
      </span>
      {lit ? (
        <span className="text-success" data-testid="pcb-lit">
          {f(t.pcb.status.lit, { leds: lit })}
        </span>
      ) : null}
      <span className="ms-auto min-w-0 truncate">{t.pcb.status.shortcuts}</span>
    </div>
  );
}

export function EmptyBoard() {
  const { t } = useI18n();
  const readOnly = useEditor((s) => s.readOnly);
  return (
    <div className="grid h-full place-items-center">
      <div className="max-w-sm text-center">
        <p className="text-[13px] font-medium">{t.pcb.empty.title}</p>
        <p className="mt-1 text-xs text-fg-muted">{t.pcb.empty.body}</p>
        <Button variant="primary" className="mt-4" disabled={readOnly} onClick={() => updateFromSchematic()} data-testid="pcb-create">
          {t.pcb.empty.create}
        </Button>
      </div>
    </div>
  );
}
