import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATEGORY_LABELS, IMPORTED_MODEL_SOURCE, library } from '@circuitforge/component-library';
import { PCB_EXAMPLES } from '@circuitforge/pcb-engine';
import { EXAMPLES } from '@circuitforge/schematic-engine';
import { ar } from './messages/ar';
import { en } from './messages/en';
import { fr } from './messages/fr';

/**
 * The `library` messages against the packages: every category, component,
 * parameter, enum option and example has an entry in every language, and the
 * English entries are exactly the packages' text (so English output is
 * unchanged, and a new component can't ship without translations).
 */

interface ComponentEntry {
  name: string;
  description: string;
  simulationModel?: string;
  logicModel?: string;
  params?: Record<string, { label: string; description?: string }>;
  options?: Record<string, Record<string, string>>;
}
interface LibraryEntries {
  categories: Record<string, string>;
  components: Record<string, ComponentEntry>;
  examples: Record<string, { name: string; description: string; expected?: string }>;
}

const LOCALES = [
  ['en', en.library],
  ['fr', fr.library],
  ['ar', ar.library],
] as unknown as [string, LibraryEntries][];
const EN = en.library as unknown as LibraryEntries;

/** The templates /api/v1/templates lists besides the examples (read from the route). */
function routeTemplates(): { id: string; name: string; description: string }[] {
  const source = readFileSync(join(__dirname, '../app/api/v1/templates/route.ts'), 'utf8');
  return [...source.matchAll(/\{ id: '([^']+)', name: '([^']+)', description: '([^']+)'/g)].map((m) => ({ id: m[1]!, name: m[2]!, description: m[3]! }));
}

const examples = [...EXAMPLES, ...PCB_EXAMPLES];

describe('English library messages are the packages’ text', () => {
  it('categories', () => {
    expect(EN.categories).toEqual(CATEGORY_LABELS);
  });

  it.each(library.all().map((d) => [d.id, d] as const))('%s', (_, def) => {
    const entry = EN.components[def.id];
    expect(entry, def.id).toBeDefined();
    expect(entry!.name).toBe(def.name);
    expect(entry!.description).toBe(def.description);
    expect(entry!.simulationModel).toBe(def.simulation?.description);
    expect(entry!.logicModel).toBe(def.digital?.description);
    const params = Object.fromEntries(def.parameters.map((p) => [p.key, p.description === undefined ? { label: p.label } : { label: p.label, description: p.description }]));
    expect(entry!.params ?? {}).toEqual(params);
    const options = Object.fromEntries(def.parameters.filter((p) => p.kind === 'enum' && p.options?.length).map((p) => [p.key, Object.fromEntries(p.options!.map((o) => [o.value, o.label]))]));
    expect(entry!.options ?? {}).toEqual(options);
  });

  it('model source notes: every one the library uses, and nothing else', () => {
    // Plus the note imported parts carry (they join the library at run time).
    const used = [...new Set([...library.all().map((d) => d.metadata.modelSource), IMPORTED_MODEL_SOURCE])].sort();
    expect(Object.keys(en.library.modelSources).sort()).toEqual(used);
    for (const [k, v] of Object.entries(en.library.modelSources)) expect(v).toBe(k);
  });

  it('no entry for a component that no longer exists', () => {
    expect(Object.keys(EN.components).sort()).toEqual(library.all().map((d) => d.id).sort());
  });

  it('examples and templates', () => {
    const templates = routeTemplates();
    expect(templates.map((t) => t.id)).toContain('blank');
    for (const t of templates) expect(EN.examples[t.id], t.id).toEqual({ name: t.name, description: t.description });
    for (const e of examples) expect(EN.examples[e.id], e.id).toEqual({ name: e.name, description: e.description, expected: e.expected });
    expect(Object.keys(EN.examples).sort()).toEqual([...templates.map((t) => t.id), ...examples.map((e) => e.id)].sort());
  });
});

describe.each(LOCALES)('%s has every library entry', (_, messages) => {
  it('categories', () => {
    for (const category of Object.keys(CATEGORY_LABELS)) expect(messages.categories[category], category).toBeTruthy();
  });

  it('components, parameters and options', () => {
    for (const def of library.all()) {
      const entry = messages.components[def.id];
      expect(entry?.name, def.id).toBeTruthy();
      expect(entry?.description, def.id).toBeTruthy();
      if (def.simulation) expect(entry?.simulationModel, `${def.id} simulationModel`).toBeTruthy();
      if (def.digital) expect(entry?.logicModel, `${def.id} logicModel`).toBeTruthy();
      for (const p of def.parameters) {
        expect(entry?.params?.[p.key]?.label, `${def.id}.${p.key}`).toBeTruthy();
        if (p.description) expect(entry?.params?.[p.key]?.description, `${def.id}.${p.key} description`).toBeTruthy();
        if (p.kind === 'enum') for (const o of p.options ?? []) expect(entry?.options?.[p.key]?.[o.value], `${def.id}.${p.key}=${o.value}`).toBeTruthy();
      }
    }
  });

  it('examples', () => {
    for (const id of [...routeTemplates().map((t) => t.id), ...examples.map((e) => e.id)]) {
      expect(messages.examples[id]?.name, id).toBeTruthy();
      expect(messages.examples[id]?.description, id).toBeTruthy();
    }
    for (const e of examples) expect(messages.examples[e.id]?.expected, e.id).toBeTruthy();
  });
});
