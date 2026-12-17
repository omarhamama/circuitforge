'use client';
import { AlertTriangle, ArrowDownToLine, ArrowUpToLine, Box, Camera, Eye, EyeOff, Maximize } from 'lucide-react';
import { produce } from 'immer';
import { useState, type ReactNode } from 'react';
import { formatEngineering } from '@circuitforge/core-model';
import { naturalCompare } from '@circuitforge/schematic-engine';
import { emptyPcbSelection } from '@circuitforge/pcb-engine';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Tooltip } from '@/components/ui/tooltip';
import { useI18n } from '@/i18n/client';
import type { Messages } from '@/i18n/messages/en';
import { cn } from '@/lib/utils';
import { litLeds } from '../editor/canvas/led-glow';
import { editor, useEditor, type View3dPreset, type View3dState } from '../editor/store';
import { capture3d, downloadBlob } from './live';
import { useModels3d } from './models';
import { FINISHES, MASK_COLORS, sceneOf, type MaskColor } from './scene';

const VIEWS: { view: View3dPreset & keyof Messages['viewer3d']['views']; key: string; icon: ReactNode }[] = [
  { view: 'top', key: 'T', icon: <ArrowDownToLine /> },
  { view: 'bottom', key: 'B', icon: <ArrowUpToLine /> },
  { view: 'perspective', key: 'P', icon: <Box /> },
  { view: 'fit', key: 'F', icon: <Maximize /> },
];

const LAYERS: (keyof View3dState['visible'] & keyof Messages['viewer3d']['layers'])[] = ['components', 'silk', 'mask', 'copper'];

/** Top-bar controls for the 3D workspace. */
export function Viewer3DControls() {
  const { t } = useI18n();
  const hasBoard = useEditor((s) => s.doc.pcb !== null);
  if (!hasBoard) return null;
  return (
    <div className="flex items-center gap-1.5" data-testid="view3d-controls">
      <div className="flex items-center gap-0.5 rounded-md bg-panel-2 p-0.5">
        {VIEWS.map((v) => (
          <Tooltip key={v.view} content={`${t.viewer3d.views[v.view]} (${v.key})`}>
            <Button variant="ghost" size="icon-sm" aria-label={t.viewer3d.views[v.view]} data-testid={`view3d-${v.view}`} onClick={() => editor.requestView3d(v.view)}>
              {v.icon}
            </Button>
          </Tooltip>
        ))}
      </div>
      <ScreenshotButton />
    </div>
  );
}

function ScreenshotButton() {
  const { t } = useI18n();
  const name = useEditor((s) => s.projectName);
  const [error, setError] = useState<string | null>(null);
  return (
    <Tooltip content={error ?? t.viewer3d.screenshotTip}>
      <Button
        size="sm"
        variant={error ? 'danger' : 'secondary'}
        data-testid="view3d-screenshot"
        onClick={async () => {
          try {
            setError(null);
            const blob = await capture3d();
            downloadBlob(blob, `${slug(name) || 'board'}-3d.png`);
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <Camera /> {t.viewer3d.screenshot}
      </Button>
    </Tooltip>
  );
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/** Left sidebar: what is shown, board colour and finish, and what the view could not draw. */
export function Viewer3DSidebar() {
  const { t, f, p } = useI18n();
  const doc = useEditor((s) => s.doc);
  const view = useEditor((s) => s.view3d);
  const readOnly = useEditor((s) => s.readOnly);
  const selected = useEditor((s) => s.pcb.selection.footprints);
  const models3d = useModels3d();
  // LEDs the simulation lights, with their current (as in the PCB status bar).
  const lit = useEditor((s) =>
    litLeds(s)
      .map((l) => `${l.footprint.reference} ${formatEngineering(l.glow.current, 'A')}`)
      .sort(naturalCompare)
      .join(', '),
  );
  const scene = sceneOf(doc);
  if (!scene || !doc.pcb) return <p className="p-3 text-xs text-fg-subtle">{t.pcb.sidebar.noBoard}</p>;
  const pcb = doc.pcb;
  const span = (k: 'x' | 'z') => scene.bounds.max[k] - scene.bounds.min[k];
  const outlineW = Math.max(...scene.outline.map((p) => p.x)) - Math.min(...scene.outline.map((p) => p.x));
  const outlineH = Math.max(...scene.outline.map((p) => p.y)) - Math.min(...scene.outline.map((p) => p.y));
  const footprints = [...pcb.footprints].sort((a, b) => naturalCompare(a.reference, b.reference));
  // Parts with a KiCad 3D model reference, and how many of them show it.
  const modelled = new Map<string, string[]>();
  for (const m of scene.models) modelled.set(m.footprintId, [...(modelled.get(m.footprintId) ?? []), m.file]);
  const withModel = [...modelled.values()].filter((files) => files.some((file) => models3d.models[file])).length;
  const pending = [...modelled.values()].some((files) => files.some((file) => !(file in models3d.models)));
  const setMask = (color: MaskColor) =>
    editor.commit(
      produce(useEditor.getState().doc, (d) => {
        d.pcb!.board.maskColor = color;
      }),
    );

  return (
    <div className="scroll-thin h-full overflow-y-auto pb-4 text-xs" data-testid="view3d-sidebar">
      <section className="px-2 pt-3">
        <Heading>{t.viewer3d.show}</Heading>
        {LAYERS.map((key) => {
          const on = view.visible[key];
          return (
            <button
              key={key}
              type="button"
              aria-pressed={on}
              data-testid={`view3d-show-${key}`}
              onClick={() => editor.setView3d({ visible: { ...view.visible, [key]: !on } })}
              className={cn('flex w-full items-center gap-2 rounded px-1.5 py-1 text-start hover:bg-panel-2', on ? 'text-fg' : 'text-fg-subtle')}
            >
              {on ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
              {t.viewer3d.layers[key]}
            </button>
          );
        })}
      </section>

      <section className="px-3 pt-3">
        <Heading className="px-0">{t.viewer3d.solderMask}</Heading>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t.viewer3d.maskGroup}>
          {(Object.keys(MASK_COLORS) as MaskColor[]).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={pcb.board.maskColor === c}
              aria-label={t.viewer3d.maskButton[c]}
              title={readOnly ? t.viewer3d.readOnly : t.pcb.maskColors[c]}
              disabled={readOnly}
              data-testid={`mask-${c}`}
              onClick={() => setMask(c)}
              className={cn('size-6 rounded-full border-2 disabled:cursor-not-allowed disabled:opacity-60', pcb.board.maskColor === c ? 'border-accent' : 'border-border')}
              style={{ background: MASK_COLORS[c] }}
            />
          ))}
        </div>
        <label className="mt-3 block text-fg-muted">
          {t.viewer3d.finish}
          <Select className="mt-1 h-7 w-full text-xs" value={view.finish} onChange={(e) => editor.setView3d({ finish: e.target.value as View3dState['finish'] })}>
            {(Object.keys(FINISHES) as (keyof typeof FINISHES)[]).map((k) => (
              <option key={k} value={k}>
                {t.viewer3d.finishes[k]}
              </option>
            ))}
          </Select>
        </label>
        <p className="mt-1 text-[11px] text-fg-subtle">{t.viewer3d.finishNote}</p>
      </section>

      <section className="px-3 pt-3">
        <Heading className="px-0">{t.viewer3d.board}</Heading>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-fg-muted">
          <dt>{t.viewer3d.outline}</dt>
          <dd className="text-fg" data-testid="view3d-size">
            <span dir="ltr">
              {round(outlineW)} × {round(outlineH)} mm
            </span>
          </dd>
          <dt>{t.viewer3d.thickness}</dt>
          <dd className="text-fg">
            <span dir="ltr">{round(scene.thickness)} mm</span>
          </dd>
          <dt>{t.viewer3d.assembled}</dt>
          <dd className="text-fg">
            <span dir="ltr">
              {round(span('x'))} × {round(span('z'))} × {round(scene.bounds.max.y - scene.bounds.min.y)} mm
            </span>
          </dd>
          <dt>{t.viewer3d.drills}</dt>
          <dd className="text-fg">{scene.drills.length}</dd>
          {modelled.size > 0 ? (
            <>
              <dt>{t.viewer3d.models3d}</dt>
              <dd className="text-fg" data-testid="view3d-models">
                {models3d.library === 'missing' ? t.viewer3d.models3dMissing : pending ? t.viewer3d.models3dLoading : p(t.viewer3d.models3dShown, modelled.size, { shown: withModel })}
              </dd>
            </>
          ) : null}
          {lit ? (
            <>
              <dt>{t.viewer3d.litLeds}</dt>
              <dd className="text-success" data-testid="view3d-lit">
                <span dir="ltr">{lit}</span>
              </dd>
            </>
          ) : null}
        </dl>
        {withModel > 0 ? <p className="mt-1.5 text-[11px] text-fg-subtle">{t.viewer3d.models3dCredit}</p> : null}
        {scene.missingFootprints.length > 0 || scene.withoutBody.length > 0 || scene.skippedDrills > 0 ? (
          <ul className="mt-2 space-y-1 rounded border border-warning/40 bg-warning-soft p-2 text-warning" data-testid="view3d-warnings">
            {scene.missingFootprints.length > 0 ? <Warning>{f(t.viewer3d.unknownFootprint, { list: scene.missingFootprints.join(', ') })}</Warning> : null}
            {scene.withoutBody.length > 0 ? <Warning>{f(t.viewer3d.noBody, { list: scene.withoutBody.join(', ') })}</Warning> : null}
            {scene.skippedDrills > 0 ? <Warning>{p(t.viewer3d.skippedDrills, scene.skippedDrills)}</Warning> : null}
          </ul>
        ) : null}
      </section>

      <section className="px-2 pt-3">
        <Heading>{f(t.viewer3d.components, { count: footprints.length })}</Heading>
        {footprints.map((fp) => (
          <button
            key={fp.id}
            type="button"
            onClick={() => editor.setPcb({ selection: { ...emptyPcbSelection(), footprints: [fp.id] } })}
            className={cn('flex w-full items-center gap-2 rounded px-1.5 py-1 text-start', selected.includes(fp.id) ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-panel-2')}
          >
            <span className="w-9 shrink-0 font-mono text-fg">{fp.reference}</span>
            <span className="truncate" dir="ltr">{fp.footprint}</span>
            <span className="ms-auto shrink-0 text-fg-subtle">{fp.side === 'back' ? t.viewer3d.side.bottom : t.viewer3d.side.top}</span>
          </button>
        ))}
      </section>
    </div>
  );
}

function Heading({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn('px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle', className)}>{children}</h3>;
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-1.5">
      <AlertTriangle className="mt-px size-3.5 shrink-0" />
      <span>{children}</span>
    </li>
  );
}

const round = (v: number) => Number(v.toFixed(2));

/** Status line under the 3D view. */
export function Viewer3DStatusBar() {
  const { t, f, p } = useI18n();
  const doc = useEditor((s) => s.doc);
  const selected = useEditor((s) => s.pcb.selection.footprints);
  const scene = sceneOf(doc);
  if (!scene) return null;
  const refs = doc.pcb!.footprints.filter((f) => selected.includes(f.id)).map((f) => f.reference);
  return (
    <div className="flex h-6 items-center gap-4 whitespace-nowrap border-t border-border bg-panel px-3 text-[11px] text-fg-muted">
      <span className="min-w-0 truncate">{t.viewer3d.statusHint}</span>
      <span className="ms-auto shrink-0" data-testid="view3d-selection">
        {refs.length > 0 ? f(t.viewer3d.selected, { list: refs.join(', ') }) : p(t.viewer3d.componentCount, doc.pcb!.footprints.length)}
      </span>
    </div>
  );
}
