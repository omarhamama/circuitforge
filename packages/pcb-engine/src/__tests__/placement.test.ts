import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { library } from '@circuitforge/component-library';
import { buildConnectivity, getExample, placeComponent } from '@circuitforge/schematic-engine';
import { buildBoardModel } from '../board';
import { createBoard, syncPcbFromSchematic } from '../edit';
import { getFootprint } from '../footprints';
import { partsOffBoard } from '../nets';
import { createEmptyDocument, type ProjectDocument } from '@circuitforge/core-model';

function schematic(parts: [string, number, number][]): ProjectDocument {
  let doc = createEmptyDocument('test');
  for (const [type, x, y] of parts) doc = placeComponent(doc, library, doc.schematic.activeSheetId, type, { x, y }).doc;
  return doc;
}

const sync = (doc: ProjectDocument) => {
  const base = createBoard(doc);
  const { pcb, report } = syncPcbFromSchematic(base, buildConnectivity(base, library), library, getFootprint);
  return { doc: { ...base, pcb }, report };
};

const boxes = (doc: ProjectDocument) => buildBoardModel(doc.pcb!, getFootprint, () => '').footprints.map((f) => ({ ref: f.fp.reference, ...f.courtyardBox }));
const overlap = (a: { minX: number; minY: number; maxX: number; maxY: number }, b: typeof a) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

describe('placing footprints from the schematic', () => {
  it('parts added after the first layout go into free space on the board, not off it', () => {
    let doc: ProjectDocument = sync(getExample('led-current')!.build(library)).doc;
    // Two more resistors and a capacitor are added to the schematic after the first layout.
    for (const [type, x] of [['resistor', 300], ['resistor', 400], ['capacitor', 500]] as const) doc = placeComponent(doc, library, doc.schematic.activeSheetId, type, { x, y: 300 }).doc;
    const { doc: after, report } = sync(doc);
    expect(report.added.sort()).toEqual(['C1', 'R2', 'R3']);
    expect(report.outside).toEqual([]);
    const all = boxes(after);
    const board = after.pcb!.board.outline;
    const [minX, maxX] = [Math.min(...board.map((p) => p.x)), Math.max(...board.map((p) => p.x))];
    const [minY, maxY] = [Math.min(...board.map((p) => p.y)), Math.max(...board.map((p) => p.y))];
    for (const b of all) {
      expect(b.minX, b.ref).toBeGreaterThanOrEqual(minX);
      expect(b.maxX, b.ref).toBeLessThanOrEqual(maxX);
      expect(b.minY, b.ref).toBeGreaterThanOrEqual(minY);
      expect(b.maxY, b.ref).toBeLessThanOrEqual(maxY);
    }
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlap(all[i]!, all[j]!), `${all[i]!.ref}/${all[j]!.ref}`).toBe(false);
  });

  it('what does not fit is put beside the board and reported', () => {
    let doc = schematic(Array.from({ length: 60 }, (_, i): [string, number, number] => ['connector_1x04', (i % 10) * 60, Math.floor(i / 10) * 60]));
    doc = createBoard(doc);
    doc = produce(doc, (d) => {
      d.pcb!.board.outline = d.pcb!.board.outline.map((p) => ({ x: p.x > 0 ? 30_000_000 : 0, y: p.y > 0 ? 30_000_000 : 0 }));
    });
    const { report } = sync(doc);
    expect(report.added).toHaveLength(60);
    expect(report.outside.length).toBeGreaterThan(0);
    expect(report.outside.length).toBeLessThan(60);
  });
});

describe('parts that are not on the board', () => {
  it('ideal sources are optional, the battery is a connector, ideal indicators have no package', () => {
    let doc = schematic([
      ['dc_voltage_source', 0, 0],
      ['battery', 100, 0],
      ['logic_indicator', 200, 0],
      ['resistor', 300, 0],
      ['ground', 0, 100],
    ]);
    const before = partsOffBoard(doc, library, getFootprint);
    expect(before.map((p) => `${p.reference}:${p.reason}`).sort()).toEqual(['BT1:not-synced', 'L1:no-footprint', 'R1:not-synced', 'V1:optional']);
    doc = sync(doc).doc;
    expect(doc.pcb!.footprints.map((f) => `${f.reference}:${f.footprint}`).sort()).toEqual(['BT1:TerminalBlock_1x02_P5.08mm', 'R1:R_0805_2012Metric']);
    expect(partsOffBoard(doc, library, getFootprint).map((p) => `${p.reference}:${p.reason}`).sort()).toEqual(['L1:no-footprint', 'V1:optional']);
    // Choosing a connector for V1 puts it on the board.
    doc = produce(doc, (d) => {
      d.schematic.sheets[0]!.components.find((c) => c.reference === 'V1')!.properties.footprint = 'TerminalBlock_1x02_P5.08mm';
    });
    doc = sync(doc).doc;
    expect(doc.pcb!.footprints.map((f) => f.reference).sort()).toEqual(['BT1', 'R1', 'V1']);
    expect(partsOffBoard(doc, library, getFootprint).map((p) => p.reference)).toEqual(['L1']);
  });
});
