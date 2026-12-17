'use client';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { PROJECT_LIBRARY_LIMITS, type StoredSymbol } from '@circuitforge/core-model';
import { importedPartDefinition } from '@circuitforge/component-library';
import { Spinner } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n/client';
import { cn } from '@/lib/utils';
import { KICAD_SYMBOLS_VERSION, addSymbolToProject, loadKicadSymbol, loadKicadSymbolIndex, searchKicadSymbols, useKicadSymbols, type KicadSymbolEntry } from '../kicad-symbols';
import { useEditor } from '../store';
import { SymbolPreview } from './SymbolPreview';

const MAX_SHOWN = 200;

/** Searches the converted KiCad symbol library and adds a symbol to the project as a part. */
export function KicadSymbolBrowser({ open, onOpenChange, initialQuery = '' }: { open: boolean; onOpenChange: (open: boolean) => void; initialQuery?: string }) {
  const { t, f, p } = useI18n();
  const m = t.editor.symbolBrowser;
  const { status, entries } = useKicadSymbols();
  const readOnly = useEditor((s) => s.readOnly);
  const projectSymbols = useEditor((s) => s.doc.library.symbols);
  const [query, setQuery] = useState(initialQuery);
  const deferred = useDeferredValue(query);
  const [selected, setSelected] = useState<KicadSymbolEntry | null>(null);
  const [symbol, setSymbol] = useState<StoredSymbol | null | 'loading'>(null);
  const [full, setFull] = useState(false);

  useEffect(() => {
    if (open) void loadKicadSymbolIndex();
  }, [open]);

  const results = useMemo(() => searchKicadSymbols(entries, deferred), [entries, deferred]);
  const def = useMemo(() => (symbol && symbol !== 'loading' ? importedPartDefinition(symbol) : null), [symbol]);
  const inProject = symbol && symbol !== 'loading' && projectSymbols.some((s) => s.id === symbol.id);

  const choose = (e: KicadSymbolEntry) => {
    setSelected(e);
    setFull(false);
    setSymbol('loading');
    void loadKicadSymbol(e.name).then((s) => setSymbol(s));
  };

  const add = () => {
    if (!symbol || symbol === 'loading') return;
    if (addSymbolToProject(symbol)) onOpenChange(false);
    else setFull(true);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={m.title} description={f(m.description, { version: KICAD_SYMBOLS_VERSION })} className="w-[min(94vw,860px)]">
        {status === 'missing' ? (
          <p className="mb-3 rounded-md bg-warning-soft px-3 py-2 text-[13px] text-warning" data-testid="kicad-symbols-missing">
            {m.notInstalled} <code dir="ltr">pnpm symbols:kicad</code>
          </p>
        ) : status === 'failed' ? (
          <p className="mb-3 rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">{m.failed}</p>
        ) : status !== 'ready' ? (
          <p className="mb-3 flex items-center gap-2 text-[13px] text-fg-muted">
            <Spinner /> {m.loading}
          </p>
        ) : null}
        {status === 'ready' ? (
          <div className="grid gap-4 md:grid-cols-[1fr_300px]">
            <div className="min-w-0 space-y-2">
              <Input autoFocus placeholder={m.search} value={query} onChange={(e) => setQuery(e.target.value)} data-testid="kicad-symbol-search" dir="auto" />
              <p className="text-[11px] text-fg-subtle">{results.length > MAX_SHOWN ? f(m.showingFirst, { shown: MAX_SHOWN, count: results.length }) : p(m.matches, results.length)}</p>
              <ul className="scroll-thin h-96 overflow-y-auto rounded-md border border-border" data-testid="kicad-symbol-results">
                {results.slice(0, MAX_SHOWN).map((e) => (
                  <li key={e.name}>
                    <button
                      type="button"
                      onClick={() => choose(e)}
                      className={cn('block w-full px-2.5 py-1.5 text-start hover:bg-panel-2', selected?.name === e.name && 'bg-accent-soft')}
                      data-testid="kicad-symbol-result"
                    >
                      <span className="flex items-baseline gap-2" dir="ltr">
                        <span className="truncate font-mono text-[12px] text-fg">{e.symbol}</span>
                        <span className="shrink-0 truncate text-[11px] text-fg-subtle">{e.library}</span>
                      </span>
                      <span className="block truncate text-[11px] text-fg-subtle" dir="auto">
                        {e.description}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="min-w-0 space-y-2">
              {selected ? (
                <>
                  <div className="grid h-56 place-items-center rounded-md border border-border bg-panel-2 p-2" data-testid="kicad-symbol-preview">
                    {symbol === 'loading' ? <Spinner /> : def ? <SymbolPreview def={def} size={200} /> : <span className="text-xs text-danger">{m.failed}</span>}
                  </div>
                  <p className="break-all font-mono text-[12px] text-fg" dir="ltr">
                    {selected.name}
                  </p>
                  {selected.description ? (
                    <p className="text-[12px] text-fg-muted" dir="auto">
                      {selected.description}
                    </p>
                  ) : null}
                  <p className="text-[11px] text-fg-muted">
                    {p(m.pins, selected.pins)} ·{' '}
                    {selected.footprint ? (
                      <span className="break-all font-mono" dir="ltr">
                        {selected.footprint}
                      </span>
                    ) : (
                      m.noFootprint
                    )}
                  </p>
                  {symbol && symbol !== 'loading' && symbol.datasheet ? (
                    <a href={symbol.datasheet} target="_blank" rel="noopener noreferrer nofollow" className="text-[11px] text-accent hover:underline">
                      {m.datasheet}
                    </a>
                  ) : null}
                  <p className="text-[11px] text-fg-subtle">{m.noSimulation}</p>
                  {full ? <p className="text-[11px] text-danger">{f(m.projectFull, { max: PROJECT_LIBRARY_LIMITS.symbols })}</p> : null}
                  <Button variant="primary" className="w-full" disabled={readOnly || !def} onClick={add} data-testid="kicad-symbol-add">
                    {inProject ? m.place : m.add}
                  </Button>
                </>
              ) : (
                <p className="text-xs text-fg-subtle">{m.pick}</p>
              )}
              <p className="text-[11px] leading-snug text-fg-subtle">{f(m.attribution, { version: KICAD_SYMBOLS_VERSION })}</p>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
