import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { library } from '@circuitforge/component-library';
import { buildConnectivity, getExample, placeComponent } from '@circuitforge/schematic-engine';
import { produce } from 'immer';
import { runDrc } from '../analysis';
import { buildBoardModel } from '../board';
import { boardSizeFor, createBoard, growBoard, syncGrowingBoard, syncPcbFromSchematic } from '../edit';
import type { FootprintDef } from '../footprint-types';
import { getFootprint } from '../footprints';
import { buildPcbNetlist, canUseFootprint, effectiveFootprint, partsOffBoard } from '../nets';

const MM = 1e6;
const uno = () => getFootprint('Arduino_UNO_R3')!;
const at = (f: FootprintDef, n: string) => f.pads.find((p) => p.number === n)!.at;

describe('Arduino Uno R3 footprint', () => {
  it('has the four headers of the Uno: 2.54 mm pitch, 48.26 mm apart, D8 4.06 mm after D7', () => {
    const f = uno();
    expect(f.pads.map((p) => p.number)).toEqual(Array.from({ length: 32 }, (_, i) => String(i + 1)));
    expect(f.pads.every((p) => p.kind === 'tht' && p.drill === 1 * MM && p.size.w === 1.6 * MM)).toBe(true);
    expect(at(f, '1')).toEqual({ x: -6.35 * MM, y: -24.13 * MM }); // pad 1 from the board centre
    const dx = (a: string, b: string) => Math.abs(at(f, b).x - at(f, a).x) / MM;
    expect(dx('1', '2')).toBeCloseTo(2.54, 6);
    expect(dx('8', '9')).toBeCloseTo(5.08, 6); // VIN → A0
    expect(dx('22', '23')).toBeCloseTo(4.06, 6); // D7 → D8, off the 0.1" grid
    expect((at(f, '15').y - at(f, '14').y) / MM).toBeCloseTo(48.26, 6);
    // The board edge (68.58 × 53.34 mm) and the jacks are inside the courtyard.
    expect(f.courtyard.w).toBeGreaterThanOrEqual(75.43 * MM - 0.01 * MM);
    expect(f.courtyard.h).toBeGreaterThanOrEqual(53.84 * MM - 0.01 * MM);
  });

  it('every pin of the Uno part lands on its header pad, in the built-in and KiCad’s footprints', () => {
    const def = library.require('arduino_uno');
    const pads = Array.from({ length: 32 }, (_, i) => String(i + 1));
    for (const name of ['Arduino_UNO_R3', 'Module:Arduino_UNO_R3', 'Module:Arduino_UNO_R3_WithMountingHoles']) expect(canUseFootprint(def, name, pads), name).toBe(true);
    expect(canUseFootprint(def, 'Module:Arduino_Nano', pads)).toBe(false);
    const map = def.footprint!.pinMap!.Arduino_UNO_R3!;
    expect([map.D0, map.D7, map.D8, map.D13, map.A0, map.A5, map['5V'], map['3V3'], map.GND]).toEqual(['15', '22', '23', '28', '9', '14', '5', '4', '6']);
    expect(def.footprint!.supplyPads!.Arduino_UNO_R3).toEqual({ '7': 'GND', '29': 'GND' });
    expect(effectiveFootprint({ properties: {} } as never, def)).toBe('Arduino_UNO_R3');
  });

  /** With the converted KiCad library (pnpm footprints:kicad): the same pads as KiCad's, moved to the board centre. */
  const kicad = join(import.meta.dirname, '../../../../apps/web/public/kicad-footprints/10.0.7/fp/Module');
  it.skipIf(!existsSync(join(kicad, 'Arduino_UNO_R3.json')))('matches KiCad’s Module:Arduino_UNO_R3 pad for pad', () => {
    const k: FootprintDef = JSON.parse(readFileSync(join(kicad, 'Arduino_UNO_R3.json'), 'utf8'));
    const f = uno();
    expect(f.pads.map((p) => p.number)).toEqual(k.pads.map((p) => p.number));
    for (const p of k.pads) {
      const mine = at(f, p.number);
      expect([Math.round(mine.x - (p.at.x - 6.35 * MM)), Math.round(mine.y - (p.at.y - 24.13 * MM))], `pad ${p.number}`).toEqual([0, 0]);
      expect(f.pads.find((x) => x.number === p.number)!.drill).toBe(p.drill);
    }
  });
});

describe('Example G on a board', () => {
  it('the new board is sized for the Uno, every part lands on it, and the header pads carry the lights’ nets', () => {
    const schematic = getExample('traffic-lights')!.build(library);
    const conn = buildConnectivity(schematic, library);
    const size = boardSizeFor(schematic, conn, library, getFootprint);
    expect(size.width).toBeGreaterThanOrEqual(80 * MM);
    expect(size.height).toBeGreaterThanOrEqual(60 * MM);
    let doc = createBoard(schematic, size.width, size.height);
    const { pcb, report } = syncPcbFromSchematic(doc, conn, library, getFootprint);
    doc = { ...doc, pcb };
    expect(report.outside).toEqual([]);
    expect(partsOffBoard(doc, library, getFootprint)).toEqual([]);
    expect(pcb.footprints.find((f) => f.reference === 'U1')?.footprint).toBe('Arduino_UNO_R3');
    const u1 = schematic.schematic.sheets[0]!.components.find((c) => c.reference === 'U1')!;
    const netlist = buildPcbNetlist(doc, conn, library, getFootprint, 'VCC');
    expect(['17', '18', '19', '28'].map((pad) => netlist.padNet(u1.id, pad))).toEqual(['NORTH_RED', 'NORTH_YELLOW', 'NORTH_GREEN', 'WEST_GREEN']);
    expect(['6', '7', '29'].map((pad) => netlist.padNet(u1.id, pad))).toEqual(['GND', 'GND', 'GND']);
    const model = buildBoardModel(pcb, getFootprint, netlist.padNet);
    expect(model.missingFootprints).toEqual([]);
    expect(runDrc(model).filter((v) => v.severity === 'error' && v.code !== 'UNROUTED').map((v) => `${v.code}: ${v.message}`)).toEqual([]);
  });

  it('a small circuit keeps the 50 × 40 mm board', () => {
    const schematic = getExample('led-current')!.build(library);
    expect(boardSizeFor(schematic, buildConnectivity(schematic, library), library, getFootprint)).toEqual({ width: 50 * MM, height: 40 * MM });
  });
});

describe('a board that new parts don’t fit on', () => {
  /** The LED example on a 50 × 40 mm board, with D1 moved to `d1` (mm), then an Arduino added to the schematic. */
  function withArduino(d1?: [number, number]) {
    let doc = getExample('led-current')!.build(library);
    doc = createBoard(doc);
    doc = { ...doc, pcb: syncPcbFromSchematic(doc, buildConnectivity(doc, library), library, getFootprint).pcb };
    if (d1) {
      doc = produce(doc, (d) => {
        d.pcb!.footprints.find((f) => f.reference === 'D1')!.position = { x: d1[0] * MM, y: d1[1] * MM };
      });
    }
    const placed = doc.pcb!.footprints.map((f) => [f.reference, f.position]);
    doc = placeComponent(doc, library, doc.schematic.activeSheetId, 'arduino_uno', { x: 400, y: 0 }).doc;
    return { doc, conn: buildConnectivity(doc, library), placed };
  }

  it('an Arduino added to a schematic with a 50 × 40 mm board: the board grows right and down, and the Uno lands on it', () => {
    const { doc, conn, placed } = withArduino();
    expect(syncPcbFromSchematic(doc, conn, library, getFootprint).report.outside).toEqual(['U1']);
    const { doc: grown, pcb, report } = syncGrowingBoard(doc, conn, library, getFootprint);
    expect(report.outside).toEqual([]);
    expect(report.added).toEqual(['U1']);
    expect(report.grown).toEqual({ width: pcb.board.outline[2]!.x, height: pcb.board.outline[2]!.y });
    expect(grown.pcb!.board.outline[0]).toEqual({ x: 0, y: 0 }); // grown right and down
    // The parts already placed stay where they were.
    expect(pcb.footprints.filter((f) => f.reference !== 'U1').map((f) => [f.reference, f.position])).toEqual(placed);
  });

  it('with a part in the middle of the old board, the board grows beside it until the Uno fits', () => {
    const { doc, conn, placed } = withArduino([29, 23.5]);
    const { pcb, report } = syncGrowingBoard(doc, conn, library, getFootprint);
    expect(report.outside).toEqual([]);
    expect(pcb.footprints.filter((f) => f.reference !== 'U1').map((f) => [f.reference, f.position])).toEqual(placed);
    // No bigger than room for the Uno beside what is placed.
    expect(report.grown!.width * report.grown!.height).toBeLessThanOrEqual(130 * MM * 85 * MM);
    const netlist = buildPcbNetlist({ ...doc, pcb }, conn, library, getFootprint, 'VCC');
    expect(runDrc(buildBoardModel(pcb, getFootprint, netlist.padNet)).filter((v) => v.severity === 'error' && v.code !== 'UNROUTED')).toEqual([]);
  });

  it('a board that isn’t a rectangle doesn’t grow: the Uno stays beside it', () => {
    const { doc, conn } = withArduino();
    const notched = produce(doc, (d) => {
      d.pcb!.board.outline.splice(2, 0, { x: 50 * MM, y: 30 * MM }, { x: 40 * MM, y: 30 * MM });
    });
    const { report } = syncGrowingBoard(notched, conn, library, getFootprint);
    expect(report.outside).toEqual(['U1']);
    expect(report.grown).toBeUndefined();
  });

  it('only rectangles grow, and only when they are smaller', () => {
    const doc = createBoard(getExample('led-current')!.build(library));
    expect(growBoard(doc, 40 * MM, 30 * MM)).toBeNull();
    expect(growBoard(doc, 60 * MM, 40 * MM)!.pcb!.board.outline[2]).toEqual({ x: 60 * MM, y: 40 * MM });
  });
});
