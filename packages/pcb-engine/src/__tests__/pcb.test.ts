import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { mm, type ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { computeRatsnest, copperIslands, runDrc } from '../analysis';
import { buildBoardModel } from '../board';
import { addTrackPath, addVia, createBoard, emptyPcbSelection, route45, syncPcbFromSchematic, transformPcbSelection } from '../edit';
import { footprintTransform, rotate, shapeGap, segmentShape, padLocalShape } from '../geometry';
import { buildPcbNetlist } from '../nets';
import { connectivityOf, ledSchematic, resolve } from './fixtures';

function board(doc: ProjectDocument): { doc: ProjectDocument; report: ReturnType<typeof syncPcbFromSchematic>['report'] } {
  const conn = connectivityOf(doc);
  const synced = syncPcbFromSchematic(createBoard(doc), conn, library, resolve);
  return { doc: { ...doc, pcb: synced.pcb }, report: synced.report };
}

function model(doc: ProjectDocument) {
  const netlist = buildPcbNetlist(doc, connectivityOf(doc), library, resolve, doc.pcb!.settings.logicSupplyNet);
  return buildBoardModel(doc.pcb!, resolve, netlist.padNet);
}

const pad = (doc: ProjectDocument, ref: string, number: string) => model(doc).pads.find((p) => p.reference === ref && p.number === number)!;

describe('geometry', () => {
  it('rotates counter-clockwise on screen (y down)', () => {
    expect(rotate({ x: 1, y: 0 }, 90)).toEqual({ x: 0, y: -1 });
    expect(rotate({ x: 0, y: -1 }, 90)).toEqual({ x: -1, y: 0 });
  });

  it('places pads through rotation and back-side mirroring', () => {
    const t = footprintTransform({ position: { x: 1000, y: 2000 }, rotation: 90, side: 'front' });
    expect(t({ x: 100, y: 0 })).toEqual({ x: 1000, y: 1900 });
    const back = footprintTransform({ position: { x: 0, y: 0 }, rotation: 0, side: 'back' });
    expect(back({ x: 100, y: 5 })).toEqual({ x: -100, y: 5 });
  });

  it('computes exact gaps between shapes', () => {
    const a = segmentShape({ x: 0, y: 0 }, { x: 10, y: 0 }, 2); // radius 1
    const b = segmentShape({ x: 0, y: 5 }, { x: 10, y: 5 }, 2);
    expect(shapeGap(a, b)).toBe(3);
    const rect = padLocalShape({ number: '1', kind: 'smd', shape: 'rect', at: { x: 20, y: 0 }, size: { w: 4, h: 4 }, rotation: 0 });
    expect(shapeGap(a, rect)).toBe(7); // segment end 10 + r 1 to rect edge at 18
    expect(shapeGap(segmentShape({ x: 15, y: 0 }, { x: 19, y: 0 }, 2), rect)).toBeLessThan(0);
  });
});

describe('schematic → PCB', () => {
  it('derives pad nets with pin maps (LED pad 1 is the cathode)', () => {
    const { doc } = board(ledSchematic());
    expect(pad(doc, 'D1', '1').net).toBe('GND'); // cathode
    expect(pad(doc, 'D1', '2').net).toBe(pad(doc, 'R1', '2').net); // anode to R1
    expect(pad(doc, 'J1', '1').net).toBe('VCC');
    expect(pad(doc, 'J1', '2').net).toBe('GND');
    expect(pad(doc, 'R1', '1').net).toBe('VCC');
  });

  it('adds one footprint per part inside an empty board, and sync is idempotent', () => {
    const first = board(ledSchematic());
    expect(first.report.added).toEqual(['D1', 'J1', 'R1']);
    const m = model(first.doc);
    expect(runDrc(m).filter((v) => v.code === 'OUTSIDE_BOARD')).toEqual([]);
    const again = syncPcbFromSchematic(first.doc, connectivityOf(first.doc), library, resolve);
    expect(again.report).toMatchObject({ added: [], removed: [], updated: [] });
    expect(again.pcb.footprints).toEqual(first.doc.pcb!.footprints);
  });

  it('removes footprints of deleted parts and updates changed ones', () => {
    const { doc } = board(ledSchematic());
    const led = doc.schematic.sheets[0]!.components.find((c) => c.reference === 'D1')!;
    const edited = produce(doc, (d) => {
      d.schematic.sheets[0]!.components = d.schematic.sheets[0]!.components.filter((c) => c.id !== led.id);
      const r1 = d.schematic.sheets[0]!.components.find((c) => c.reference === 'R1')!;
      r1.reference = 'R7';
    });
    const { report } = syncPcbFromSchematic(edited, connectivityOf(edited), library, resolve);
    expect(report.removed).toEqual(['D1']);
    expect(report.updated).toEqual(['R7']);
  });
});

describe('ratsnest, routing and DRC', () => {
  const placed = () => {
    let { doc } = board(ledSchematic());
    // Put the parts in known positions, 10 mm apart on a row.
    doc = produce(doc, (d) => {
      const pos: Record<string, [number, number]> = { J1: [mm(8), mm(20)], R1: [mm(20), mm(15)], D1: [mm(32), mm(15)] };
      for (const f of d.pcb!.footprints) f.position = { x: pos[f.reference]![0], y: pos[f.reference]![1] };
      // Anode (pad 2) faces R1, so a straight R1→D1 track doesn't cross the cathode pad.
      d.pcb!.footprints.find((f) => f.reference === 'D1')!.rotation = 180;
    });
    return doc;
  };

  it('reports unrouted nets until tracks connect the pads', () => {
    let doc = placed();
    let m = model(doc);
    let rats = computeRatsnest(m);
    const mid = pad(doc, 'R1', '2').net;
    expect(mid).toBe('N_D1_1'); // D1's anode (pin 1) sorts first
    expect(rats.map((r) => r.net).sort()).toEqual(['GND', mid, 'VCC']);
    expect(runDrc(m).filter((v) => v.code === 'UNROUTED')).toHaveLength(3);

    const r2 = pad(doc, 'R1', '2').center;
    const d2 = pad(doc, 'D1', '2').center;
    doc = addTrackPath(doc, [r2, d2], 'F.Cu', mm(0.25), mid).doc;
    m = model(doc);
    rats = computeRatsnest(m);
    expect(rats.map((r) => r.net).sort()).toEqual(['GND', 'VCC']);
  });

  it('flags a track that passes too close to another net, with the actual gap', () => {
    let doc = placed();
    const r1 = pad(doc, 'R1', '1'); // VCC pad, 1.025 × 1.4 mm
    // A GND track running horizontally 0.1 mm above the top edge of R1.1: center 0.1 + 0.125 mm away.
    const y = r1.center.y - mm(0.7) - mm(0.1) - mm(0.125);
    doc = addTrackPath(doc, [{ x: r1.center.x - mm(3), y }, { x: r1.center.x + mm(0.5), y }], 'F.Cu', mm(0.25), 'GND').doc;
    const v = runDrc(model(doc)).find((x) => x.code === 'CLEARANCE');
    expect(v?.message).toMatch(/Clearance 0\.1 mm/);
  });

  it('detects shorts, thin tracks, edge clearance and dangling ends', () => {
    let doc = placed();
    const r1 = pad(doc, 'R1', '1').center;
    const d1k = pad(doc, 'D1', '1').center; // GND
    doc = addTrackPath(doc, [r1, d1k], 'F.Cu', mm(0.1), 'VCC').doc; // thin and shorting VCC to GND
    doc = addTrackPath(doc, [{ x: mm(0.1), y: mm(5) }, { x: mm(0.1), y: mm(10) }], 'F.Cu', mm(0.25), '').doc; // at the edge, dangling
    const codes = new Set(runDrc(model(doc)).map((v) => v.code));
    for (const c of ['SHORT', 'TRACK_WIDTH', 'EDGE_CLEARANCE', 'DANGLING_TRACK']) expect(codes, c).toContain(c);
  });

  it('a fully routed board passes DRC', () => {
    let doc = placed();
    const p = (ref: string, n: string) => pad(doc, ref, n).center;
    const w = mm(0.4);
    const j1 = p('J1', '1');
    const j2 = p('J1', '2');
    const r1 = p('R1', '1');
    const r2 = p('R1', '2');
    const d2 = p('D1', '2');
    const d1 = p('D1', '1');
    doc = addTrackPath(doc, [j1, { x: j1.x, y: r1.y }, r1], 'F.Cu', w, 'VCC').doc;
    doc = addTrackPath(doc, [r2, d2], 'F.Cu', w, 'N_D1_1').doc;
    doc = addTrackPath(doc, [j2, { x: j2.x, y: mm(30) }, { x: d1.x, y: mm(30) }, d1], 'F.Cu', w, 'GND').doc;
    const violations = runDrc(model(doc));
    expect(violations.map((v) => `${v.code}: ${v.message}`)).toEqual([]);
    expect(copperIslands(model(doc)).islands.length).toBe(3);
  });

  it('vias connect layers', () => {
    let doc = placed();
    const r2 = pad(doc, 'R1', '2').center;
    const d2 = pad(doc, 'D1', '2').center;
    const mid = { x: (r2.x + d2.x) / 2, y: r2.y + mm(4) };
    doc = addTrackPath(doc, [r2, { x: r2.x, y: mid.y }, mid], 'F.Cu', mm(0.3), 'N_D1_1').doc;
    doc = addVia(doc, mid, 'N_D1_1').doc;
    // D1 is an SMD part on the front: a back-layer track alone does not reach it…
    doc = addTrackPath(doc, [mid, { x: d2.x, y: mid.y }], 'B.Cu', mm(0.3), 'N_D1_1').doc;
    expect(computeRatsnest(model(doc)).some((r) => r.net === 'N_D1_1')).toBe(true);
    // …until a second via brings it back to the front.
    doc = addVia(doc, { x: d2.x, y: mid.y }, 'N_D1_1').doc;
    doc = addTrackPath(doc, [{ x: d2.x, y: mid.y }, d2], 'F.Cu', mm(0.3), 'N_D1_1').doc;
    expect(computeRatsnest(model(doc)).some((r) => r.net === 'N_D1_1')).toBe(false);
  });

  it('moving a footprint drags the tracks attached to its pads', () => {
    let doc = placed();
    const r2 = pad(doc, 'R1', '2').center;
    const d2 = pad(doc, 'D1', '2').center;
    doc = addTrackPath(doc, [r2, d2], 'F.Cu', mm(0.25), 'N_D1_1').doc;
    const d1 = doc.pcb!.footprints.find((f) => f.reference === 'D1')!;
    doc = transformPcbSelection(doc, resolve, { ...emptyPcbSelection(), footprints: [d1.id] }, { type: 'translate', dx: mm(2), dy: mm(3) });
    expect(doc.pcb!.tracks[0]!.end).toEqual({ x: d2.x + mm(2), y: d2.y + mm(3) });
    expect(computeRatsnest(model(doc)).some((r) => r.net === 'N_D1_1')).toBe(false);
  });

  it('sync re-derives track nets from the pads they touch', () => {
    let doc = placed();
    const r2 = pad(doc, 'R1', '2').center;
    const d2 = pad(doc, 'D1', '2').center;
    doc = addTrackPath(doc, [r2, d2], 'F.Cu', mm(0.25), 'OLD_NAME').doc;
    const { pcb, report } = syncPcbFromSchematic(doc, connectivityOf(doc), library, resolve);
    expect(report.renamedCopper).toBe(1);
    expect(pcb.tracks[0]!.net).toBe('N_D1_1');
  });
});

describe('route45', () => {
  it('makes one straight and one 45° leg', () => {
    expect(route45({ x: 0, y: 0 }, { x: 10, y: 4 }, true)).toEqual([{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 10, y: 4 }]);
    expect(route45({ x: 0, y: 0 }, { x: 10, y: 4 }, false)).toEqual([{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 10, y: 4 }]);
    expect(route45({ x: 0, y: 0 }, { x: 0, y: 9 }, true)).toEqual([{ x: 0, y: 0 }, { x: 0, y: 9 }]);
  });
});
