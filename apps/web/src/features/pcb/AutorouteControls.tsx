'use client';
import { ChevronDown, Undo2, WandSparkles, X } from 'lucide-react';
import { Spinner } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { useI18n, type I18n } from '@/i18n/client';
import { editor, useEditor } from '../editor/store';
import { dismissAutoroute, startAutoroute, stopAutoroute, useAutoroute, type AutorouteRun } from './autoroute';
import { boardOf } from './state';

const ALL: AutorouteRun = { kind: 'all' };

/** Nets of the selected footprints' pads, tracks and vias. */
function selectedNets(): string[] {
  const s = useEditor.getState();
  const board = boardOf(s.doc);
  if (!board) return [];
  const sel = s.pcb.selection;
  const fps = new Set(sel.footprints);
  const nets = new Set<string>();
  for (const pad of board.model.pads) if (fps.has(pad.footprintId)) nets.add(pad.net);
  for (const t of s.doc.pcb!.tracks) if (sel.tracks.includes(t.id)) nets.add(t.net);
  for (const v of s.doc.pcb!.vias) if (sel.vias.includes(v.id)) nets.add(v.net);
  nets.delete('');
  return [...nets].sort();
}

export function AutorouteButton() {
  const { t, p } = useI18n();
  const readOnly = useEditor((s) => s.readOnly);
  const unrouted = useEditor((s) => boardOf(s.doc)?.ratsnest.length ?? 0);
  const hasSelection = useEditor((s) => s.pcb.selection.footprints.length + s.pcb.selection.tracks.length + s.pcb.selection.vias.length > 0);
  const running = useAutoroute((s) => s.phase === 'running');
  const disabled = readOnly || running || unrouted === 0;
  return (
    <div className="flex items-center">
      <Tooltip content={unrouted === 0 ? t.pcb.autoroute.allRouted : p(t.pcb.autoroute.routeAll, unrouted)}>
        <Button size="sm" variant="secondary" className="rounded-e-none" disabled={disabled} onClick={() => startAutoroute(ALL)} data-testid="pcb-autoroute">
          <WandSparkles /> {t.pcb.autoroute.button}
        </Button>
      </Tooltip>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="secondary" className="rounded-s-none border-s border-border px-1.5" disabled={disabled} aria-label={t.pcb.autoroute.options} data-testid="pcb-autoroute-options">
            <ChevronDown className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuLabel>{t.pcb.autoroute.menuTitle}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => startAutoroute(ALL)}>{t.pcb.autoroute.menu.all}</DropdownMenuItem>
          <DropdownMenuItem disabled={!hasSelection} onSelect={() => startAutoroute({ kind: 'selection', nets: selectedNets() })}>
            {t.pcb.autoroute.menu.selection}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => startAutoroute({ kind: 'top', layers: ['F.Cu'], allowVias: false })}>{t.pcb.autoroute.menu.topOnly}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => startAutoroute({ kind: 'thorough', passes: 6 })}>{t.pcb.autoroute.menu.thorough}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <p className="px-2 py-1 text-[11px] leading-snug text-fg-subtle">{t.pcb.autoroute.menu.note}</p>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

const mmText = (nm: number) => `${(nm / 1e6).toFixed(1)} mm`;

/** Title of the progress card for a run. */
function runningTitle({ t, f, p }: I18n, run: AutorouteRun | null): string {
  const m = t.pcb.autoroute.running;
  switch (run?.kind) {
    case 'selection': {
      const nets = run.nets ?? [];
      return nets.length === 1 ? f(m.net, { net: nets[0]! }) : p(m.selection, nets.length);
    }
    case 'top':
      return m.top;
    case 'thorough':
      return m.thorough;
    default:
      return m.all;
  }
}

/** Progress and result card over the PCB canvas. */
export function AutorouteStatus() {
  const i18n = useI18n();
  const { t, p } = i18n;
  const a = useAutoroute();
  const current = useEditor((s) => s.doc);
  if (a.phase === 'idle') return null;
  // A result describes one board state: hide it once the board is edited or the change is undone.
  if (a.phase === 'done' && a.resultDoc !== current) return null;
  return (
    <div className="absolute end-3 top-3 w-80 rounded-md border border-border bg-panel/95 p-3 text-xs shadow-lg backdrop-blur" data-testid="autoroute-status">
      {a.phase === 'running' ? (
        <div className="flex items-center gap-2">
          <Spinner className="text-accent" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-fg">{runningTitle(i18n, a.run)}</p>
            <p className="text-fg-muted">
              {a.progress ? p(t.pcb.autoroute.progress, a.progress.total, { pass: a.progress.pass, passes: a.progress.passes, done: a.progress.done }) : t.pcb.autoroute.preparing}
            </p>
          </div>
          <Tooltip content={t.pcb.autoroute.stopTip}>
            <Button size="sm" variant="secondary" onClick={stopAutoroute} data-testid="autoroute-stop">
              {t.pcb.autoroute.cancel}
            </Button>
          </Tooltip>
        </div>
      ) : (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <Result />
          </div>
          <button type="button" aria-label={t.pcb.autoroute.dismiss} className="text-fg-subtle hover:text-fg" onClick={dismissAutoroute}>
            <X className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

function Result() {
  const { t, f, p } = useI18n();
  const m = t.pcb.autoroute;
  const { phase, report: r, drcErrors, error } = useAutoroute();
  if (phase === 'failed') {
    const message = error ? (error.crashed ? f(m.crashed, { message: error.message }) : error.message) : '';
    return <p className="text-danger">{f(m.failed, { error: message })}</p>;
  }
  if (phase === 'stale') return <p className="text-warning">{m.stale}</p>;
  if (!r) return null;
  if (r.connections === 0) return <p className="text-fg-muted">{m.nothingToRoute}</p>;
  const failedNets = [...new Set(r.failed.map((x) => x.net))];
  const stats = [
    ...(r.tracks + r.vias > 0 ? [p(m.segments, r.tracks), p(m.vias, r.vias), f(m.trackLength, { length: mmText(r.trackLength) })] : [m.nothingAdded]),
    f(m.seconds, { value: (r.ms / 1000).toFixed(1) }),
    ...(r.stopped ? [m.stoppedEarly] : []),
  ];
  return (
    <>
      <p className={`font-medium ${r.failed.length === 0 ? 'text-success' : 'text-warning'}`} data-testid="autoroute-summary">
        {p(m.summary, r.connections, { routed: r.routed })}
      </p>
      <p className="text-fg-muted">{stats.join(' · ')}</p>
      {drcErrors !== null ? (
        <p className={drcErrors === 0 ? 'text-success' : 'text-danger'} data-testid="autoroute-drc">
          {drcErrors > 0 ? p(m.drcErrors, drcErrors) : r.failed.length > 0 ? m.drcOnlyUnrouted : m.drcClean}
        </p>
      ) : null}
      {failedNets.length > 0 ? (
        <div className="space-y-1 pt-1">
          <p className="text-fg-muted">{m.noPath}</p>
          <div className="flex flex-wrap gap-1">
            {failedNets.map((net) => {
              const at = r.failed.find((x) => x.net === net)!;
              return (
                <button
                  key={net}
                  type="button"
                  className="rounded bg-warning-soft px-1.5 py-0.5 font-mono text-[11px] text-warning hover:underline"
                  onClick={() => editor.setPcb({ highlightedNet: net, focus: { x: (at.a.x + at.b.x) / 2, y: (at.a.y + at.b.y) / 2 } })}
                >
                  {net}
                </button>
              );
            })}
          </div>
          <p className="text-fg-subtle">{m.noPathHint}</p>
        </div>
      ) : null}
      {r.tracks + r.vias > 0 ? (
        <Button size="sm" variant="ghost" className="-ms-2 mt-1" onClick={() => editor.undo()} data-testid="autoroute-undo">
          <Undo2 className="rtl:-scale-x-100" /> {m.undo}
        </Button>
      ) : null}
    </>
  );
}
