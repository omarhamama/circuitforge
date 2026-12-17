import { CURRENT_SCHEMA_VERSION } from './document';
import { describe, expect, it } from 'vitest';
import { createEmptyDocument } from './factory';
import { defaultFirmware } from './firmware';
import { createPcbDocument } from './pcb';
import { DocumentMigrationError, migrateDocument } from './migrations';

describe('migrateDocument', () => {
  it('accepts a current empty document and round-trips through JSON', () => {
    const doc = createEmptyDocument('Test');
    expect(migrateDocument(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });

  it('upgrades v0 polyline wires into orthogonal segments', () => {
    const v0 = {
      schemaVersion: 0,
      name: 'Legacy',
      sheets: [
        {
          id: 'sheet_a',
          name: 'Main',
          components: [],
          wires: [{ id: 'w1', points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 30 }] }],
        },
      ],
    };
    const doc = migrateDocument(v0);
    expect(doc.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(doc.meta.name).toBe('Legacy');
    expect(doc.schematic.activeSheetId).toBe('sheet_a');
    expect(doc.schematic.sheets[0]!.wires).toEqual([
      { id: 'w1_s0', start: { x: 0, y: 0 }, end: { x: 50, y: 0 } },
      { id: 'w1_s1', start: { x: 50, y: 0 }, end: { x: 50, y: 30 } },
    ]);
  });

  it('upgrades v1 documents by adding digital simulation settings', () => {
    const current = createEmptyDocument('Old');
    const { digital: _digital, ...v1Simulation } = current.simulation;
    const v1 = { ...current, schemaVersion: 1, simulation: v1Simulation };
    const doc = migrateDocument(JSON.parse(JSON.stringify(v1)));
    expect(doc.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(doc.simulation.digital).toEqual({ stopTime: '4', liveSpeed: '1', vdd: '5', outputResistance: '50', edgeTime: '5n' });
    expect(doc.simulation.tran).toEqual(current.simulation.tran);
  });

  it('accepts a PCB layout and rejects malformed ones', () => {
    const doc = { ...createEmptyDocument('Board'), pcb: createPcbDocument() };
    expect(migrateDocument(JSON.parse(JSON.stringify(doc))).pcb?.rules.clearance).toBe(200_000);
    const bad = JSON.parse(JSON.stringify(doc));
    bad.pcb.tracks.push({ id: 't1', layer: 'In1.Cu', start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, width: 100, net: '' });
    expect(() => migrateDocument(bad)).toThrow(DocumentMigrationError);
  });

  it('upgrades v3 documents with an empty firmware list', () => {
    const { firmware: _firmware, ...v3 } = { ...createEmptyDocument('Board'), schemaVersion: 3 };
    const doc = migrateDocument(JSON.parse(JSON.stringify(v3)));
    expect(doc.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(doc.firmware).toEqual([]);
  });

  it('accepts firmware sources and rejects inconsistent ones', () => {
    const doc = { ...createEmptyDocument('MCU'), firmware: [defaultFirmware('c1')] };
    expect(migrateDocument(JSON.parse(JSON.stringify(doc))).firmware[0]!.mainFile).toBe('sketch.ino');
    const missingMain = { ...doc, firmware: [{ ...defaultFirmware('c1'), mainFile: 'other.ino' }] };
    expect(() => migrateDocument(JSON.parse(JSON.stringify(missingMain)))).toThrow(/inconsistent/);
    const twice = { ...doc, firmware: [defaultFirmware('c1'), defaultFirmware('c1')] };
    expect(() => migrateDocument(JSON.parse(JSON.stringify(twice)))).toThrow(/inconsistent/);
    const badName = { ...doc, firmware: [{ ...defaultFirmware('c1'), files: [{ name: '../x.c', content: '' }] }] };
    expect(() => migrateDocument(JSON.parse(JSON.stringify(badName)))).toThrow(/validation/);
  });

  it('rejects newer schema versions, foreign formats and garbage', () => {
    expect(() => migrateDocument({ ...createEmptyDocument(), schemaVersion: 99 })).toThrow(/newer/);
    expect(() => migrateDocument({ format: 'proteus', schemaVersion: 1 })).toThrow(/format/);
    expect(() => migrateDocument('nope')).toThrow(DocumentMigrationError);
    expect(() => migrateDocument([])).toThrow(DocumentMigrationError);
  });

  it('rejects invalid content with readable issues', () => {
    const doc = createEmptyDocument() as unknown as { schematic: { sheets: { components: unknown[] }[] } };
    doc.schematic.sheets[0]!.components.push({ id: 'c1', reference: '1 bad ref', type: 'resistor' });
    try {
      migrateDocument(doc);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(DocumentMigrationError);
      expect((err as DocumentMigrationError).issues.join('\n')).toMatch(/reference/);
    }
  });

  it('rejects duplicate ids', () => {
    const doc = createEmptyDocument();
    const sheet = doc.schematic.sheets[0]!;
    sheet.wires.push({ id: 'dup', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } });
    sheet.junctions.push({ id: 'dup', position: { x: 0, y: 0 } });
    expect(() => migrateDocument(doc)).toThrow(/inconsistent/);
  });
});

describe('v4 → v5', () => {
  it('adds an empty project library to v4 documents', () => {
    const v4 = { ...JSON.parse(JSON.stringify(createEmptyDocument('v4'))), schemaVersion: 4 };
    delete v4.library;
    const doc = migrateDocument(v4);
    expect(doc.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(doc.library).toEqual({ footprints: [], symbols: [] });
  });

  it('rejects an imported part whose data is out of bounds', () => {
    const bad = JSON.parse(JSON.stringify(createEmptyDocument('bad')));
    bad.library.symbols.push({ id: 'imported:x:zzzz', name: 'x', description: '', keywords: [], referencePrefix: 'U', pins: [], primitives: [], referencePosition: { x: 0, y: 0 }, valuePosition: { x: 0, y: 0 }, footprint: null, datasheet: 'javascript:alert(1)', source: '' });
    expect(() => migrateDocument(bad)).toThrow(/failed validation/);
  });
});

describe('v5 → v6', () => {
  /** A v5 document with two LEDs relying on the default footprint (D1 on the board, D2 not) and one with a chosen footprint. */
  function v5(withBoard = true): Record<string, any> {
    const doc = JSON.parse(JSON.stringify(createEmptyDocument('v5')));
    doc.schemaVersion = 5;
    const led = (id: string, reference: string, properties: Record<string, string>) => ({ id, reference, type: 'led', value: 'Red', position: { x: 0, y: 0 }, rotation: 0, mirror: false, properties, pins: [] });
    doc.schematic.sheets[0].components.push(led('d1', 'D1', { color: 'red' }), led('d2', 'D2', { color: 'red' }), led('d3', 'D3', { footprint: 'LED_SMD:LED_1206_3216Metric' }));
    const placed = (id: string, componentId: string, reference: string, footprint: string) => ({ id, componentId, reference, footprint, position: { x: 0, y: 0 }, rotation: 0, side: 'front', locked: false });
    doc.pcb = withBoard ? { ...JSON.parse(JSON.stringify(createPcbDocument())), footprints: [placed('f1', 'd1', 'D1', 'LED_0805_2012Metric'), placed('f3', 'd3', 'D3', 'LED_SMD:LED_1206_3216Metric')] } : null;
    return doc;
  }
  const props = (doc: { schematic: { sheets: { components: { reference: string; properties: object }[] }[] } }) => Object.fromEntries(doc.schematic.sheets[0]!.components.map((c) => [c.reference, c.properties]));

  it('an LED on the board keeps the footprint it was placed with; others take the new default', () => {
    const raw = v5();
    const doc = migrateDocument(raw);
    expect(doc.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(props(doc)).toEqual({ D1: { color: 'red', footprint: 'LED_0805_2012Metric' }, D2: { color: 'red' }, D3: { footprint: 'LED_SMD:LED_1206_3216Metric' } });
    // The input is not modified.
    expect(raw.schematic.sheets[0].components[0].properties).toEqual({ color: 'red' });
  });

  it('documents without a board keep their parts as they are', () => {
    expect(props(migrateDocument(v5(false)))).toEqual({ D1: { color: 'red' }, D2: { color: 'red' }, D3: { footprint: 'LED_SMD:LED_1206_3216Metric' } });
  });

  it('malformed input is reported by validation, not a crash', () => {
    const bad = v5();
    bad.pcb.footprints.push(null, 3, { componentId: 1 });
    bad.schematic.sheets.push(null, { components: [null, { type: 'led' }] });
    expect(() => migrateDocument(bad)).toThrow(DocumentMigrationError);
    expect(() => migrateDocument({ ...v5(), pcb: 'x', schematic: 7 })).toThrow(DocumentMigrationError);
  });
});
