'use client';
import { Copy, FlipHorizontal2, RotateCw, Scissors, Trash2, Waypoints } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { selectionIsEmpty } from '@circuitforge/schematic-engine';
import { useI18n } from '@/i18n/client';
import { componentName } from '@/i18n/domain';
import * as cmd from '../commands';
import { derived, useEditor } from '../store';
import { CanvasController } from './controller';

let controllerRef: CanvasController | null = null;
/** The mounted canvas controller (for toolbar zoom/fit buttons). */
export const canvasController = () => controllerRef;

export function SchematicCanvas() {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new CanvasController(canvas, (m) => {
      setMessage(m);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(null), 2500);
    });
    controllerRef = controller;
    controller.fit();
    return () => {
      clearTimeout(timer);
      controller.dispose();
      if (controllerRef === controller) controllerRef = null;
    };
  }, []);

  return (
    <div className="relative h-full w-full overflow-hidden" data-testid="schematic-canvas">
      {/* World coordinates: the canvas (and the text drawn into it) is always left-to-right. */}
      <canvas ref={canvasRef} tabIndex={0} className="block outline-none" aria-label={t.editor.canvas.label} dir="ltr" />
      <ContextMenu />
      {message ? (
        <div className="pointer-events-none absolute left-1/2 top-8 -translate-x-1/2 rounded-md border border-border bg-panel-3 px-3 py-1.5 text-xs text-fg shadow-lg" role="status">
          {message}
        </div>
      ) : null}
      <ToolHint />
    </div>
  );
}

function ToolHint() {
  const i18n = useI18n();
  const { f, locale } = i18n;
  const m = i18n.t.editor.canvas.hints;
  const tool = useEditor((s) => s.tool);
  const drafting = useEditor((s) => s.wireDraft !== null);
  const placing = useEditor((s) => s.placement?.typeId);
  // English names the part by its type id (as before); other languages by its translated name.
  const placingName = placing && locale !== 'en' ? componentName(i18n, placing, placing) : (placing ?? '');
  const hints: Partial<Record<typeof tool, string>> = {
    wire: drafting ? m.wireDrafting : m.wireStart,
    place: f(m.place, { name: placingName }),
    label: m.label,
    junction: m.junction,
    text: m.text,
    'probe-voltage': m.probeVoltage,
    'probe-current': m.probeCurrent,
  };
  const hint = hints[tool];
  if (!hint) return null;
  return (
    <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md border border-border bg-panel/90 px-3 py-1 text-xs text-fg-muted backdrop-blur" data-testid="tool-hint">
      {hint}
    </div>
  );
}

function ContextMenu() {
  const { t } = useI18n();
  const m = t.editor.canvas.menu;
  const menu = useEditor((s) => s.contextMenu);
  const selection = useEditor((s) => s.selection);
  const readOnly = useEditor((s) => s.readOnly);
  if (!menu || selectionIsEmpty(selection)) return null;
  const close = () => useEditor.setState({ contextMenu: null });
  const item = (label: string, icon: React.ReactNode, shortcut: string, fn: () => void, disabled = false) => (
    <button
      key={label}
      type="button"
      disabled={disabled}
      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-start text-[13px] hover:bg-panel-3 disabled:opacity-40 [&_svg]:size-4 [&_svg]:text-fg-muted"
      onClick={() => {
        fn();
        close();
      }}
    >
      {icon}
      {label}
      <span className="ms-auto ps-4 font-mono text-[11px] text-fg-subtle" dir="ltr">
        {shortcut}
      </span>
    </button>
  );
  const wireId = selection.wires[0];
  return (
    <div className="absolute z-20 min-w-48 rounded-md border border-border bg-panel p-1 shadow-xl shadow-black/30 rtl:-translate-x-full" style={{ left: menu.x, top: menu.y }} role="menu">
      {item(m.rotate, <RotateCw />, 'R', () => cmd.rotateSelected(90), readOnly)}
      {item(m.mirror, <FlipHorizontal2 />, 'X', cmd.mirrorSelected, readOnly)}
      {item(m.duplicate, <Copy />, 'Ctrl D', cmd.duplicateSelected, readOnly)}
      {item(m.cut, <Scissors />, 'Ctrl X', cmd.cutSelected, readOnly)}
      {wireId
        ? item(m.highlightNet, <Waypoints />, '', () => {
            const s = useEditor.getState();
            useEditor.setState({ highlightedNet: derived(s.doc).connectivity.wireNet.get(wireId) ?? null });
          })
        : null}
      <div className="my-1 h-px bg-border" />
      {item(m.delete, <Trash2 />, 'Del', cmd.deleteSelected, readOnly)}
    </div>
  );
}
