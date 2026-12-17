'use client';
import type { ProjectDocument } from '@circuitforge/core-model';
import { getFootprint, registerFootprints, type FootprintDef } from '@circuitforge/pcb-engine';
import { create } from 'zustand';
import { useEditor } from '../editor/store';

/**
 * The converted KiCad footprint library (apps/web/scripts/import-kicad-footprints.ts),
 * served as static files: an index for search, and one file per footprint,
 * fetched only when a project uses it or a preview needs it.
 */

export const KICAD_VERSION = '10.0.7';
const BASE = `/kicad-footprints/${KICAD_VERSION}`;

export interface KicadEntry {
  /** "Library:Name", the name a part stores. */
  name: string;
  library: string;
  description: string;
  /** Numbered pads (distinct). */
  pads: string[];
  throughHole: boolean;
  /** Courtyard size in mm. */
  w: number;
  h: number;
  keywords: string;
}

type RawIndex = { version: string; commit: string; libraries: string[]; footprints: [string, number, string, string, 's' | 't', number, number, string][] };

export const useKicadLibrary = create<{ status: 'idle' | 'loading' | 'ready' | 'missing' | 'failed'; entries: KicadEntry[] }>(() => ({ status: 'idle', entries: [] }));

let indexLoad: Promise<void> | null = null;

/** Loads the search index once ("missing" when the library hasn't been converted on this server). */
export function loadKicadIndex(): Promise<void> {
  indexLoad ??= (async () => {
    useKicadLibrary.setState({ status: 'loading' });
    try {
      const res = await fetch(`${BASE}/index.json`);
      if (res.status === 404) return void useKicadLibrary.setState({ status: 'missing' });
      if (!res.ok) throw new Error(String(res.status));
      const raw = (await res.json()) as RawIndex;
      const entries = raw.footprints.map(([name, lib, description, pads, kind, w, h, keywords]) => ({
        name: `${raw.libraries[lib]}:${name}`,
        library: raw.libraries[lib]!,
        description,
        pads: expandPads(pads),
        throughHole: kind === 't',
        w: w / 100,
        h: h / 100,
        keywords,
      }));
      useKicadLibrary.setState({ status: 'ready', entries });
    } catch {
      indexLoad = null;
      useKicadLibrary.setState({ status: 'failed' });
    }
  })();
  return indexLoad;
}

function expandPads(spec: string): string[] {
  const range = /^1-(\d+)$/.exec(spec);
  if (range) return Array.from({ length: Number(range[1]) }, (_, i) => String(i + 1));
  return spec ? spec.split(',') : [];
}

const loading = new Map<string, Promise<FootprintDef | null>>();

/** Fetches one KiCad footprint ("Library:Name") and registers it; null when it doesn't exist. */
export function loadKicadFootprint(name: string): Promise<FootprintDef | null> {
  const known = getFootprint(name);
  if (known) return Promise.resolve(known);
  let p = loading.get(name);
  if (!p) {
    const colon = name.indexOf(':');
    const url = `${BASE}/fp/${encodeURIComponent(name.slice(0, colon))}/${encodeURIComponent(name.slice(colon + 1))}.json`;
    p = fetch(url)
      .then(async (res) => {
        if (!res.ok) return null;
        const def = (await res.json()) as FootprintDef;
        if (def.name !== name) return null;
        registerFootprints([def]);
        // Boards and canvases are memoized on the document: make them rebuild with the new footprint.
        useEditor.setState({});
        return def;
      })
      .catch(() => {
        loading.delete(name);
        return null;
      });
    loading.set(name, p);
  }
  return p;
}

/** KiCad footprints a document refers to (chosen on schematic parts or placed on the board). */
export function kicadFootprintsOf(doc: ProjectDocument | null): string[] {
  const names = new Set<string>();
  if (!doc) return [];
  for (const sheet of doc.schematic.sheets) for (const c of sheet.components) if (c.properties.footprint?.includes(':')) names.add(c.properties.footprint);
  // Imported parts may name a KiCad-library footprint in their symbol.
  for (const sym of doc.library.symbols) if (sym.footprint?.includes(':') && !sym.footprint.startsWith('Imported:')) names.add(sym.footprint);
  for (const f of doc.pcb?.footprints ?? []) if (f.footprint.includes(':')) names.add(f.footprint);
  return [...names];
}

/** Keeps every KiCad footprint the open document uses loaded. Returns the unsubscribe function. */
export function watchKicadFootprints(): () => void {
  // The document is null until the project has loaded.
  const load = (doc: ProjectDocument | null) => {
    for (const name of kicadFootprintsOf(doc)) if (!getFootprint(name) && !name.startsWith('Imported:')) void loadKicadFootprint(name);
  };
  load(useEditor.getState().doc);
  return useEditor.subscribe((s, prev) => {
    if (s.doc !== prev.doc) load(s.doc);
  });
}
