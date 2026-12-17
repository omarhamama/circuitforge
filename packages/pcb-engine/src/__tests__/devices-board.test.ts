import { describe, expect, it } from 'vitest';
import { createEmptyDocument, type Point, type ProjectDocument, type Rotation } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { addWirePath, buildConnectivity, placeComponent } from '@circuitforge/schematic-engine';
import { computeRatsnest, copperIslands, runDrc } from '../analysis';
import { autoroutePcb } from '../autoroute';
import { buildBoardModel } from '../board';
import { createBoard, syncPcbFromSchematic, transformPcbSelection, emptyPcbSelection } from '../edit';
import { getFootprint } from '../footprints';
import { buildPcbNetlist } from '../nets';

/**
 * The extra discrete parts on a board: pad nets from the schematic (the
 * tactile switch's two pads per terminal, the display's two common pads),
 * ratsnest, DRC and autorouting with the real generated footprints.
 */

/**
 * J1 (1 = VCC, 2 = GND) powers: SW1 push button → R1 → D1 Schottky → GND;
 * SW2 SPDT COM from VCC, A → R2 → DS1 segment a, B → R3 → segment b; DS1 common cathode → GND.
 */
function schematic(): ProjectDocument {
  let doc = createEmptyDocument('Devices board');
  const sheet = doc.schematic.activeSheetId;
  const part = (type: string, x: number, y: number, rotation: Rotation = 0, properties: Record<string, string> = {}) => {
    doc = placeComponent(doc, library, sheet, type, { x, y }, { rotation, properties }).doc;
  };
  const wire = (...pts: [number, number][]) => {
    doc = addWirePath(doc, sheet, pts.map(([x, y]): Point => ({ x, y }))).doc;
  };
  part('connector_1x02', 0, 0); // 1 (-30,0), 2 (-30,10)
  part('power_port', -30, 0, 0, { net: 'VCC' });
  part('ground', -30, 10);
  part('push_button', 30, -100); // 1 (0,-100), 2 (60,-100)
  part('power_port', 0, -100, 0, { net: 'VCC' });
  part('resistor', 90, -100); // (60,-100) (120,-100)
  part('schottky', 150, -100); // A (120,-100), K (180,-100)
  part('ground', 180, -100);
  part('switch_spdt', 30, -200); // COM (0,-200), A (60,-210), B (60,-190)
  part('power_port', 0, -200, 0, { net: 'VCC' });
  part('resistor', 90, -210); // (60,-210) (120,-210)
  part('resistor', 130, -190); // (100,-190) (160,-190)
  wire([60, -190], [100, -190]);
  part('seven_segment_cc', 300, -200); // a (260,-230), b (260,-220), CC (300,-140)
  wire([120, -210], [200, -210], [200, -230], [260, -230]);
  wire([160, -190], [220, -190], [220, -220], [260, -220]);
  part('ground', 300, -140);
  return doc;
}

function board() {
  let doc = createBoard(schematic());
  const conn = buildConnectivity(doc, library);
  const { pcb, report } = syncPcbFromSchematic(doc, conn, library, getFootprint);
  doc = { ...doc, pcb };
  const netlist = buildPcbNetlist(doc, conn, library, getFootprint, pcb.settings.logicSupplyNet);
  return { doc, conn, netlist, report };
}

const padNets = (model: ReturnType<typeof buildBoardModel>, ref: string) =>
  model.pads.filter((p) => p.reference === ref).map((p) => `${p.number}:${p.net}`);

describe('devices on a board', () => {
  it('places one footprint per part with the default packages', () => {
    const { doc, report } = board();
    expect(report.missing).toEqual([]);
    expect(Object.fromEntries(doc.pcb!.footprints.map((f) => [f.reference, f.footprint]))).toEqual({
      D1: 'D_SOD-123',
      DS1: 'Display_7Segment_0.56in_P2.54mm_W15.24mm',
      J1: 'PinHeader_1x02_P2.54mm_Vertical',
      R1: 'R_0805_2012Metric',
      R2: 'R_0805_2012Metric',
      R3: 'R_0805_2012Metric',
      SW1: 'SW_Tactile_6x6mm_THT',
      SW2: 'SW_Slide_SPDT_P2.54mm',
    });
  });

  it('puts both legs of each tactile-switch terminal on that terminal’s net', () => {
    const { doc, netlist } = board();
    const model = buildBoardModel(doc.pcb!, getFootprint, netlist.padNet);
    const r1 = model.pads.find((p) => p.reference === 'R1' && p.number === '1')!.net;
    expect(padNets(model, 'SW1').sort()).toEqual(['1:VCC', '1:VCC', `2:${r1}`, `2:${r1}`].sort());
  });

  it('wires the Schottky cathode to pad 1 and the SPDT COM to the centre pad', () => {
    const { doc, netlist } = board();
    const model = buildBoardModel(doc.pcb!, getFootprint, netlist.padNet);
    const net = (ref: string, n: string) => model.pads.find((p) => p.reference === ref && p.number === n)!.net;
    expect(net('D1', '1')).toBe('GND');
    expect(net('D1', '2')).toBe(net('R1', '2'));
    expect(net('SW2', '2')).toBe('VCC');
    expect(net('SW2', '1')).toBe(net('R2', '1'));
    expect(net('SW2', '3')).toBe(net('R3', '1'));
  });

  it('puts both common-cathode pads (3 and 8) of the display on the cathode net, segments on their pins', () => {
    const { doc, netlist } = board();
    const model = buildBoardModel(doc.pcb!, getFootprint, netlist.padNet);
    const net = (ref: string, n: string) => model.pads.find((p) => p.reference === ref && p.number === n)!.net;
    expect(net('DS1', '3')).toBe('GND');
    expect(net('DS1', '8')).toBe('GND');
    expect(net('DS1', '7')).toBe(net('R2', '2')); // a
    expect(net('DS1', '6')).toBe(net('R3', '2')); // b
    for (const unused of ['1', '2', '4', '5', '9', '10']) expect(net('DS1', unused), `pad ${unused}`).toMatch(/^(|N_.*)$/);
  });

  it('treats the two legs of a switch terminal as connected inside the part (no ratline between them)', () => {
    const { doc, netlist } = board();
    const model = buildBoardModel(doc.pcb!, getFootprint, netlist.padNet);
    const sw = model.pads.filter((p) => p.reference === 'SW1');
    const twinCenters = (n: string) => sw.filter((p) => p.number === n).map((p) => p.center);
    const isTwinRatline = (r: { a: { x: number; y: number }; b: { x: number; y: number } }) =>
      ['1', '2'].some((n) => {
        const [p, q] = twinCenters(n) as [{ x: number; y: number }, { x: number; y: number }];
        const same = (u: { x: number; y: number }, v: { x: number; y: number }) => u.x === v.x && u.y === v.y;
        return (same(r.a, p) && same(r.b, q)) || (same(r.a, q) && same(r.b, p));
      });
    expect(computeRatsnest(model).filter(isTwinRatline)).toEqual([]);
    const islands = copperIslands(model);
    for (const n of ['1', '2']) {
      const twins = sw.filter((p) => p.number === n);
      expect(twins).toHaveLength(2);
      expect(new Set(twins.map((p) => islands.islandOf.get(p.key))).size).toBe(1);
    }
  });

  it('autoroutes to a DRC-clean board', () => {
    const { doc, netlist } = board();
    expect(computeRatsnest(buildBoardModel(doc.pcb!, getFootprint, netlist.padNet)).length).toBeGreaterThan(0);
    const routed = autoroutePcb(doc.pcb!, getFootprint, netlist.padNet);
    expect(routed.report.failed).toEqual([]);
    const model = buildBoardModel(routed.pcb, getFootprint, netlist.padNet);
    expect(computeRatsnest(model)).toEqual([]);
    expect(runDrc(model).map((v) => `${v.code}: ${v.message}`)).toEqual([]);
  });

  /** The twin legs share a pad number but are separate pads: a moved part keeps each track end on its own leg. */
  it('keeps each track end on the same switch leg when the switch moves', () => {
    const { doc, netlist } = board();
    const routed = { ...doc, pcb: autoroutePcb(doc.pcb!, getFootprint, netlist.padNet).pcb };
    const sw = routed.pcb.footprints.find((f) => f.reference === 'SW1')!;
    const dx = 2_540_000;
    const before = buildBoardModel(routed.pcb, getFootprint, netlist.padNet);
    const onLeg = (m: typeof before, p: { x: number; y: number }) =>
      m.pads.filter((q) => q.reference === 'SW1').findIndex((q) => Math.hypot(q.center.x - p.x, q.center.y - p.y) < q.def.size.w / 2);
    const ends = routed.pcb.tracks.flatMap((t) => [t.start, t.end].map((p, i) => ({ id: t.id, i, leg: onLeg(before, p) }))).filter((e) => e.leg >= 0);
    expect(ends.length).toBeGreaterThan(0);
    const after = transformPcbSelection(routed, getFootprint, { ...emptyPcbSelection(), footprints: [sw.id] }, { type: 'translate', dx, dy: 0 });
    const model = buildBoardModel(after.pcb!, getFootprint, netlist.padNet);
    for (const e of ends) {
      const t = after.pcb!.tracks.find((x) => x.id === e.id)!;
      expect(onLeg(model, e.i === 0 ? t.start : t.end), `${e.id} end ${e.i}`).toBe(e.leg);
    }
    // Each moved end is still on its own terminal's net (moving the part onto other tracks can short those, which DRC reports).
    for (const e of ends) {
      const t = after.pcb!.tracks.find((x) => x.id === e.id)!;
      const pad = model.pads.filter((q) => q.reference === 'SW1')[onLeg(model, e.i === 0 ? t.start : t.end)]!;
      expect(pad.net, `${e.id} end ${e.i}`).toBe(t.net);
    }
  });
});
