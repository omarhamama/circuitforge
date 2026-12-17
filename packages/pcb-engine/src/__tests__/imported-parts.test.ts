import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createEmptyDocument, StoredFootprintSchema } from '@circuitforge/core-model';
import { convertKicadSymbolLibrary, library, libraryWithProjectParts } from '@circuitforge/component-library';
import { addWirePath, buildCircuitIR, buildConnectivity, placeComponent } from '@circuitforge/schematic-engine';
import { runDrc } from '../analysis';
import { buildBoardModel } from '../board';
import { createBoard, syncPcbFromSchematic } from '../edit';
import { getFootprint, registerFootprints } from '../footprints';
import { convertKicadFootprint } from '../kicad';
import { buildPcbNetlist, canUseFootprint, partsOffBoard } from '../nets';
import type { FootprintDef } from '../footprint-types';

const SYMBOL = `(kicad_symbol_lib (version 20241209)
  (symbol "Conn_Test" (property "Reference" "J" (at 0 5 0)) (property "Value" "Conn_Test" (at 0 -5 0)) (property "Footprint" "MyLib:Conn_Test_FP" (at 0 0 0))
    (symbol "Conn_Test_1_1" (rectangle (start -2.54 2.54) (end 2.54 -2.54) (fill (type background)))
      (pin passive line (at -5.08 0 0) (length 2.54) (name "A") (number "1"))
      (pin passive line (at 5.08 0 180) (length 2.54) (name "B") (number "2")))))`;
const FOOTPRINT = `(footprint "Conn_Test_FP" (layer "F.Cu") (attr through_hole)
  (fp_rect (start -3 -2) (end 3 2) (stroke (width 0.05)) (fill no) (layer "F.CrtYd"))
  (pad "1" thru_hole circle (at -1.27 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at 1.27 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask")))`;

describe('imported parts and footprints on a board', () => {
  const sym = convertKicadSymbolLibrary(SYMBOL, 'conn.kicad_sym').symbols[0]!;
  const fp = StoredFootprintSchema.parse(convertKicadFootprint(FOOTPRINT, { library: 'Imported', version: '', source: 'Imported from Conn_Test_FP.kicad_mod' }).def);

  it('the imported part uses the imported footprint, pins mapped by number, and joins the board', () => {
    expect(fp.name).toBe('Imported:Conn_Test_FP');
    expect(fp.source).toMatch(/^Imported from Conn_Test_FP\.kicad_mod/);
    // The import links the symbol's "MyLib:Conn_Test_FP" to the imported footprint of the same name.
    let doc = produce(createEmptyDocument('imported'), (d) => {
      d.library.footprints = [fp];
      d.library.symbols = [{ ...sym, footprint: 'Imported:Conn_Test_FP' }];
    });
    registerFootprints(doc.library.footprints as FootprintDef[]);
    const parts = libraryWithProjectParts(library, doc.library);
    const def = parts.require(sym.id);
    expect(canUseFootprint(def, 'Imported:Conn_Test_FP', ['1', '2'])).toBe(true);
    const sheet = doc.schematic.activeSheetId;
    doc = placeComponent(doc, parts, sheet, sym.id, { x: 0, y: 0 }).doc;
    doc = placeComponent(doc, parts, sheet, 'resistor', { x: 0, y: 60 }).doc;
    const j1 = doc.schematic.sheets[0]!.components[0]!;
    const r1 = doc.schematic.sheets[0]!.components[1]!;
    doc = addWirePath(doc, sheet, [j1.pins[0]!.position, { x: j1.pins[0]!.position.x, y: r1.pins[0]!.position.y }, r1.pins[0]!.position]).doc;
    doc = createBoard(doc);
    const conn = buildConnectivity(doc, parts);
    doc = { ...doc, pcb: syncPcbFromSchematic(doc, conn, parts, getFootprint).pcb };
    expect(doc.pcb!.footprints.map((f) => `${f.reference}:${f.footprint}`).sort()).toEqual(['J1:Imported:Conn_Test_FP', 'R1:R_0805_2012Metric']);
    const netlist = buildPcbNetlist(doc, conn, parts, getFootprint, 'VCC');
    expect(netlist.padNet(j1.id, '1')).toBe(netlist.padNet(r1.id, '1'));
    expect(partsOffBoard(doc, parts, getFootprint)).toEqual([]);
    const model = buildBoardModel(doc.pcb!, getFootprint, netlist.padNet);
    expect(runDrc(model).filter((v) => v.severity === 'error' && v.code !== 'UNROUTED')).toEqual([]);
    // The analog simulation runs without it, and says so.
    const ir = buildCircuitIR(doc, conn, parts);
    expect(ir.diagnostics.map((d) => `${d.severity} ${d.code}`)).toContain('warning NOT_SIMULATED');
  });

  it('without a footprint named, the imported part is listed off the board until one is picked', () => {
    let doc = produce(createEmptyDocument('imported'), (d) => void (d.library.symbols = [{ ...sym, footprint: null }]));
    const parts = libraryWithProjectParts(library, doc.library);
    doc = placeComponent(doc, parts, doc.schematic.activeSheetId, sym.id, { x: 0, y: 0 }).doc;
    expect(partsOffBoard(doc, parts, getFootprint).map((p) => `${p.reference}:${p.reason}`)).toEqual(['J1:choose-footprint']);
  });
});
