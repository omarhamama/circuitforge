import { describe, expect, it } from 'vitest';
import { migrateDocument } from '@circuitforge/core-model';
import {
  cleanupWires,
  copySelection,
  deleteSelection,
  duplicateSelection,
  emptySelection,
  pasteClipboard,
  transformSelection,
  updateComponent,
} from '../operations';
import { buildConnectivity } from '../connectivity';
import { EXAMPLES } from '../examples';
import { TestCircuit, library } from './helpers';

const sel = (patch: Partial<ReturnType<typeof emptySelection>>) => ({ ...emptySelection(), ...patch });

describe('editing operations', () => {
  it('assigns the lowest free reference', () => {
    const c = new TestCircuit();
    const r1 = c.part('resistor', 0, 0);
    c.part('resistor', 100, 0);
    c.doc = deleteSelection(c.doc, c.sheetId, sel({ components: [r1] }));
    c.part('resistor', 200, 0);
    expect(c.sheet.components.map((x) => x.reference).sort()).toEqual(['R1', 'R2']);
  });

  it('rotating four times and mirroring twice are identities', () => {
    const c = new TestCircuit();
    const id = c.part('npn', 50, 50);
    const before = c.ref('Q1').pins;
    let doc = c.doc;
    for (let i = 0; i < 4; i++) doc = transformSelection(doc, library, c.sheetId, sel({ components: [id] }), { type: 'rotate', center: { x: 50, y: 50 }, degrees: 90 });
    expect(doc.schematic.sheets[0]!.components[0]!.pins).toEqual(before);
    for (let i = 0; i < 2; i++) doc = transformSelection(doc, library, c.sheetId, sel({ components: [id] }), { type: 'mirror', centerX: 50 });
    expect(doc.schematic.sheets[0]!.components[0]!.pins).toEqual(before);
  });

  it('mirroring a rotated part reflects its pins about the axis', () => {
    const c = new TestCircuit();
    const id = c.part('diode', 0, 0, 90); // A at (0,-30), K at (0,30)
    c.doc = transformSelection(c.doc, library, c.sheetId, sel({ components: [id] }), { type: 'mirror', centerX: 100 });
    const d = c.ref('D1');
    expect(d.pins.map((p) => p.position)).toEqual([
      { x: 200, y: -30 },
      { x: 200, y: 30 },
    ]);
  });

  it('duplicates with new ids and references, preserving internal wiring', () => {
    const c = new TestCircuit();
    const r1 = c.part('resistor', 0, 0);
    const r2 = c.part('resistor', 100, 0);
    const [w] = c.wire([30, 0], [70, 0]);
    const result = duplicateSelection(c.doc, library, c.sheetId, sel({ components: [r1, r2], wires: [w!] }), { x: 0, y: 100 }, 10);
    c.doc = result.doc;
    expect(c.sheet.components.map((x) => x.reference).sort()).toEqual(['R1', 'R2', 'R3', 'R4']);
    expect(result.selection.components).toHaveLength(2);
    expect(result.selection.components).not.toContain(r1);
    expect(c.net('R3.2')).toBe(c.net('R4.1'));
    expect(c.net('R3.2')).not.toBe(c.net('R1.2'));
  });

  it('copy and paste places the payload at the target point', () => {
    const c = new TestCircuit();
    const r1 = c.part('resistor', 0, 0);
    const payload = copySelection(c.sheet, library, sel({ components: [r1] }), 10)!;
    c.doc = pasteClipboard(c.doc, library, c.sheetId, payload, { x: payload.origin.x + 300, y: payload.origin.y }).doc;
    expect(c.ref('R2').position).toEqual({ x: 300, y: 0 });
  });

  it('merges collinear segments without changing connectivity', () => {
    const c = new TestCircuit();
    c.part('resistor', 0, 0);
    c.part('resistor', 200, 0);
    c.wire([30, 0], [100, 0]);
    c.wire([100, 0], [170, 0]);
    expect(c.sheet.wires).toHaveLength(1);
    expect(c.sheet.wires[0]).toMatchObject({ start: { x: 30, y: 0 }, end: { x: 170, y: 0 } });
    expect(c.net('R1.2')).toBe(c.net('R2.1'));
  });

  it('does not merge at a T junction', () => {
    const c = new TestCircuit();
    c.wire([100, 0], [100, 50]);
    c.wire([0, 0], [100, 0]);
    c.wire([100, 0], [200, 0]);
    c.doc = cleanupWires(c.doc, c.sheetId);
    expect(c.sheet.wires).toHaveLength(3);
    expect(new Set(c.sheet.wires.map((w) => c.connectivity().wireNet.get(w.id))).size).toBe(1);
  });

  it('editing a parameter updates the display value', () => {
    const c = new TestCircuit();
    const id = c.part('resistor', 0, 0);
    c.doc = updateComponent(c.doc, library, id, { properties: { resistance: '4k7' } });
    expect(c.ref('R1').value).toBe('4k7Ω');
  });

  it('save/load round-trips every example with identical connectivity', () => {
    for (const example of EXAMPLES) {
      const doc = example.build(library);
      const reloaded = migrateDocument(JSON.parse(JSON.stringify(doc)));
      expect(reloaded).toEqual(doc);
      const a = buildConnectivity(doc, library).nets.map((n) => [n.name, n.pins.map((p) => p.pinId)]);
      const b = buildConnectivity(reloaded, library).nets.map((n) => [n.name, n.pins.map((p) => p.pinId)]);
      expect(b).toEqual(a);
    }
  });
});
