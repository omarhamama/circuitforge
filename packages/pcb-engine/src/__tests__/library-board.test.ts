import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createEmptyDocument, type ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { addWirePath, buildConnectivity, placeComponent } from '@circuitforge/schematic-engine';
import { runDrc } from '../analysis';
import { buildBoardModel } from '../board';
import { createBoard, syncPcbFromSchematic } from '../edit';
import { getFootprint } from '../footprints';
import { buildPcbNetlist, partsOffBoard } from '../nets';
import { buildScene3D } from '../scene3d';

/**
 * Every part of the library that has a footprint — once with each of its
 * footprints — placed from one schematic onto one board: all of them land on
 * the board without overlapping, the board passes DRC apart from the
 * connections left to route, and every footprint has a 3D body.
 */
function everyPartSchematic(): { doc: ProjectDocument; expected: string[] } {
  let doc = createEmptyDocument('every part');
  const expected: string[] = [];
  let i = 0;
  for (const def of library.all()) {
    if (!def.footprint) continue;
    for (const name of [def.footprint.default, ...def.footprint.alternatives]) {
      const placed = placeComponent(doc, library, doc.schematic.activeSheetId, def.id, { x: (i % 12) * 200, y: Math.floor(i / 12) * 200 }, { properties: { footprint: name } });
      doc = placed.doc;
      const ref = doc.schematic.sheets[0]!.components.at(-1)!.reference;
      expected.push(`${ref}:${name}`);
      i++;
    }
  }
  return { doc, expected };
}

describe('every library part on a board', () => {
  const { doc: schematic, expected } = everyPartSchematic();
  let doc = createBoard(schematic);
  doc = produce(doc, (d) => {
    // Room for everything: 250 × 250 mm.
    d.pcb!.board.outline = [
      { x: 0, y: 0 },
      { x: 250_000_000, y: 0 },
      { x: 250_000_000, y: 250_000_000 },
      { x: 0, y: 250_000_000 },
    ];
  });
  const { pcb, report } = syncPcbFromSchematic(doc, buildConnectivity(doc, library), library, getFootprint);
  doc = { ...doc, pcb };
  const netlist = buildPcbNetlist(doc, buildConnectivity(doc, library), library, getFootprint, pcb.settings.logicSupplyNet);
  const model = buildBoardModel(pcb, getFootprint, netlist.padNet);

  it('places a footprint for every part and footprint choice, all inside the board', () => {
    expect(report.missing).toEqual([]);
    expect(report.outside).toEqual([]);
    expect(pcb.footprints.map((f) => `${f.reference}:${f.footprint}`).sort()).toEqual([...expected].sort());
    expect(partsOffBoard(doc, library, getFootprint)).toEqual([]);
  });

  it('passes DRC except for the connections left to route', () => {
    const errors = runDrc(model).filter((v) => v.severity === 'error' && v.code !== 'UNROUTED');
    expect(errors.map((v) => `${v.code}: ${v.message}`)).toEqual([]);
  });

  it('every footprint has a 3D body', () => {
    const scene = buildScene3D(model);
    expect(scene.missingFootprints).toEqual([]);
    expect(scene.withoutBody).toEqual([]);
  });
});

describe('LEDs on a new board', () => {
  it('go on as the 5 mm through-hole LED, the cathode on the square pad 1; the 0805 stays a choice', () => {
    const sheet = (d: ProjectDocument) => d.schematic.activeSheetId;
    let doc = createEmptyDocument('led');
    doc = placeComponent(doc, library, sheet(doc), 'led', { x: 0, y: 0 }).doc;
    doc = placeComponent(doc, library, sheet(doc), 'resistor', { x: 0, y: 100 }).doc;
    doc = placeComponent(doc, library, sheet(doc), 'led', { x: 200, y: 0 }, { properties: { footprint: 'LED_0805_2012Metric' } }).doc;
    const [d1, r1] = doc.schematic.sheets[0]!.components;
    const cathode = d1!.pins.find((p) => p.name === 'K')!.position;
    doc = addWirePath(doc, sheet(doc), [cathode, { x: cathode.x, y: r1!.pins[0]!.position.y }, r1!.pins[0]!.position]).doc;
    doc = createBoard(doc);
    const conn = buildConnectivity(doc, library);
    doc = { ...doc, pcb: syncPcbFromSchematic(doc, conn, library, getFootprint).pcb };
    expect(doc.pcb!.footprints.map((f) => `${f.reference}:${f.footprint}`).sort()).toEqual(['D1:LED_D5.0mm', 'D2:LED_0805_2012Metric', 'R1:R_0805_2012Metric']);
    const netlist = buildPcbNetlist(doc, conn, library, getFootprint, 'VCC');
    expect(getFootprint('LED_D5.0mm')!.pads.find((p) => p.number === '1')!.shape).toBe('rect');
    expect(netlist.padNet(d1!.id, '1')).toBe(netlist.padNet(r1!.id, '1'));
    expect(netlist.padNet(d1!.id, '2')).not.toBe(netlist.padNet(r1!.id, '1'));
  });
});
