'use client';
import { CircleDot, FlipHorizontal2, Maximize, MousePointer2, RotateCw, Spline, Tag, Type, Activity, Gauge, ZoomIn, ZoomOut } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useI18n } from '@/i18n/client';
import type { Messages } from '@/i18n/messages/en';
import { canvasController } from './canvas/SchematicCanvas';
import * as cmd from './commands';
import { editor, useEditor, type Tool } from './store';

type ToolLabel = keyof Messages['editor']['tools'];

const TOOLS: { tool: Tool; label: ToolLabel; key: string; icon: ReactNode; edit: boolean }[] = [
  { tool: 'select', label: 'select', key: 'V', icon: <MousePointer2 />, edit: false },
  { tool: 'wire', label: 'wire', key: 'W', icon: <Spline />, edit: true },
  { tool: 'label', label: 'label', key: 'L', icon: <Tag />, edit: true },
  { tool: 'junction', label: 'junction', key: 'J', icon: <CircleDot />, edit: true },
  { tool: 'text', label: 'text', key: 'T', icon: <Type />, edit: true },
  { tool: 'probe-voltage', label: 'probeVoltage', key: 'P', icon: <Activity />, edit: true },
  { tool: 'probe-current', label: 'probeCurrent', key: 'I', icon: <Gauge />, edit: true },
];

export function ToolRail() {
  const { t } = useI18n();
  const m = t.editor.tools;
  const tool = useEditor((s) => s.tool);
  const readOnly = useEditor((s) => s.readOnly);
  const hasSelection = useEditor((s) => Object.values(s.selection).some((l) => l.length > 0));
  return (
    <div className="flex w-10 flex-col items-center gap-0.5 border-e border-border bg-panel py-2" role="toolbar" aria-label={m.toolbar} aria-orientation="vertical">
      {TOOLS.map((t) => (
        <Tooltip key={t.tool} content={m[t.label]} shortcut={t.key} side="right">
          <Button
            variant="toolbar"
            size="icon-sm"
            data-active={tool === t.tool}
            disabled={readOnly && t.edit}
            aria-label={m[t.label]}
            aria-pressed={tool === t.tool}
            onClick={() => editor.setTool(t.tool)}
          >
            {t.icon}
          </Button>
        </Tooltip>
      ))}
      <div className="my-1.5 h-px w-6 bg-border" />
      <Tooltip content={m.rotate} shortcut="R" side="right">
        <Button variant="toolbar" size="icon-sm" aria-label={m.rotateSelection} disabled={readOnly || !hasSelection} onClick={() => cmd.rotateSelected(90)}>
          <RotateCw />
        </Button>
      </Tooltip>
      <Tooltip content={m.mirror} shortcut="X" side="right">
        <Button variant="toolbar" size="icon-sm" aria-label={m.mirrorSelection} disabled={readOnly || !hasSelection} onClick={cmd.mirrorSelected}>
          <FlipHorizontal2 />
        </Button>
      </Tooltip>
      <div className="mt-auto flex flex-col items-center gap-0.5">
        <Tooltip content={m.zoomIn} shortcut="+" side="right">
          <Button variant="toolbar" size="icon-sm" aria-label={m.zoomIn} onClick={() => canvasController()?.zoomBy(1.25)}>
            <ZoomIn />
          </Button>
        </Tooltip>
        <Tooltip content={m.zoomOut} shortcut="−" side="right">
          <Button variant="toolbar" size="icon-sm" aria-label={m.zoomOut} onClick={() => canvasController()?.zoomBy(0.8)}>
            <ZoomOut />
          </Button>
        </Tooltip>
        <Tooltip content={m.fit} shortcut="F" side="right">
          <Button variant="toolbar" size="icon-sm" aria-label={m.fit} onClick={() => canvasController()?.fit()}>
            <Maximize />
          </Button>
        </Tooltip>
      </div>
    </div>
  );
}

export function StatusBar() {
  const { t, f, p } = useI18n();
  const m = t.editor.statusBar;
  const cursor = useEditor((s) => s.cursor);
  const zoom = useEditor((s) => s.viewport.zoom);
  const grid = useEditor((s) => s.doc.settings.gridSize);
  const count = useEditor((s) => Object.values(s.selection).reduce((n, l) => n + l.length, 0));
  return (
    <div className="flex h-6 items-center gap-4 border-t border-border bg-panel px-3 font-mono text-[11px] text-fg-subtle">
      <span dir="ltr">{cursor ? `X ${cursor.x}  Y ${cursor.y}` : 'X —  Y —'}</span>
      <span>{f(m.grid, { size: grid })}</span>
      <span>{f(m.zoom, { percent: Math.round(zoom * 50) })}</span>
      {count > 0 ? <span className="text-fg-muted">{p(m.selected, count)}</span> : null}
      <span className="ms-auto">{m.shortcutsHint}</span>
    </div>
  );
}
