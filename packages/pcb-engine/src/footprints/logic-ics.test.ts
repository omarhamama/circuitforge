import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { createEmptyDocument, mm, type ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { addLabel, addWirePath, buildConnectivity, placeComponent } from '@circuitforge/schematic-engine';
import { computeRatsnest, runDrc } from '../analysis';
import { autoroutePcb } from '../autoroute';
import { buildBoardModel } from '../board';
import { createBoard, syncPcbFromSchematic } from '../edit';
import { buildPcbNetlist } from '../nets';
import { getFootprint } from './index';

/**
 * The 74HC logic ICs on the board: pads follow the datasheet pinouts (TI
 * CD74HC138/4511/283/157, SN74HC595), VCC (pad 16) and GND (pad 8) are
 * hidden supply pads, and unconnected control inputs are tied to their
 * inactive level, in SOIC-16 and DIP-16.
 */

const LOGIC_ICS = ['decoder_74hc138', 'bcd_decoder_74hc4511', 'shift_register_74hc595', 'adder_74hc283', 'mux_74hc157'];
const PACKAGES = ['SOIC-16_3.9x9.9mm_P1.27mm', 'DIP-16_W7.62mm'];

/** Datasheet pad → pin function for each part (pad 8 = GND, 16 = VCC). */
const PINOUTS: Record<string, string[]> = {
  decoder_74hc138: ['A0', 'A1', 'A2', 'E1', 'E2', 'E3', 'Y7', 'GND', 'Y6', 'Y5', 'Y4', 'Y3', 'Y2', 'Y1', 'Y0', 'VCC'],
  bcd_decoder_74hc4511: ['D1', 'D2', 'LT', 'BI', 'LE', 'D3', 'D0', 'GND', 'e', 'd', 'c', 'b', 'a', 'g', 'f', 'VCC'],
  shift_register_74hc595: ['QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', 'GND', 'QHS', 'SRCLR', 'SRCLK', 'RCLK', 'OE', 'SER', 'QA', 'VCC'],
  adder_74hc283: ['S2', 'B2', 'A2', 'S1', 'A1', 'B1', 'C0', 'GND', 'C4', 'S4', 'B4', 'A4', 'S3', 'A3', 'B3', 'VCC'],
  mux_74hc157: ['S', '1I0', '1I1', '1Y', '2I0', '2I1', '2Y', 'GND', '3Y', '3I1', '3I0', '4Y', '4I1', '4I0', 'E', 'VCC'],
};

/** Control inputs that are tied on the board when unconnected, and their tie. */
const TIES: Record<string, Record<string, string>> = {
  decoder_74hc138: { E1: 'GND', E2: 'GND', E3: 'VCC' },
  bcd_decoder_74hc4511: { LE: 'GND', BI: 'VCC', LT: 'VCC' },
  shift_register_74hc595: { SRCLR: 'VCC', OE: 'GND' },
  adder_74hc283: { C0: 'GND' },
  mux_74hc157: { E: 'GND' },
};

/** One part, every pin but the tied control inputs on its own labelled net "P_<pin>". */
function onePart(type: string, footprint: string): ProjectDocument {
  let doc = createEmptyDocument('logic IC');
  const sheetId = doc.schematic.activeSheetId;
  const placed = placeComponent(doc, library, sheetId, type, { x: 0, y: 0 }, { properties: { footprint } });
  doc = placed.doc;
  const ic = doc.schematic.sheets[0]!.components.find((c) => c.id === placed.id)!;
  for (const pin of ic.pins) {
    if (pin.number in TIES[type]!) continue;
    doc = addLabel(doc, sheetId, `P_${pin.number}`, pin.position, 'local').doc;
  }
  return doc;
}

describe('74HC logic ICs on the PCB', () => {
  for (const type of LOGIC_ICS) {
    for (const footprint of PACKAGES) {
      it(`${type} in ${footprint}: pads follow the datasheet pinout, supplies and ties`, () => {
        const doc = onePart(type, footprint);
        const netlist = buildPcbNetlist(doc, buildConnectivity(doc, library), library, getFootprint, 'VCC');
        const id = doc.schematic.sheets[0]!.components[0]!.id;
        expect(netlist.planned.get(id)?.footprint).toBe(footprint);
        const pads = PINOUTS[type]!.map((_, i) => netlist.padNet(id, String(i + 1)));
        const expected = PINOUTS[type]!.map((fn) => (fn === 'GND' || fn === 'VCC' ? fn : (TIES[type]![fn] ?? `P_${fn}`)));
        expect(pads).toEqual(expected);
      });
    }
  }

  it('connected control inputs follow the schematic instead of the tie', () => {
    let doc = onePart('bcd_decoder_74hc4511', PACKAGES[1]!);
    const ic = doc.schematic.sheets[0]!.components[0]!;
    for (const pin of ['LE', 'BI', 'LT']) doc = addLabel(doc, doc.schematic.activeSheetId, `P_${pin}`, ic.pins.find((p) => p.number === pin)!.position, 'local').doc;
    const netlist = buildPcbNetlist(doc, buildConnectivity(doc, library), library, getFootprint, 'VCC');
    expect(['5', '4', '3'].map((pad) => netlist.padNet(ic.id, pad))).toEqual(['P_LE', 'P_BI', 'P_LT']);
  });

  it('a counter → 4511 board: placed, autorouted and DRC clean', () => {
    let doc = createEmptyDocument('counter display');
    const sheetId = doc.schematic.activeSheetId;
    const place = (type: string, x: number, y: number, properties: Record<string, string> = {}) => {
      doc = placeComponent(doc, library, sheetId, type, { x, y }, { properties }).doc;
    };
    place('counter_4bit', -150, -10, { footprint: 'DIP-16_W7.62mm' }); // Q0–Q3 (-110,-30…0)
    place('bcd_decoder_74hc4511', 0, 0, { footprint: 'DIP-16_W7.62mm' }); // D0–D3 (-50,-30…0), a–g (50,-30…30)
    place('connector_1x04', 200, 0); // J1 takes segments a–d off the board
    for (let i = 0; i < 4; i++) doc = addWirePath(doc, sheetId, [{ x: -110, y: -30 + i * 10 }, { x: -50, y: -30 + i * 10 }]).doc;
    for (const [i, s] of ['a', 'b', 'c', 'd'].entries()) {
      doc = addLabel(doc, sheetId, `SEG_${s}`, { x: 50, y: -30 + i * 10 }, 'local').doc;
    }
    const header = doc.schematic.sheets[0]!.components.find((c) => c.type === 'connector_1x04')!;
    header.pins.forEach((p, i) => (doc = addLabel(doc, sheetId, `SEG_${'abcd'[i]}`, p.position, 'local').doc));
    doc = createBoard(doc);
    doc = produce(doc, (d) => {
      d.pcb!.board.outline = [
        { x: 0, y: 0 },
        { x: mm(60), y: 0 },
        { x: mm(60), y: mm(50) },
        { x: 0, y: mm(50) },
      ];
    });
    const conn = () => buildConnectivity(doc, library);
    const synced = syncPcbFromSchematic(doc, conn(), library, getFootprint);
    expect(synced.report.missing).toEqual([]);
    expect(synced.report.outside).toEqual([]);
    doc = { ...doc, pcb: synced.pcb };
    const padNet = () => buildPcbNetlist(doc, conn(), library, getFootprint, doc.pcb!.settings.logicSupplyNet).padNet;
    const routed = autoroutePcb(doc.pcb!, getFootprint, padNet());
    expect(routed.report.failed).toEqual([]);
    doc = { ...doc, pcb: routed.pcb };
    const model = buildBoardModel(doc.pcb!, getFootprint, padNet());
    expect(computeRatsnest(model)).toEqual([]);
    expect(runDrc(model).filter((v) => v.severity === 'error').map((v) => `${v.code}: ${v.message}`)).toEqual([]);
    const u2 = model.pads.filter((p) => p.reference === 'U2');
    const net = (pad: string) => u2.find((p) => p.number === pad)!.net;
    expect([net('8'), net('16'), net('5'), net('4'), net('3')]).toEqual(['GND', 'VCC', 'GND', 'VCC', 'VCC']);
    expect(net('7')).toBe(model.pads.find((p) => p.reference === 'U1' && p.number === '14')!.net); // D0 ← Q0
    expect(net('13')).toBe('SEG_a');
    expect(model.pads.find((p) => p.reference === 'J1' && p.number === '1')!.net).toBe('SEG_a');
  });
});
