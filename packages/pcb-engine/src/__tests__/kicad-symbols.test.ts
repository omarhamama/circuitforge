import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createEmptyDocument, StoredSymbolSchema, type StoredSymbol } from '@circuitforge/core-model';
import { library, libraryWithProjectParts } from '@circuitforge/component-library';
import { buildConnectivity, placeComponent } from '@circuitforge/schematic-engine';
import { runDrc } from '../analysis';
import { buildBoardModel } from '../board';
import { createBoard, syncPcbFromSchematic } from '../edit';
import type { FootprintDef } from '../footprint-types';
import { getFootprint, registerFootprints } from '../footprints';
import { buildPcbNetlist, canUseFootprint, matchesFootprintFilters, partsOffBoard } from '../nets';

describe('KiCad footprint filters', () => {
  it('match the footprint name without its library, with * and ? wildcards, ignoring case', () => {
    const filters = ['SOIC*3.9x4.9mm*P1.27mm*', 'DIP*W7.62mm*', 'R_?206*'];
    expect(matchesFootprintFilters(filters, 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm')).toBe(true);
    expect(matchesFootprintFilters(filters, 'Package_DIP:DIP-8_W7.62mm')).toBe(true);
    expect(matchesFootprintFilters(filters, 'Resistor_SMD:R_1206_3216Metric')).toBe(true);
    expect(matchesFootprintFilters(filters, 'Package_SO:TSSOP-8_4.4x3mm_P0.65mm')).toBe(false);
    expect(matchesFootprintFilters(['soic*'], 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm')).toBe(true);
    // A filter naming a library matches the full name; regex characters are literal.
    expect(matchesFootprintFilters(['Package_SO:SOIC-8*'], 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm')).toBe(true);
    expect(matchesFootprintFilters(['Package_DIP:SOIC-8*'], 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm')).toBe(false);
    expect(matchesFootprintFilters(['R.0805'], 'Resistor_SMD:R_0805')).toBe(false);
    expect(matchesFootprintFilters(undefined, 'anything')).toBe(true);
  });
});

/** Checks the converted symbol library itself, when it has been generated (pnpm symbols:kicad). */
const SYMBOLS = join(import.meta.dirname, '../../../../apps/web/public/kicad-symbols/10.0.7');
const FOOTPRINTS = join(import.meta.dirname, '../../../../apps/web/public/kicad-footprints/10.0.7');
const symbolFile = (name: string): StoredSymbol => {
  const colon = name.indexOf(':');
  return JSON.parse(readFileSync(join(SYMBOLS, 'sym', name.slice(0, colon), `${name.slice(colon + 1)}.json`), 'utf8'));
};

const HAS_SYMBOLS = existsSync(join(SYMBOLS, 'index.json'));
describe.skipIf(!HAS_SYMBOLS)('the converted KiCad symbol library', () => {
  // The describe body runs even when skipped: read the index only when the library is installed.
  const index = (HAS_SYMBOLS ? JSON.parse(readFileSync(join(SYMBOLS, 'index.json'), 'utf8')) : { libraries: [], symbols: [] }) as { libraries: string[]; symbols: [string, number, string, number, string, string][] };

  it('has the symbols of every family, without power and SPICE symbols', () => {
    expect(index.symbols.length).toBeGreaterThan(22_000);
    for (const lib of ['Device', 'Amplifier_Operational', 'MCU_ST_STM32F1', 'MCU_Microchip_ATmega', 'Regulator_Linear', 'Connector', 'Interface_USB', '74xx', 'Sensor']) expect(index.libraries).toContain(lib);
    expect(index.libraries).not.toContain('power');
    expect(index.libraries).not.toContain('Simulation_SPICE');
    expect(readFileSync(join(SYMBOLS, 'LICENSE.md'), 'utf8')).toMatch(/Creative Commons|CC-BY-SA/);
  });

  it('sampled symbols are valid parts that can be placed and wired', { timeout: 60_000 }, () => {
    // Every 100th symbol (about 230), so the check stays quick.
    const sample = index.symbols.filter((_, i) => i % 100 === 0).map(([name, lib]) => symbolFile(`${index.libraries[lib]}:${name}`));
    const ids = new Set<string>();
    for (const s of sample) {
      expect(StoredSymbolSchema.safeParse(s).success, s.name).toBe(true);
      expect(new Set(s.pins.map((p) => p.number)).size, s.name).toBe(s.pins.length);
      expect(s.source, s.name).toMatch(/KiCad symbol library 10\.0\.7 .*CC-BY-SA 4\.0/);
      ids.add(s.id);
    }
    expect(ids.size).toBe(sample.length);
    // Placed in rows on one sheet: every pin lands somewhere and connectivity builds.
    const project = { footprints: [], symbols: sample.slice(0, 200) };
    let doc = produce(createEmptyDocument('kicad symbols'), (d) => {
      d.library = project;
    });
    const parts = libraryWithProjectParts(library, doc.library);
    const sheet = doc.schematic.activeSheetId;
    project.symbols.forEach((s, i) => {
      doc = placeComponent(doc, parts, sheet, s.id, { x: (i % 10) * 2000, y: Math.floor(i / 10) * 2000 }).doc;
    });
    const components = doc.schematic.sheets[0]!.components;
    expect(components.length).toBe(project.symbols.length);
    expect(components.map((c) => c.pins.length)).toEqual(project.symbols.map((s) => s.pins.length));
    expect(() => buildConnectivity(doc, parts)).not.toThrow();
  });

  it.skipIf(!existsSync(join(FOOTPRINTS, 'index.json')))('an LM358 goes on the board with KiCad’s SOIC-8: two op-amps and the supply, pads by pin number', () => {
    const lm358 = symbolFile('Amplifier_Operational:LM358');
    expect(lm358.pins.map((p) => p.number).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    const soic: FootprintDef = JSON.parse(readFileSync(join(FOOTPRINTS, 'fp/Package_SO/SOIC-8_3.9x4.9mm_P1.27mm.json'), 'utf8'));
    registerFootprints([soic]);
    expect(matchesFootprintFilters(lm358.footprintFilters, soic.name)).toBe(true);

    let doc = produce(createEmptyDocument('lm358'), (d) => {
      d.library.symbols = [lm358];
    });
    const parts = libraryWithProjectParts(library, doc.library);
    const def = parts.require(lm358.id);
    expect(def.footprint?.filters).toEqual(lm358.footprintFilters);
    expect(canUseFootprint(def, soic.name, ['1', '2', '3', '4', '5', '6', '7', '8'])).toBe(true);
    // KiCad leaves the package open for the LM358: until one is chosen, it waits off the board.
    doc = placeComponent(doc, parts, doc.schematic.activeSheetId, lm358.id, { x: 0, y: 0 }).doc;
    expect(partsOffBoard(createBoard(doc), parts, getFootprint).map((p) => p.reason)).toEqual(['choose-footprint']);
    doc = produce(doc, (d) => {
      d.schematic.sheets[0]!.components[0]!.properties.footprint = soic.name;
    });
    doc = createBoard(doc);
    const conn = buildConnectivity(doc, parts);
    doc = { ...doc, pcb: syncPcbFromSchematic(doc, conn, parts, getFootprint).pcb };
    expect(doc.pcb!.footprints.map((f) => `${f.reference}:${f.footprint}`)).toEqual([`U1:${soic.name}`]);
    expect(partsOffBoard(doc, parts, getFootprint)).toEqual([]);
    const netlist = buildPcbNetlist(doc, conn, parts, getFootprint, 'VCC');
    const model = buildBoardModel(doc.pcb!, getFootprint, netlist.padNet);
    expect(model.missingFootprints).toEqual([]);
    expect(runDrc(model).filter((v) => v.severity === 'error' && v.code !== 'UNROUTED')).toEqual([]);
  });
});
