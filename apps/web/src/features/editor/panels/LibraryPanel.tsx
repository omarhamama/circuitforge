'use client';
import { BookOpen, FileUp, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CATEGORY_LABELS, library, type ComponentCategory, type ComponentDefinition } from '@circuitforge/component-library';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n, type I18n } from '@/i18n/client';
import { categoryName, componentDescription, componentModel, componentName } from '@/i18n/domain';
import { cn } from '@/lib/utils';
import { editor, useEditor } from '../store';
import { ImportKicadDialog, isOtherProjectsPart } from './ImportKicadDialog';
import { KicadSymbolBrowser } from './KicadSymbolBrowser';
import { SymbolPreview } from './SymbolPreview';

/** Every category, in the library's own order (a category missing here would hide its parts). */
const ORDER = Object.keys(CATEGORY_LABELS) as ComponentCategory[];

/** Lower case without accents or Arabic diacritics; Arabic letter variants folded (أ إ آ → ا, ى → ي, ة → ه). */
function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ًͯ-ٰٟـ]/g, '')
    .replace(/[آأإ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
}

/**
 * Library search in the interface language: like the library's own search
 * (every term must match; name > keyword > reference prefix), but a term may
 * match the translated name as well as the English name and keywords.
 */
function searchTranslated(i18n: I18n, query: string): ComponentDefinition[] {
  const terms = fold(query.trim()).split(/\s+/).filter(Boolean);
  const all = library.all();
  const name = (d: ComponentDefinition) => componentName(i18n, d.id, d.name);
  if (terms.length === 0) return all;
  const scoreName = (n: string, term: string) => (n === term ? 10 : n.startsWith(term) ? 6 : n.includes(term) ? 4 : 0);
  const scored = all
    .map((d) => {
      const names = [fold(name(d)), fold(d.name)];
      const keywords = d.keywords.map((k) => fold(k));
      let score = 0;
      for (const term of terms) {
        let s = Math.max(...names.map((n) => scoreName(n, term)));
        if (keywords.some((k) => k === term)) s = Math.max(s, 5);
        else if (keywords.some((k) => k.includes(term))) s = Math.max(s, 2);
        if (d.referencePrefix.toLowerCase() === term) s = Math.max(s, 3);
        if (s === 0) return { d, score: 0 };
        score += s;
      }
      return { d, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || name(a.d).localeCompare(name(b.d), i18n.locale));
  return scored.map((x) => x.d);
}

export function LibraryPanel() {
  const i18n = useI18n();
  const { t, f } = i18n;
  const m = t.editor.library;
  const [query, setQuery] = useState('');
  const readOnly = useEditor((s) => s.readOnly);
  const placing = useEditor((s) => (s.tool === 'place' ? s.placement?.typeId : null));
  const doc = useEditor((s) => s.doc);
  const [importing, setImporting] = useState(false);
  const [browsing, setBrowsing] = useState<string | null>(null);
  // English keeps the library's own search; other languages also match the translated names.
  // Imported parts of other projects opened in this session are hidden.
  const results = useMemo(
    () => (i18n.locale === 'en' ? library.search({ query, limit: 400 }).items : searchTranslated(i18n, query)).filter((d) => !isOtherProjectsPart(d.id, doc)).slice(0, 200),
    [query, i18n, doc],
  );

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute start-2 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
          <Input
            id="library-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results[0] && !readOnly) {
                editor.startPlacement(results[0].id);
                (e.target as HTMLInputElement).blur();
              }
              if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
            }}
            placeholder={m.search}
            className="h-7 ps-7 text-xs"
            aria-label={m.searchLabel}
            dir="auto"
          />
        </div>
        <Button size="sm" variant="ghost" className="mt-1 h-6 w-full justify-start px-1.5 text-[11px] text-fg-muted" onClick={() => setBrowsing('')} data-testid="browse-kicad-symbols">
          <BookOpen /> {m.browseKicad}
        </Button>
        <Button size="sm" variant="ghost" className="h-6 w-full justify-start px-1.5 text-[11px] text-fg-muted" onClick={() => setImporting(true)} data-testid="import-kicad">
          <FileUp /> {m.importKicad}
        </Button>
        {importing ? <ImportKicadDialog open={importing} onOpenChange={setImporting} /> : null}
        {browsing !== null ? <KicadSymbolBrowser open initialQuery={browsing} onOpenChange={(o) => !o && setBrowsing(null)} /> : null}
      </div>
      <div className="scroll-thin flex-1 overflow-y-auto pb-3">
        {ORDER.map((category) => {
          const items = results.filter((d) => d.category === category);
          if (items.length === 0) return null;
          return (
            <section key={category} className="px-2 pt-3">
              <h3 className="px-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{categoryName(i18n, category, CATEGORY_LABELS[category])}</h3>
              <ul className="grid grid-cols-1 gap-0.5">
                {items.map((def) => (
                  <li key={def.id}>
                    <button
                      type="button"
                      draggable={!readOnly}
                      disabled={readOnly}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-circuitforge-component', def.id);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => editor.startPlacement(def.id)}
                      title={componentDescription(i18n, def.id, def.description)}
                      data-testid={`library-item-${def.id}`}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-md px-1.5 py-1 text-start transition-colors hover:bg-panel-3 disabled:cursor-default disabled:hover:bg-transparent',
                        placing === def.id && 'bg-accent-soft text-accent',
                      )}
                    >
                      <span className="grid size-9 place-items-center rounded border border-border bg-panel-2">
                        <SymbolPreview def={def} size={30} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">{componentName(i18n, def.id, def.name)}</span>
                        <span className="block truncate text-[11px] text-fg-subtle">
                          {def.simulation
                            ? componentModel(i18n, def.id, 'simulationModel', def.simulation.description)
                            : def.digital
                              ? componentModel(i18n, def.id, 'logicModel', def.digital.description)
                              : def.kind === 'device'
                                ? m.noModel
                                : m.netSymbol}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {results.length === 0 ? <p className="p-4 text-center text-xs text-fg-subtle">{f(m.noMatch, { query })}</p> : null}
        {query.trim() ? (
          <div className="px-2 pt-2">
            <Button size="sm" variant="secondary" className="h-7 w-full text-[11px]" onClick={() => setBrowsing(query.trim())} data-testid="search-kicad-symbols">
              <BookOpen /> <span className="truncate">{f(m.searchKicad, { query: query.trim() })}</span>
            </Button>
          </div>
        ) : null}
        <p className="px-3 pt-4 text-[11px] leading-relaxed text-fg-subtle">{m.footnote}</p>
      </div>
    </div>
  );
}
