'use client';
import { produce } from 'immer';
import { PROJECT_LIBRARY_LIMITS, StoredSymbolSchema, type StoredSymbol } from '@circuitforge/core-model';
import { create } from 'zustand';
import { editor, useEditor } from './store';

/**
 * The converted KiCad symbol library (apps/web/scripts/import-kicad-symbols.ts),
 * served as static files: an index for search, and one file per symbol. A
 * symbol is copied into the project's library when it's used, so projects
 * stay self-contained.
 */

export const KICAD_SYMBOLS_VERSION = '10.0.7';
const BASE = `/kicad-symbols/${KICAD_SYMBOLS_VERSION}`;

export interface KicadSymbolEntry {
  /** "Library:Name". */
  name: string;
  library: string;
  symbol: string;
  description: string;
  pins: number;
  /** Footprint named by the symbol ("" when it leaves the choice open). */
  footprint: string;
  keywords: string;
  /** Lower-case text searched. */
  haystack: string;
}

type RawIndex = { version: string; commit: string; libraries: string[]; symbols: [string, number, string, number, string, string][] };

export const useKicadSymbols = create<{ status: 'idle' | 'loading' | 'ready' | 'missing' | 'failed'; entries: KicadSymbolEntry[] }>(() => ({ status: 'idle', entries: [] }));

let indexLoad: Promise<void> | null = null;

/** Loads the search index once ("missing" when the library hasn't been converted on this server). */
export function loadKicadSymbolIndex(): Promise<void> {
  indexLoad ??= (async () => {
    useKicadSymbols.setState({ status: 'loading' });
    try {
      const res = await fetch(`${BASE}/index.json`);
      if (res.status === 404) return void useKicadSymbols.setState({ status: 'missing' });
      if (!res.ok) throw new Error(String(res.status));
      const raw = (await res.json()) as RawIndex;
      const entries = raw.symbols.map(([symbol, lib, description, pins, footprint, keywords]) => {
        const library = raw.libraries[lib]!;
        return { name: `${library}:${symbol}`, library, symbol, description, pins, footprint, keywords, haystack: `${library}:${symbol} ${description} ${keywords} ${footprint}`.toLowerCase() };
      });
      useKicadSymbols.setState({ status: 'ready', entries });
    } catch {
      indexLoad = null;
      useKicadSymbols.setState({ status: 'failed' });
    }
  })();
  return indexLoad;
}

/** Every term must match; a symbol named like the query ranks first, then one starting with it. */
export function searchKicadSymbols(entries: KicadSymbolEntry[], query: string): KicadSymbolEntry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return entries;
  const score = (e: KicadSymbolEntry) => {
    const name = e.symbol.toLowerCase();
    return terms.reduce((s, t) => s + (name === t ? 8 : name.startsWith(t) ? 4 : name.includes(t) ? 2 : 0), 0);
  };
  return entries
    .filter((e) => terms.every((t) => e.haystack.includes(t)))
    .map((e) => ({ e, s: score(e) }))
    .sort((a, b) => b.s - a.s || a.e.symbol.length - b.e.symbol.length || a.e.name.localeCompare(b.e.name))
    .map((x) => x.e);
}

const loading = new Map<string, Promise<StoredSymbol | null>>();

/** Fetches one symbol ("Library:Name"); null when it can't be loaded. The file is validated like any document content. */
export function loadKicadSymbol(name: string): Promise<StoredSymbol | null> {
  let p = loading.get(name);
  if (!p) {
    const colon = name.indexOf(':');
    const url = `${BASE}/sym/${encodeURIComponent(name.slice(0, colon))}/${encodeURIComponent(name.slice(colon + 1))}.json`;
    p = fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const parsed = StoredSymbolSchema.safeParse(await res.json());
        return parsed.success && parsed.data.name === name.slice(colon + 1) ? parsed.data : null;
      })
      .catch(() => {
        loading.delete(name);
        return null;
      });
    loading.set(name, p);
  }
  return p;
}

/**
 * Copies a symbol into the open project's library (once) and starts placing
 * it. False when the project's library is full.
 */
export function addSymbolToProject(sym: StoredSymbol): boolean {
  const doc = useEditor.getState().doc;
  if (!doc.library.symbols.some((s) => s.id === sym.id)) {
    if (doc.library.symbols.length >= PROJECT_LIBRARY_LIMITS.symbols) return false;
    editor.commit(
      produce(doc, (d) => {
        d.library.symbols.push(sym);
      }),
    );
  }
  editor.startPlacement(sym.id);
  return true;
}
