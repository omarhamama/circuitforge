'use client';
import { AlertCircle, AlertTriangle, CheckCircle2, Eye, EyeOff, RefreshCcw, ShieldCheck } from 'lucide-react';
import { produce } from 'immer';
import { library } from '@circuitforge/component-library';
import { naturalCompare } from '@circuitforge/schematic-engine';
import type { DesignRules } from '@circuitforge/core-model';
import { dist, emptyPcbSelection, partsOffBoard, setBoardSize, updateFootprint, updateRules, updateTrackWidth, type OffBoardPart } from '@circuitforge/pcb-engine';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label, Select } from '@/components/ui/input';
import { useI18n } from '@/i18n/client';
import { componentName, diagnosticText } from '@/i18n/domain';
import type { Messages } from '@/i18n/messages/en';
import { cn } from '@/lib/utils';
import { CommitField } from '../editor/panels/Field';
import { Section } from '../editor/panels/PropertiesPanel';
import { editor, useEditor } from '../editor/store';
import { parseMm, placeOnBoard, runDesignRules, selectPcb, updateFromSchematic } from './commands';
import { boardOf, fmtMm, NM, resolveFootprint } from './state';

const mmValue = (nm: number) => String(Number((nm / NM).toFixed(4)));
const mmValidate = (t: Messages) => (v: string) => (parseMm(v) === null || parseMm(v)! <= 0 ? t.pcb.props.enterLength : null);

const LAYERS: { key: string; label: (t: Messages) => string; color: string }[] = [
  { key: 'F.Cu', label: (t) => t.pcb.layers.fCu, color: '#d8523e' },
  { key: 'B.Cu', label: (t) => t.pcb.layers.bCu, color: '#3f86d6' },
  { key: 'F.SilkS', label: (t) => t.pcb.layers.fSilk, color: '#f2efc4' },
  { key: 'B.SilkS', label: (t) => t.pcb.layers.bSilk, color: '#d9a6c8' },
  { key: 'Edge.Cuts', label: (t) => t.pcb.layers.edge, color: '#d4c84a' },
  { key: 'ratsnest', label: (t) => t.pcb.layers.ratsnest, color: '#e6e6e6' },
  { key: 'drc', label: (t) => t.pcb.layers.drc, color: '#ff4d4f' },
];

export function PcbSidebar() {
  const { t, f, p } = useI18n();
  const doc = useEditor((s) => s.doc);
  const ui = useEditor((s) => s.pcb);
  const board = boardOf(doc);
  if (!board) return <p className="p-3 text-xs text-fg-subtle">{t.pcb.sidebar.noBoard}</p>;
  const unroutedByNet = new Map<string, number>();
  for (const r of board.ratsnest) unroutedByNet.set(r.net, (unroutedByNet.get(r.net) ?? 0) + 1);
  const footprints = [...board.model.footprints].sort((a, b) => naturalCompare(a.fp.reference, b.fp.reference));
  return (
    <div className="scroll-thin h-full overflow-y-auto pb-4 text-xs">
      <section className="px-2 pt-3">
        <h3 className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{t.pcb.sidebar.layers}</h3>
        {LAYERS.map((l) => {
          const on = ui.visible[l.key] !== false;
          const active = ui.activeLayer === l.key;
          return (
            <div key={l.key} className={cn('flex items-center gap-2 rounded px-1.5 py-1', active && 'bg-panel-3')}>
              <button type="button" aria-label={f(on ? t.pcb.sidebar.hideLayer : t.pcb.sidebar.showLayer, { layer: l.key })} onClick={() => editor.setPcb({ visible: { ...ui.visible, [l.key]: !on } })} className="text-fg-subtle hover:text-fg">
                {on ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
              </button>
              <span className="inline-block size-2.5 rounded-sm" style={{ background: l.color }} />
              <button
                type="button"
                className={cn('flex-1 truncate text-start', active ? 'text-fg' : 'text-fg-muted')}
                disabled={l.key !== 'F.Cu' && l.key !== 'B.Cu'}
                onClick={() => editor.setPcb({ activeLayer: l.key as 'F.Cu' | 'B.Cu' })}
                title={l.key === 'F.Cu' || l.key === 'B.Cu' ? t.pcb.sidebar.makeRoutingLayer : undefined}
              >
                {l.label(t)}
              </button>
            </div>
          );
        })}
      </section>
      <section className="px-2 pt-3">
        <h3 className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{f(t.pcb.sidebar.footprints, { count: footprints.length })}</h3>
        {footprints.map((x) => (
          <button
            key={x.fp.id}
            type="button"
            onClick={() => {
              selectPcb({ ...emptyPcbSelection(), footprints: [x.fp.id] });
              editor.setPcb({ focus: x.fp.position });
            }}
            className={cn('flex w-full items-center gap-2 rounded px-1.5 py-1 text-start', ui.selection.footprints.includes(x.fp.id) ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-panel-2')}
          >
            <span className="w-9 shrink-0 font-mono text-fg">{x.fp.reference}</span>
            <span className="truncate" dir="ltr">{x.fp.footprint}</span>
            {x.fp.side === 'back' ? <Badge className="ms-auto">B</Badge> : null}
          </button>
        ))}
      </section>
      <OffBoardParts />
      <section className="px-2 pt-3">
        <h3 className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{t.pcb.sidebar.nets}</h3>
        {[...board.model.netPads.keys()].sort(naturalCompare).map((net) => {
          const open = unroutedByNet.get(net) ?? 0;
          return (
            <button
              key={net}
              type="button"
              onClick={() => editor.setPcb({ highlightedNet: ui.highlightedNet === net ? null : net })}
              className={cn('flex w-full items-center gap-2 rounded px-1.5 py-1 text-start', ui.highlightedNet === net ? 'bg-warning-soft text-warning' : 'text-fg-muted hover:bg-panel-2')}
            >
              <span className="truncate font-mono text-fg" dir="ltr">{net}</span>
              <span className={cn('ms-auto shrink-0', open > 0 ? 'text-warning' : 'text-success')}>{open > 0 ? p(t.pcb.sidebar.open, open) : t.pcb.sidebar.routed}</span>
            </button>
          );
        })}
      </section>
    </div>
  );
}

/** Schematic parts without a footprint on the board, why, and how to get them there. */
function OffBoardParts() {
  const i18n = useI18n();
  const { t, f } = i18n;
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const off = partsOffBoard(doc, library, resolveFootprint).sort((a, b) => naturalCompare(a.reference, b.reference));
  if (off.length === 0) return null;
  const hints = t.pcb.offBoard.hints as Record<string, string>;
  const reason = (o: OffBoardPart) =>
    o.reason === 'optional'
      ? t.pcb.offBoard.optional
      : o.reason === 'not-synced'
        ? t.pcb.offBoard.notSynced
        : o.reason === 'unknown-footprint'
          ? f(t.pcb.offBoard.unknownFootprint, { footprint: o.footprint ?? '' })
          : o.reason === 'choose-footprint'
            ? t.pcb.offBoard.chooseFootprint
          : (hints[o.type] ?? t.pcb.offBoard.noFootprint);
  // Same part type, same reason: one entry ("L1, L2, L3 — Logic indicator"). Sources keep one entry each for their button.
  const groups: { key: string; refs: string[]; first: OffBoardPart }[] = [];
  for (const o of off) {
    const key = o.reason === 'optional' ? o.componentId : `${o.type}|${o.reason}`;
    const g = groups.find((x) => x.key === key);
    if (g) g.refs.push(o.reference);
    else groups.push({ key, refs: [o.reference], first: o });
  }
  return (
    <section className="px-2 pt-3" data-testid="pcb-off-board">
      <h3 className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{f(t.pcb.offBoard.title, { count: off.length })}</h3>
      {groups.map(({ key, refs, first: o }) => (
        <div key={key} className="rounded px-1.5 py-1" data-testid={`off-board-${o.reference}`}>
          <div className="flex items-baseline gap-2">
            <span className="shrink-0 font-mono text-fg" dir="ltr">
              {refs.join(', ')}
            </span>
            <span className="truncate text-fg-muted">{componentName(i18n, o.type, library.get(o.type)?.name ?? o.type)}</span>
          </div>
          <p className="text-[11px] leading-snug text-fg-subtle">{reason(o)}</p>
          {!readOnly && o.reason === 'optional' && o.footprint ? (
            <Button size="sm" variant="ghost" className="-ms-2 mt-0.5 h-6 px-2 text-[11px]" onClick={() => placeOnBoard(o.componentId, o.footprint!)}>
              {t.pcb.offBoard.addConnector}
            </Button>
          ) : null}
          {!readOnly && o.reason === 'not-synced' ? (
            <Button size="sm" variant="ghost" className="-ms-2 mt-0.5 h-6 px-2 text-[11px]" onClick={() => updateFromSchematic()}>
              {t.pcb.offBoard.place}
            </Button>
          ) : null}
        </div>
      ))}
    </section>
  );
}

export function PcbProperties() {
  const i18n = useI18n();
  const { t, p } = i18n;
  const validateMm = mmValidate(t);
  const doc = useEditor((s) => s.doc);
  const sel = useEditor((s) => s.pcb.selection);
  const readOnly = useEditor((s) => s.readOnly);
  const pcb = doc.pcb;
  if (!pcb) return null;
  const count = Object.values(sel).reduce((n, l) => n + l.length, 0);
  if (count === 0) return <BoardProperties />;
  if (sel.footprints.length === 1 && count === 1) {
    const f = pcb.footprints.find((x) => x.id === sel.footprints[0]);
    if (!f) return null;
    const component = doc.schematic.sheets.flatMap((s) => s.components).find((c) => c.id === f.componentId);
    const def = component ? library.get(component.type) : undefined;
    const board = boardOf(doc)!;
    const pads = board.model.pads.filter((p) => p.footprintId === f.id).sort((a, b) => naturalCompare(a.number, b.number));
    const set = (patch: Parameters<typeof updateFootprint>[2]) => editor.commit(updateFootprint(useEditor.getState().doc, f.id, patch));
    return (
      <div className="scroll-thin h-full overflow-y-auto">
        <Section title={`${f.reference} — ${def && component ? componentName(i18n, component.type, def.name) : t.pcb.props.partFallback}`} aside={f.locked ? <Badge tone="warning">{t.pcb.props.locked}</Badge> : null}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-fg-subtle">{t.pcb.props.footprint}</dt>
            <dd className="font-mono text-fg"><span dir="ltr">{f.footprint}</span></dd>
            {def?.footprint?.pinoutNote ? (
              <>
                <dt className="text-fg-subtle">{t.pcb.props.pinout}</dt>
                <dd className="text-fg-muted"><span dir="ltr">{def.footprint.pinoutNote}</span></dd>
              </>
            ) : null}
            {f.footprint.includes(':') ? (
              <>
                <dt className="text-fg-subtle">{t.pcb.props.source}</dt>
                <dd className="text-[11px] text-fg-muted" data-testid="footprint-source">
                  {resolveFootprint(f.footprint)?.source ?? t.pcb.props.loadingFootprint}
                </dd>
              </>
            ) : null}
          </dl>
          <p className="text-[11px] text-fg-subtle">{t.pcb.props.changeFootprint}</p>
          <div className="grid grid-cols-2 gap-2">
            <CommitField id="fp-x" label="X" mono suffix="mm" value={mmValue(f.position.x)} disabled={readOnly || f.locked} validate={(v) => (parseMm(v) === null ? t.pcb.props.enterMm : null)} onCommit={(v) => set({ position: { ...f.position, x: parseMm(v)! } })} />
            <CommitField id="fp-y" label="Y" mono suffix="mm" value={mmValue(f.position.y)} disabled={readOnly || f.locked} validate={(v) => (parseMm(v) === null ? t.pcb.props.enterMm : null)} onCommit={(v) => set({ position: { ...f.position, y: parseMm(v)! } })} />
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="fp-rot">{t.pcb.props.rotation}</Label>
              <Select id="fp-rot" className="block w-20" value={f.rotation} disabled={readOnly || f.locked} onChange={(e) => set({ rotation: Number(e.target.value) })}>
                {[0, 45, 90, 135, 180, 225, 270, 315].map((r) => (
                  <option key={r} value={r}>
                    {r}°
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="fp-side">{t.pcb.props.side}</Label>
              <Select id="fp-side" className="block w-auto min-w-24" value={f.side} disabled={readOnly || f.locked} onChange={(e) => set({ side: e.target.value as 'front' | 'back' })}>
                <option value="front">{t.pcb.props.top}</option>
                <option value="back">{t.pcb.props.bottom}</option>
              </Select>
            </div>
            <label className="mb-2 flex items-center gap-1.5 text-xs text-fg-muted">
              <input type="checkbox" checked={f.locked} disabled={readOnly} onChange={(e) => set({ locked: e.target.checked })} className="accent-[var(--accent)]" />
              {t.pcb.props.locked}
            </label>
          </div>
        </Section>
        <Section title={t.pcb.props.pads}>
          <table className="w-full text-xs">
            <tbody>
              {pads.map((pad) => (
                <tr key={pad.key} className="border-b border-border/60 last:border-0">
                  <td className="py-1 pe-2 font-mono text-fg">{pad.number}</td>
                  <td className="py-1 pe-2 text-fg-muted">{pad.def.kind.toUpperCase()}</td>
                  <td className="py-1 text-end font-mono text-fg">
                    <span dir="ltr">{pad.net || <span className="text-fg-subtle">NC</span>}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>
    );
  }
  if (sel.tracks.length > 0 && count === sel.tracks.length) {
    const tracks = pcb.tracks.filter((t) => sel.tracks.includes(t.id));
    const track = tracks[0];
    if (!track) return null;
    const total = tracks.reduce((s, x) => s + dist(x.start, x.end), 0);
    const nets = [...new Set(tracks.map((x) => x.net || '—'))];
    const layers = [...new Set(tracks.map((x) => x.layer))].sort();
    return (
      <div className="scroll-thin h-full overflow-y-auto">
        <Section title={tracks.length === 1 ? t.pcb.props.track : p(t.pcb.props.tracks, tracks.length)}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-fg-subtle">{t.pcb.props.net}</dt>
            <dd className="font-mono text-fg">{nets.length === 1 ? <span dir="ltr">{nets[0]}</span> : p(t.pcb.props.nets, nets.length)}</dd>
            <dt className="text-fg-subtle">{t.pcb.props.layer}</dt>
            <dd className="text-fg"><span dir="ltr">{layers.join(', ')}</span></dd>
            <dt className="text-fg-subtle">{t.pcb.props.length}</dt>
            <dd className="font-mono text-fg"><span dir="ltr">{fmtMm(total, 3)}</span></dd>
          </dl>
          <CommitField
            id="trk-width"
            label={t.pcb.props.width}
            mono
            suffix="mm"
            value={mmValue(track.width)}
            disabled={readOnly}
            validate={validateMm}
            onCommit={(v) => editor.commit(updateTrackWidth(useEditor.getState().doc, sel.tracks, parseMm(v)!))}
          />
        </Section>
      </div>
    );
  }
  if (sel.vias.length === 1 && count === 1) {
    const v = pcb.vias.find((x) => x.id === sel.vias[0]);
    if (!v) return null;
    const setVia = (patch: { diameter?: number; drill?: number }) =>
      editor.commit(
        produce(useEditor.getState().doc, (d) => {
          const via = d.pcb!.vias.find((x) => x.id === v.id);
          if (via) Object.assign(via, patch);
        }),
      );
    return (
      <Section title={t.pcb.props.via}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-fg-subtle">{t.pcb.props.net}</dt>
          <dd className="font-mono text-fg"><span dir="ltr">{v.net || '—'}</span></dd>
        </dl>
        <div className="grid grid-cols-2 gap-2">
          <CommitField id="via-d" label={t.pcb.props.diameter} mono suffix="mm" value={mmValue(v.diameter)} disabled={readOnly} validate={validateMm} onCommit={(x) => setVia({ diameter: parseMm(x)! })} />
          <CommitField id="via-h" label={t.pcb.props.drill} mono suffix="mm" value={mmValue(v.drill)} disabled={readOnly} validate={validateMm} onCommit={(x) => setVia({ drill: parseMm(x)! })} />
        </div>
      </Section>
    );
  }
  return (
    <Section title={t.pcb.props.selection}>
      <p className="text-xs text-fg-muted">{p(t.pcb.props.selectionHint, count)}</p>
    </Section>
  );
}

const RULES: (keyof DesignRules & keyof Messages['pcb']['rules'])[] = [
  'clearance',
  'trackWidth',
  'minTrackWidth',
  'viaDiameter',
  'viaDrill',
  'minAnnularRing',
  'holeClearance',
  'edgeClearance',
];
const MASKS = ['green', 'red', 'blue', 'black', 'white', 'purple'] as const;

function BoardProperties() {
  const { t, f, p } = useI18n();
  const validateMm = mmValidate(t);
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const report = useEditor((s) => s.pcb.syncReport);
  const pcb = doc.pcb!;
  const xs = pcb.board.outline.map((p) => p.x);
  const ys = pcb.board.outline.map((p) => p.y);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <Section title={t.pcb.board.title}>
        <div className="grid grid-cols-2 gap-2">
          <CommitField id="board-w" label={t.pcb.board.width} mono suffix="mm" value={mmValue(w)} disabled={readOnly} validate={validateMm} onCommit={(v) => editor.commit(setBoardSize(useEditor.getState().doc, parseMm(v)!, h))} />
          <CommitField id="board-h" label={t.pcb.board.height} mono suffix="mm" value={mmValue(h)} disabled={readOnly} validate={validateMm} onCommit={(v) => editor.commit(setBoardSize(useEditor.getState().doc, w, parseMm(v)!))} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <CommitField
            id="board-t"
            label={t.pcb.board.thickness}
            mono
            suffix="mm"
            value={mmValue(pcb.board.thickness)}
            disabled={readOnly}
            validate={validateMm}
            onCommit={(v) =>
              editor.commit(
                produce(useEditor.getState().doc, (d) => {
                  d.pcb!.board.thickness = parseMm(v)!;
                }),
              )
            }
          />
          <div className="space-y-1">
            <Label htmlFor="board-mask">{t.pcb.board.solderMask}</Label>
            <Select
              id="board-mask"
              value={pcb.board.maskColor}
              disabled={readOnly}
              onChange={(e) =>
                editor.commit(
                  produce(useEditor.getState().doc, (d) => {
                    d.pcb!.board.maskColor = e.target.value as typeof pcb.board.maskColor;
                  }),
                )
              }
            >
              {MASKS.map((c) => (
                <option key={c} value={c}>
                  {t.pcb.maskColors[c]}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <p className="text-[11px] text-fg-subtle">{t.pcb.board.note}</p>
        <Button size="sm" disabled={readOnly} onClick={() => updateFromSchematic()} data-testid="pcb-sync">
          <RefreshCcw /> {t.pcb.board.update}
        </Button>
        {report ? (
          <p className="text-[11px] text-fg-muted">
            {f(t.pcb.sync.lastUpdate, {
              parts: [
                p(t.pcb.sync.added, report.added.length),
                p(t.pcb.sync.removed, report.removed.length),
                p(t.pcb.sync.updated, report.updated.length),
                ...(report.renamedCopper ? [p(t.pcb.sync.renamed, report.renamedCopper)] : []),
              ].join(t.pcb.sync.separator),
              missing: report.missing.length ? f(t.pcb.sync.missing, { parts: report.missing.map((m) => `${m.reference} (${m.footprint})`).join(t.pcb.sync.separator) }) : '',
              grown: report.grown ? f(t.pcb.sync.grown, { size: `${fmtMm(report.grown.width)} × ${fmtMm(report.grown.height)}` }) : '',
              outside: report.outside?.length ? f(t.pcb.sync.outside, { parts: report.outside.join(t.pcb.sync.separator) }) : '',
            })}
          </p>
        ) : null}
      </Section>
      <Section title={t.pcb.rules.title}>
        <div className="grid grid-cols-2 gap-2">
          {RULES.map((key) => (
            <CommitField
              key={key}
              id={`rule-${key}`}
              label={t.pcb.rules[key]}
              mono
              suffix="mm"
              value={mmValue(pcb.rules[key])}
              disabled={readOnly}
              validate={validateMm}
              onCommit={(v) => editor.commit(updateRules(useEditor.getState().doc, { [key]: parseMm(v)! }))}
            />
          ))}
        </div>
      </Section>
    </div>
  );
}

export function DrcPanel() {
  const i18n = useI18n();
  const { t, f, p } = i18n;
  const drc = useEditor((s) => s.pcb.drc);
  const doc = useEditor((s) => s.doc);
  if (!doc.pcb) return <p className="px-3 py-3 text-xs text-fg-muted">{t.pcb.drc.noBoard}</p>;
  const stale = drc !== null && drc.doc !== doc;
  return (
    <div className="text-xs" data-testid="drc-panel">
      <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
        <Button size="sm" variant="primary" onClick={runDesignRules} data-testid="drc-run">
          <ShieldCheck /> {t.pcb.drc.run}
        </Button>
        {drc ? (
          <span className="text-fg-muted">
            {f(t.pcb.drc.counts, {
              errors: p(t.pcb.drc.errors, drc.violations.filter((v) => v.severity === 'error').length),
              warnings: p(t.pcb.drc.warnings, drc.violations.filter((v) => v.severity === 'warning').length),
            })}
          </span>
        ) : (
          <span className="text-fg-subtle">{t.pcb.drc.intro}</span>
        )}
        {stale ? <Badge tone="warning">{t.pcb.drc.stale}</Badge> : null}
      </div>
      {drc && drc.violations.length === 0 ? (
        <p className="flex items-center gap-2 px-3 py-3 text-fg-muted" data-testid="drc-clean">
          <CheckCircle2 className="size-3.5 text-success" /> {t.pcb.drc.clean}
        </p>
      ) : null}
      <ul>
        {drc?.violations.map((v) => (
          <li key={v.id}>
            <button
              type="button"
              onClick={() => editor.setPcb({ focus: v.position })}
              className="flex w-full items-start gap-2 border-b border-border/60 px-3 py-1.5 text-start hover:bg-panel-2"
            >
              {v.severity === 'error' ? <AlertCircle className="size-3.5 shrink-0 text-danger" /> : <AlertTriangle className="size-3.5 shrink-0 text-warning" />}
              <span className="flex-1 text-fg">{diagnosticText(i18n, v)}</span>
              <span className="font-mono text-[10px] text-fg-subtle" dir="ltr">
                {fmtMm(v.position.x, 2)}, {fmtMm(v.position.y, 2)} · {v.code}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
