import { createEmptyDocument, mm, rectangleOutline, type Point, type ProjectDocument, type Rotation } from '@circuitforge/core-model';
import type { ComponentLibrary } from '@circuitforge/component-library';
import { addWirePath, buildConnectivity, placeComponent, type ExampleProject } from '@circuitforge/schematic-engine';
import { produce } from 'immer';
import { buildBoardModel } from './board';
import { addBoardText, addMountingHole, addTrackPath, createBoard, syncPcbFromSchematic } from './edit';
import { getFootprint } from './footprints';
import { buildPcbNetlist } from './nets';

/**
 * Example E — a routed LED board: power connector, 330 Ω resistor and LED
 * on a 30 × 20 mm two-layer board, built through the same operations the
 * editor uses and routed between the real pad centres.
 */
function buildLedPcb(library: ComponentLibrary): ProjectDocument {
  let doc = createEmptyDocument('Example E — LED PCB', 'A power connector, resistor and LED, placed and routed on a 30 × 20 mm board.');
  const sheet = doc.schematic.activeSheetId;
  const part = (type: string, x: number, y: number, rotation: Rotation = 0, properties: Record<string, string> = {}) => {
    doc = placeComponent(doc, library, sheet, type, { x, y }, { rotation, properties }).doc;
  };
  const wire = (...pts: [number, number][]) => {
    doc = addWirePath(doc, sheet, pts.map(([x, y]): Point => ({ x, y }))).doc;
  };
  // Schematic: V1 (simulation only) in parallel with the J1 power input.
  part('dc_voltage_source', -100, 0, 0, { voltage: '5' }); // + (-100,-30), − (-100,30)
  part('connector_1x02', -20, 0); // 1 (-50,0), 2 (-50,10)
  part('resistor', 60, -50, 0, { resistance: '330' }); // (30,-50) (90,-50)
  part('led', 130, -20, 90, { color: 'red', footprint: 'LED_0805_2012Metric' }); // A (130,-50), K (130,10); placed as an 0805 on this board
  part('power_port', -60, -50, 0, { net: 'VCC' });
  part('ground', -100, 50);
  wire([-100, -30], [-100, -50], [-60, -50]);
  wire([-60, -50], [-60, 0], [-50, 0]);
  wire([-60, -50], [30, -50]);
  wire([90, -50], [130, -50]);
  wire([-100, 30], [-100, 50], [130, 50], [130, 10]);
  wire([-50, 10], [-70, 10], [-70, 50]);

  // Board: create, sync footprints, then place them.
  doc = createBoard(doc, mm(30), mm(20));
  doc = { ...doc, pcb: syncPcbFromSchematic(doc, buildConnectivity(doc, library), library, getFootprint).pcb };
  const place: Record<string, [number, number, number]> = { J1: [5, 10, 0], R1: [15, 6, 0], D1: [24, 10, 90] };
  doc = produce(doc, (d) => {
    d.pcb!.board.outline = rectangleOutline(mm(30), mm(20));
    for (const f of d.pcb!.footprints) {
      const p = place[f.reference];
      if (p) {
        f.position = { x: mm(p[0]), y: mm(p[1]) };
        f.rotation = p[2];
      }
    }
  });

  const conn = buildConnectivity(doc, library);
  const netlist = buildPcbNetlist(doc, conn, library, getFootprint, doc.pcb!.settings.logicSupplyNet);
  const model = buildBoardModel(doc.pcb!, getFootprint, netlist.padNet);
  const pad = (ref: string, n: string) => {
    const p = model.pads.find((x) => x.reference === ref && x.number === n);
    if (!p) throw new Error(`Example E: no pad ${ref}.${n}`);
    return { center: p.center, net: p.net };
  };
  const w = mm(0.4);
  const j1 = pad('J1', '1');
  const j2 = pad('J1', '2');
  const r1 = pad('R1', '1');
  const r2 = pad('R1', '2');
  const anode = pad('D1', '2');
  const cathode = pad('D1', '1');
  doc = addTrackPath(doc, [j1.center, { x: j1.center.x, y: r1.center.y }, r1.center], 'F.Cu', w, j1.net).doc;
  doc = addTrackPath(doc, [r2.center, { x: anode.center.x, y: r2.center.y }, anode.center], 'F.Cu', w, r2.net).doc;
  doc = addTrackPath(doc, [j2.center, { x: j2.center.x, y: mm(15.5) }, { x: cathode.center.x, y: mm(15.5) }, cathode.center], 'F.Cu', w, j2.net).doc;
  doc = addBoardText(doc, 'LED board', { x: mm(2), y: mm(18.2) }).doc;
  doc = addMountingHole(doc, { x: mm(27), y: mm(3.5) }).doc;
  doc = addMountingHole(doc, { x: mm(27), y: mm(16.5) }).doc;
  return doc;
}

export const PCB_EXAMPLES: ExampleProject[] = [
  {
    id: 'led-pcb',
    name: 'Example E — LED PCB',
    description: 'J1 power input, R1 330 Ω and D1 LED placed and routed on a 30 × 20 mm two-layer board. Open the PCB tab and run DRC.',
    expected: 'DRC: 0 errors, 0 unrouted connections; the schematic simulates with V1 (≈ 9 mA LED current)',
    build: buildLedPcb,
  },
];
