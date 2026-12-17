'use client';
import { FileUp, Trash2 } from 'lucide-react';
import { produce } from 'immer';
import { useState } from 'react';
import { PROJECT_LIBRARY_LIMITS, StoredFootprintSchema, type ProjectDocument, type StoredFootprint, type StoredSymbol } from '@circuitforge/core-model';
import { convertKicadSymbolFiles, library } from '@circuitforge/component-library';
import { convertKicadFootprint, footprintBaseName } from '@circuitforge/pcb-engine';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { useI18n } from '@/i18n/client';
import { editor, useEditor } from '../store';

const MAX_FILES = 50;
const MAX_FILE_BYTES = 4_000_000;

interface Staged {
  footprints: StoredFootprint[];
  symbols: StoredSymbol[];
  skipped: { file: string; name: string; reason: string }[];
}

/** Reads .kicad_mod footprints and .kicad_sym symbol libraries into importable items. */
async function readFiles(files: File[]): Promise<Staged> {
  const out: Staged = { footprints: [], symbols: [], skipped: [] };
  const symbolFiles: { text: string; label: string }[] = [];
  for (const file of files.slice(0, MAX_FILES)) {
    if (file.size > MAX_FILE_BYTES) {
      out.skipped.push({ file: file.name, name: file.name, reason: 'larger than 4 MB' });
      continue;
    }
    const text = await file.text();
    if (file.name.endsWith('.kicad_mod')) {
      const { def, skipped } = convertKicadFootprint(text, { library: 'Imported', version: '', source: `Imported from ${file.name.slice(0, 200)} (KiCad footprint file); the file's own license applies.` });
      const parsed = def ? StoredFootprintSchema.safeParse(def) : null;
      if (parsed?.success) out.footprints.push(parsed.data);
      else out.skipped.push({ file: file.name, name: file.name.replace(/\.kicad_mod$/, ''), reason: skipped ?? `doesn't fit CircuitForge's limits (${parsed?.error.issues[0]?.message ?? 'invalid'})` });
    } else if (file.name.endsWith('.kicad_sym')) symbolFiles.push({ text, label: file.name });
    else out.skipped.push({ file: file.name, name: file.name, reason: 'not a .kicad_mod or .kicad_sym file' });
  }
  // Symbol files are read together: in a KiCad 10 library folder a symbol can extend one in another file.
  if (symbolFiles.length > 0) {
    const { symbols, skipped } = convertKicadSymbolFiles(symbolFiles);
    out.symbols.push(...symbols);
    out.skipped.push(...skipped.map((s) => ({ file: '', ...s })));
  }
  if (files.length > MAX_FILES) out.skipped.push({ file: '…', name: `${files.length - MAX_FILES} more files`, reason: `at most ${MAX_FILES} files at a time` });
  return out;
}

/** Adds staged items to the project library: same names replace, limits apply, symbols point at imported footprints. */
export function mergeImports(doc: ProjectDocument, staged: Staged): ProjectDocument {
  return produce(doc, (d) => {
    const lib = d.library;
    for (const f of staged.footprints) {
      const i = lib.footprints.findIndex((x) => x.name === f.name);
      if (i >= 0) lib.footprints[i] = f;
      else if (lib.footprints.length < PROJECT_LIBRARY_LIMITS.footprints) lib.footprints.push(f);
    }
    const imported = new Map(lib.footprints.map((f) => [footprintBaseName(f.name), f.name] as const));
    for (const s of staged.symbols) {
      // A symbol naming "Lib:Foo" uses the imported footprint Foo when there is one.
      const symbol = s.footprint && imported.has(footprintBaseName(s.footprint)) ? { ...s, footprint: imported.get(footprintBaseName(s.footprint))! } : s;
      if (lib.symbols.some((x) => x.id === symbol.id)) continue;
      if (lib.symbols.length < PROJECT_LIBRARY_LIMITS.symbols) lib.symbols.push(symbol);
    }
  });
}

function usedTypes(doc: ProjectDocument): Set<string> {
  return new Set(doc.schematic.sheets.flatMap((s) => s.components.map((c) => c.type)));
}

function usedFootprints(doc: ProjectDocument): Set<string> {
  const names = new Set<string>();
  for (const s of doc.schematic.sheets) for (const c of s.components) if (c.properties.footprint) names.add(c.properties.footprint);
  for (const s of doc.library.symbols) if (s.footprint) names.add(s.footprint);
  for (const f of doc.pcb?.footprints ?? []) names.add(f.footprint);
  return names;
}

export function ImportKicadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, f, p } = useI18n();
  const m = t.editor.importKicad;
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const [staged, setStaged] = useState<Staged | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const used = usedTypes(doc);
  const usedFp = usedFootprints(doc);

  const choose = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setBusy(true);
    setDone(null);
    setStaged(await readFiles([...list]));
    setBusy(false);
  };

  const commit = () => {
    if (!staged) return;
    editor.commit(mergeImports(useEditor.getState().doc, staged));
    setDone(f(m.imported, { footprints: p(m.footprintCount, staged.footprints.length), parts: p(m.partCount, staged.symbols.length) }));
    setStaged(null);
  };

  const remove = (kind: 'footprint' | 'symbol', key: string) =>
    editor.commit(
      produce(useEditor.getState().doc, (d) => {
        if (kind === 'footprint') d.library.footprints = d.library.footprints.filter((x) => x.name !== key);
        else d.library.symbols = d.library.symbols.filter((x) => x.id !== key);
      }),
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={m.title} description={m.description} className="w-[min(94vw,640px)]">
        <div className="space-y-3 text-[13px]">
          {!readOnly ? (
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-border-strong px-3 py-4 text-fg-muted hover:border-accent hover:text-fg">
              <FileUp className="size-4" />
              {busy ? m.reading : m.choose}
              <input type="file" multiple accept=".kicad_mod,.kicad_sym" className="sr-only" onChange={(e) => void choose(e.target.files)} data-testid="import-kicad-files" />
            </label>
          ) : null}
          {done ? (
            <p className="rounded-md bg-success-soft px-3 py-2 text-success" data-testid="import-kicad-done">
              {done}
            </p>
          ) : null}
          {staged ? (
            <div className="space-y-2 rounded-md border border-border p-3" data-testid="import-kicad-staged">
              <p>{f(m.ready, { footprints: p(m.footprintCount, staged.footprints.length), parts: p(m.partCount, staged.symbols.length) })}</p>
              {staged.skipped.length > 0 ? (
                <details>
                  <summary className="cursor-pointer text-warning">{p(m.skippedCount, staged.skipped.length)}</summary>
                  <ul className="scroll-thin mt-1 max-h-32 space-y-0.5 overflow-y-auto text-[11px] text-fg-muted">
                    {staged.skipped.map((s, i) => (
                      <li key={i}>
                        <span className="font-mono" dir="ltr">
                          {s.name}
                        </span>{' '}
                        — <span dir="ltr">{s.reason}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <Button variant="primary" disabled={staged.footprints.length + staged.symbols.length === 0} onClick={commit} data-testid="import-kicad-commit">
                {m.import}
              </Button>
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <section>
              <h3 className="pb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">{f(m.projectParts, { count: doc.library.symbols.length })}</h3>
              <ul className="scroll-thin max-h-48 space-y-0.5 overflow-y-auto">
                {doc.library.symbols.map((s) => (
                  <li key={s.id} className="flex items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate" dir="auto">
                      {s.name} <span className="text-fg-subtle">({p(m.pinCount, s.pins.length)})</span>
                    </span>
                    {!readOnly ? (
                      <button type="button" className="text-fg-subtle hover:text-danger disabled:opacity-30" disabled={used.has(s.id)} title={used.has(s.id) ? m.inUse : m.remove} aria-label={m.remove} onClick={() => remove('symbol', s.id)}>
                        <Trash2 className="size-3.5" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h3 className="pb-1 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">{f(m.projectFootprints, { count: doc.library.footprints.length })}</h3>
              <ul className="scroll-thin max-h-48 space-y-0.5 overflow-y-auto">
                {doc.library.footprints.map((fp) => (
                  <li key={fp.name} className="flex items-center gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate font-mono" dir="ltr">
                      {footprintBaseName(fp.name)}
                    </span>
                    {!readOnly ? (
                      <button type="button" className="text-fg-subtle hover:text-danger disabled:opacity-30" disabled={usedFp.has(fp.name)} title={usedFp.has(fp.name) ? m.inUse : m.remove} aria-label={m.remove} onClick={() => remove('footprint', fp.name)}>
                        <Trash2 className="size-3.5" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <p className="text-[11px] leading-snug text-fg-subtle">{m.note}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Imported parts of other projects stay registered in the shared library during a session: show only this project's. */
export function isOtherProjectsPart(id: string, doc: ProjectDocument): boolean {
  return library.get(id)?.category === 'imported' && !doc.library.symbols.some((s) => s.id === id);
}
