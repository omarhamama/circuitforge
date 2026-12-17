'use client';
import { useEffect, useMemo, useState } from 'react';
import type { ComponentDefinition } from '@circuitforge/component-library';
import { canUseFootprint, matchesFootprintFilters, type FootprintDef, type FpGraphic, type PadDef } from '@circuitforge/pcb-engine';
import { Spinner } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n/client';
import { cn } from '@/lib/utils';
import { useEditor } from '../editor/store';
import { KICAD_VERSION, loadKicadFootprint, loadKicadIndex, useKicadLibrary, type KicadEntry } from './kicad';

const MAX_SHOWN = 200;

/** Picks a footprint for a part from the converted KiCad library. */
export function FootprintBrowser({ def, open, onOpenChange, onPick }: { def: ComponentDefinition; open: boolean; onOpenChange: (open: boolean) => void; onPick: (name: string) => void }) {
  const { t, f, p } = useI18n();
  const m = t.editor.footprintBrowser;
  const { status, entries: kicad } = useKicadLibrary();
  // The project's own imported footprints come first, and work without the KiCad library.
  const projectFootprints = useEditor((s) => s.doc.library.footprints);
  const entries = useMemo<KicadEntry[]>(
    () => [
      ...projectFootprints.map((fp) => ({
        name: fp.name,
        library: 'Imported',
        description: fp.description,
        pads: [...new Set(fp.pads.map((pad) => pad.number).filter(Boolean))],
        throughHole: fp.pads.some((pad) => pad.kind === 'tht'),
        w: Math.round(fp.courtyard.w / 10_000) / 100,
        h: Math.round(fp.courtyard.h / 10_000) / 100,
        keywords: fp.keywords.join(' '),
      })),
      ...(status === 'ready' ? kicad : []),
    ],
    [projectFootprints, kicad, status],
  );
  const [query, setQuery] = useState('');
  const [fitsOnly, setFitsOnly] = useState(true);
  // A KiCad symbol names the packages it's meant for: offered first, when there are any.
  const filters = def.footprint?.filters;
  const [suggestedOnly, setSuggestedOnly] = useState(Boolean(filters?.length));
  const [selected, setSelected] = useState<KicadEntry | null>(null);
  const [preview, setPreview] = useState<FootprintDef | null | 'loading'>(null);

  useEffect(() => {
    if (open) void loadKicadIndex();
  }, [open]);

  const fitting = useMemo(() => entries.filter((e) => canUseFootprint(def, e.name, e.pads)), [entries, def]);
  const suggested = useMemo(() => (filters?.length ? fitting.filter((e) => matchesFootprintFilters(filters, e.name)) : []), [fitting, filters]);
  const results = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const pool = suggestedOnly && suggested.length > 0 ? suggested : fitsOnly ? fitting : entries;
    return words.length === 0 ? pool : pool.filter((e) => words.every((w) => `${e.name} ${e.description} ${e.keywords}`.toLowerCase().includes(w)));
  }, [query, fitsOnly, suggestedOnly, suggested, fitting, entries]);

  const choose = (e: KicadEntry) => {
    setSelected(e);
    setPreview('loading');
    void loadKicadFootprint(e.name).then((d) => setPreview(d));
  };
  const fits = selected ? canUseFootprint(def, selected.name, selected.pads) : false;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={m.title} description={f(m.description, { version: KICAD_VERSION })} className="w-[min(94vw,820px)]">
        {status === 'missing' ? (
          <p className="mb-3 rounded-md bg-warning-soft px-3 py-2 text-[13px] text-warning" data-testid="kicad-missing">
            {m.notInstalled} <code dir="ltr">pnpm footprints:kicad</code>
          </p>
        ) : status === 'failed' ? (
          <p className="mb-3 rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">{m.failed}</p>
        ) : status !== 'ready' ? (
          <p className="mb-3 flex items-center gap-2 text-[13px] text-fg-muted">
            <Spinner /> {m.loading}
          </p>
        ) : null}
        {status === 'ready' || entries.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-[1fr_260px]">
            <div className="min-w-0 space-y-2">
              <Input autoFocus placeholder={m.search} value={query} onChange={(e) => setQuery(e.target.value)} data-testid="kicad-search" dir="auto" />
              {suggested.length > 0 ? (
                <label className="flex items-center gap-2 text-xs text-fg-muted" title={filters?.join(' ')}>
                  <input type="checkbox" checked={suggestedOnly} onChange={(e) => setSuggestedOnly(e.target.checked)} data-testid="kicad-suggested" />
                  {f(m.suggested, { count: suggested.length })}
                </label>
              ) : null}
              <label className={cn('flex items-center gap-2 text-xs text-fg-muted', suggestedOnly && suggested.length > 0 && 'opacity-50')}>
                <input type="checkbox" checked={fitsOnly} disabled={suggestedOnly && suggested.length > 0} onChange={(e) => setFitsOnly(e.target.checked)} />
                {f(m.fitsOnly, { count: fitting.length })}
              </label>
              <p className="text-[11px] text-fg-subtle">{results.length > MAX_SHOWN ? f(m.showingFirst, { shown: MAX_SHOWN, count: results.length }) : p(m.matches, results.length)}</p>
              <ul className="scroll-thin h-80 overflow-y-auto rounded-md border border-border" data-testid="kicad-results">
                {results.slice(0, MAX_SHOWN).map((e) => (
                  <li key={e.name}>
                    <button
                      type="button"
                      onClick={() => choose(e)}
                      className={cn('block w-full px-2.5 py-1.5 text-start hover:bg-panel-2', selected?.name === e.name && 'bg-accent-soft')}
                      data-testid="kicad-result"
                    >
                      <span className="block truncate font-mono text-[12px] text-fg" dir="ltr">
                        {e.name}
                      </span>
                      <span className="block truncate text-[11px] text-fg-subtle" dir="auto">
                        {e.description}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="space-y-2">
              {selected ? (
                <>
                  <div className="grid h-48 place-items-center rounded-md border border-border bg-[#0d1b12]" data-testid="kicad-preview">
                    {preview === 'loading' ? <Spinner /> : preview ? <FootprintPreview def={preview} /> : <span className="text-xs text-danger">{m.failed}</span>}
                  </div>
                  <p className="break-all font-mono text-[12px] text-fg" dir="ltr">
                    {selected.name}
                  </p>
                  <p className="text-[11px] text-fg-muted">
                    {p(m.pads, selected.pads.length)} · {selected.throughHole ? m.throughHole : m.smd} · <span dir="ltr">{`${selected.w} × ${selected.h} mm`}</span>
                  </p>
                  {!fits ? <p className="text-[11px] text-warning">{m.doesNotFit}</p> : null}
                  <Button
                    variant="primary"
                    className="w-full"
                    disabled={!fits}
                    onClick={() => {
                      onPick(selected.name);
                      onOpenChange(false);
                    }}
                    data-testid="kicad-use"
                  >
                    {m.use}
                  </Button>
                </>
              ) : (
                <p className="text-xs text-fg-subtle">{m.pick}</p>
              )}
              <p className="text-[11px] leading-snug text-fg-subtle">{f(m.attribution, { version: KICAD_VERSION })}</p>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Pads, holes, silkscreen and courtyard, scaled to fit. */
export function FootprintPreview({ def }: { def: FootprintDef }) {
  const c = def.courtyard;
  const pad = 0.15 * Math.max(c.w, c.h);
  const view = `${c.x - pad} ${c.y - pad} ${c.w + 2 * pad} ${c.h + 2 * pad}`;
  const stroke = Math.max(c.w, c.h) / 150;
  return (
    <svg viewBox={view} className="h-full w-full" direction="ltr" aria-hidden>
      <rect x={c.x} y={c.y} width={c.w} height={c.h} fill="none" stroke="#9aa4ad" strokeWidth={stroke} strokeDasharray={`${stroke * 3} ${stroke * 2}`} />
      {def.fab.map((g, i) => (
        <Graphic key={`f${i}`} g={g} color="#6c7680" />
      ))}
      {def.pads.map((p, i) => (
        <Pad key={i} pad={p} />
      ))}
      {def.silk.map((g, i) => (
        <Graphic key={`s${i}`} g={g} color="#f2efc4" />
      ))}
    </svg>
  );
}

function Pad({ pad }: { pad: PadDef }) {
  const { w, h } = pad.size;
  const r = pad.shape === 'circle' || pad.shape === 'oval' ? Math.min(w, h) / 2 : pad.shape === 'roundrect' ? (pad.roundness ?? 0.25) * Math.min(w, h) : 0;
  return (
    <g transform={`translate(${pad.at.x} ${pad.at.y}) rotate(${-pad.rotation})`}>
      {pad.kind !== 'npth' ? <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={r} fill="#d8523e" /> : null}
      {pad.drill ? <circle r={pad.drill / 2} fill={pad.kind === 'npth' ? '#3d4650' : '#0d1b12'} /> : null}
    </g>
  );
}

function Graphic({ g, color }: { g: FpGraphic; color: string }) {
  const w = Math.max(g.width, 1);
  switch (g.kind) {
    case 'line':
      return <line x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} stroke={color} strokeWidth={w} strokeLinecap="round" />;
    case 'circle':
      return <circle cx={g.center.x} cy={g.center.y} r={g.radius} fill={g.fill ? color : 'none'} stroke={color} strokeWidth={w} />;
    case 'poly':
      return <polygon points={g.points.map((p) => `${p.x},${p.y}`).join(' ')} fill={g.fill ? color : 'none'} stroke={color} strokeWidth={w} strokeLinejoin="round" />;
    case 'arc': {
      // Counter-clockwise on screen from start to end degrees (y down): SVG sweep-flag 0.
      const a0 = (g.start * Math.PI) / 180;
      const a1 = (g.end * Math.PI) / 180;
      const sweep = (((g.end - g.start) % 360) + 360) % 360;
      const x0 = g.center.x + g.radius * Math.cos(a0);
      const y0 = g.center.y - g.radius * Math.sin(a0);
      const x1 = g.center.x + g.radius * Math.cos(a1);
      const y1 = g.center.y - g.radius * Math.sin(a1);
      return <path d={`M ${x0} ${y0} A ${g.radius} ${g.radius} 0 ${sweep > 180 ? 1 : 0} 0 ${x1} ${y1}`} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" />;
    }
  }
}
