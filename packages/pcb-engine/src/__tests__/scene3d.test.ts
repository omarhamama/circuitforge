import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { mm, type ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { buildConnectivity } from '@circuitforge/schematic-engine';
import { buildBoardModel } from '../board';
import { addMountingHole, addVia, flipFootprints } from '../edit';
import { PCB_EXAMPLES } from '../examples';
import { getFootprint, registerFootprints } from '../footprints';
import { circleShape, footprintTransform, padLocalShape, pointSegmentDistance, polygonArea, segmentShape, shapeOutline, type Pt } from '../geometry';
import { applyMat4 } from '../models3d';
import { buildPcbNetlist } from '../nets';
import { COPPER_THICKNESS_MM, LEAD_PROTRUSION_MM, buildScene3D, copperSurfaceY, type Body3D, type Scene3D } from '../scene3d';

const sceneOf = (doc: ProjectDocument): Scene3D => {
  const netlist = buildPcbNetlist(doc, buildConnectivity(doc, library), library, getFootprint, doc.pcb!.settings.logicSupplyNet);
  return buildScene3D(buildBoardModel(doc.pcb!, getFootprint, netlist.padNet));
};
const exampleE = () => PCB_EXAMPLES[0]!.build(library);
const fpId = (doc: ProjectDocument, ref: string) => doc.pcb!.footprints.find((f) => f.reference === ref)!.id;

/** Board-plane (mm) corners of a box body, from its centre, size and yaw. */
function worldCorners(b: Body3D): Pt[] {
  if (b.shape.kind !== 'box') throw new Error('not a box');
  const { x: sx, z: sz } = b.shape.size;
  const c = Math.cos(b.yaw);
  const s = Math.sin(b.yaw);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => {
    const ox = (u! * sx) / 2;
    const oz = (v! * sz) / 2;
    // Three.js rotation about +y: x' = x cos + z sin, z' = −x sin + z cos.
    return { x: b.center.x + ox * c + oz * s, y: b.center.z - ox * s + oz * c };
  });
}

const sortPts = (pts: Pt[]) => pts.map((p) => [Math.round(p.x * 1e6) / 1e6, Math.round(p.y * 1e6) / 1e6]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);

/** Every box body's footprint matches the footprint-local box carried through the real placement transform. */
function expectBoxesMatchFootprints(doc: ProjectDocument, scene: Scene3D) {
  let checked = 0;
  for (const fp of doc.pcb!.footprints) {
    const def = getFootprint(fp.footprint)!;
    const t = footprintTransform(fp);
    const boxes = scene.bodies.filter((b) => b.footprintId === fp.id && b.role === 'body');
    expect(boxes).toHaveLength(def.body.length);
    def.body.forEach((prim, i) => {
      if (prim.kind !== 'box') return;
      const local = [
        { x: prim.center.x - prim.size.w / 2, y: prim.center.y - prim.size.h / 2 },
        { x: prim.center.x + prim.size.w / 2, y: prim.center.y - prim.size.h / 2 },
        { x: prim.center.x + prim.size.w / 2, y: prim.center.y + prim.size.h / 2 },
        { x: prim.center.x - prim.size.w / 2, y: prim.center.y + prim.size.h / 2 },
      ].map((p) => {
        const w = t(p);
        return { x: w.x / 1e6, y: w.y / 1e6 };
      });
      expect(sortPts(worldCorners(boxes[i]!))).toEqual(sortPts(local));
      checked++;
    });
  }
  expect(checked).toBeGreaterThan(0);
}

describe('shapeOutline', () => {
  const minDistance = (p: Pt, poly: Pt[]) => {
    if (poly.length === 1) return Math.hypot(p.x - poly[0]!.x, p.y - poly[0]!.y);
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) best = Math.min(best, pointSegmentDistance(p, poly[i]!, poly[(i + 1) % poly.length]!));
    return best;
  };

  it('circles, tracks and round rectangles: every vertex is exactly r from the skeleton and the area matches', () => {
    const r = mm(0.5);
    const cases = [
      { shape: circleShape({ x: 0, y: 0 }, 2 * r), area: Math.PI * r * r },
      { shape: segmentShape({ x: 0, y: 0 }, { x: mm(3), y: mm(4) }, 2 * r), area: mm(5) * 2 * r + Math.PI * r * r },
      {
        shape: padLocalShape({ number: '1', kind: 'smd', shape: 'roundrect', at: { x: 0, y: 0 }, size: { w: mm(2), h: mm(1) }, rotation: 0, roundness: 0.25 }),
        area: mm(2) * mm(1) - (4 - Math.PI) * mm(0.25) ** 2,
      },
    ];
    for (const c of cases) {
      const outline = shapeOutline(c.shape);
      for (const p of outline) expect(minDistance(p, c.shape.poly)).toBeCloseTo(c.shape.r, 3);
      const area = polygonArea(outline);
      expect(area).toBeGreaterThan(0);
      // Chords cut inside the arcs; a full circle in 15° steps keeps sin θ / θ of its area — the worst case.
      const step = (15 * Math.PI) / 180;
      expect(area / c.area).toBeGreaterThan(Math.sin(step) / step - 1e-9);
      expect(area / c.area).toBeLessThanOrEqual(1);
    }
  });

  it('plain polygons come back unchanged with positive orientation; zero-area shapes are empty', () => {
    const cw = [
      { x: 0, y: 0 },
      { x: 0, y: 10 },
      { x: 10, y: 10 },
      { x: 10, y: 0 },
    ];
    expect(shapeOutline({ poly: cw, r: 0 })).toHaveLength(4);
    expect(polygonArea(shapeOutline({ poly: cw, r: 2 }))).toBeGreaterThan(0);
    expect(shapeOutline({ poly: [{ x: 0, y: 0 }], r: 0 })).toEqual([]);
  });
});

describe('buildScene3D — Example E', () => {
  const doc = exampleE();
  const scene = sceneOf(doc);

  it('the board is the real outline and thickness, with every drill cut', () => {
    expect(scene.thickness).toBeCloseTo(1.6, 9);
    const xs = scene.outline.map((p) => p.x);
    const ys = scene.outline.map((p) => p.y);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([0, 30, 0, 20]);
    expect(polygonArea(scene.outline)).toBeGreaterThan(0);
    expect(scene.skippedDrills).toBe(0);
    // J1's two plated pin holes plus two 3.2 mm unplated mounting holes.
    expect(scene.drills.filter((d) => d.plated)).toHaveLength(2);
    expect(scene.drills.filter((d) => !d.plated).map((d) => d.radius)).toEqual([1.6, 1.6]);
    expect(scene.missingFootprints).toEqual([]);
    expect(scene.withoutBody).toEqual([]);
  });

  it('copper: SMD pads on top only, through-hole pads on both sides with their drill, tracks under the mask', () => {
    const pads = scene.copper.filter((c) => c.kind === 'pad');
    const r1 = pads.filter((c) => c.footprintId === fpId(doc, 'R1'));
    expect(r1.map((c) => c.side)).toEqual(['top', 'top']);
    expect(r1.every((c) => c.exposed && c.hole === null)).toBe(true);
    const j1 = pads.filter((c) => c.footprintId === fpId(doc, 'J1'));
    expect(j1.map((c) => c.side).sort()).toEqual(['bottom', 'bottom', 'top', 'top']);
    for (const c of j1) expect(c.hole!.radius).toBeCloseTo(0.5, 9);
    const tracks = scene.copper.filter((c) => c.kind === 'track');
    expect(tracks).toHaveLength(doc.pcb!.tracks.length);
    expect(tracks.every((t) => t.side === 'top' && !t.exposed)).toBe(true);
    expect(new Set(tracks.map((t) => t.net))).toEqual(new Set(['VCC', 'GND', scene.copper.find((c) => c.key.startsWith(`pad:${fpId(doc, 'R1')}|2`))!.net]));
  });

  it('bodies sit on the copper surface at the placed position and rotation', () => {
    expectBoxesMatchFootprints(doc, scene);
    const surface = copperSurfaceY(scene.thickness, 'top');
    for (const b of scene.bodies.filter((x) => x.role === 'body')) {
      const half = b.shape.kind === 'box' ? b.shape.size.y / 2 : b.shape.kind === 'cylinder' ? b.shape.height / 2 : b.shape.radius;
      expect(b.center.y - half).toBeGreaterThanOrEqual(surface - 1e-9);
    }
    // D1 is rotated 90°: its bodies are yawed a quarter turn.
    const d1 = scene.bodies.filter((b) => b.footprintId === fpId(doc, 'D1'));
    expect(d1.length).toBeGreaterThan(0);
    for (const b of d1) expect(b.yaw).toBeCloseTo(Math.PI / 2, 9);
  });

  it('through-hole leads go through the board and stick out of the solder side', () => {
    const leads = scene.bodies.filter((b) => b.role === 'lead');
    expect(leads.map((b) => b.reference)).toEqual(['J1', 'J1']);
    for (const l of leads) {
      expect(l.shape.kind).toBe('cylinder');
      if (l.shape.kind !== 'cylinder') continue;
      expect(l.center.y + l.shape.height / 2).toBeCloseTo(scene.thickness / 2, 9);
      expect(l.center.y - l.shape.height / 2).toBeCloseTo(-scene.thickness / 2 - LEAD_PROTRUSION_MM, 9);
    }
  });

  it('silkscreen carries footprint artwork, references and board text; bounds cover the tallest part', () => {
    expect(scene.silk.length).toBeGreaterThan(0);
    expect(scene.silk.every((s) => s.side === 'top')).toBe(true);
    expect(scene.texts.map((t) => t.text).sort()).toEqual(['D1', 'J1', 'LED board', 'R1']);
    // The pin header's 8.5 mm pins are the tallest feature.
    expect(scene.bounds.max.y).toBeCloseTo(0.8 + COPPER_THICKNESS_MM + 8.5, 6);
    expect(scene.bounds.min.y).toBeCloseTo(-0.8 - LEAD_PROTRUSION_MM, 6);
  });
});

describe('buildScene3D — edits', () => {
  it('a footprint flipped to the back hangs under the board, mirrored', () => {
    const base = exampleE();
    const doc = flipFootprints(base, [fpId(base, 'R1')]);
    const scene = sceneOf(doc);
    const id = fpId(doc, 'R1');
    expect(scene.copper.filter((c) => c.footprintId === id).map((c) => c.side)).toEqual(['bottom', 'bottom']);
    const surface = copperSurfaceY(scene.thickness, 'bottom');
    const bodies = scene.bodies.filter((b) => b.footprintId === id);
    for (const b of bodies) expect(b.center.y).toBeLessThan(surface);
    expect(scene.silk.some((s) => s.side === 'bottom')).toBe(true);
    const ref = scene.texts.find((t) => t.footprintId === id)!;
    expect([ref.side, ref.mirror]).toEqual(['bottom', true]);
    expectBoxesMatchFootprints(doc, scene);
  });

  it('rotating a part rotates its bodies with it', () => {
    const base = exampleE();
    for (const rotation of [30, 90, 180, 270]) {
      const doc = produce(base, (d) => {
        d.pcb!.footprints.find((f) => f.reference === 'R1')!.rotation = rotation;
      });
      expectBoxesMatchFootprints(doc, sceneOf(doc));
    }
  });

  it('vias are tented copper on both sides with a plated drill', () => {
    const base = exampleE();
    const doc = addVia(base, { x: mm(10), y: mm(17) }, 'GND').doc;
    const scene = sceneOf(doc);
    const via = scene.copper.filter((c) => c.kind === 'via');
    expect(via.map((c) => c.side).sort()).toEqual(['bottom', 'top']);
    expect(via.every((c) => !c.exposed && c.hole !== null && c.net === 'GND')).toBe(true);
    expect(scene.drills.filter((d) => d.plated)).toHaveLength(3);
  });

  it('holes off the board or overlapping another are not cut (DRC flags them)', () => {
    let doc = exampleE();
    doc = addMountingHole(doc, { x: mm(-5), y: mm(5) }).doc;
    doc = addMountingHole(doc, { x: mm(27.5), y: mm(3.5) }).doc;
    const scene = sceneOf(doc);
    expect(scene.skippedDrills).toBe(2);
    expect(scene.drills.filter((d) => !d.plated)).toHaveLength(2);
  });

  it('an unknown footprint is reported and draws nothing', () => {
    const base = exampleE();
    const doc = produce(base, (d) => {
      d.pcb!.footprints.find((f) => f.reference === 'D1')!.footprint = 'Not_A_Footprint';
    });
    const scene = sceneOf(doc);
    expect(scene.missingFootprints).toEqual(['D1']);
    expect(scene.bodies.some((b) => b.reference === 'D1')).toBe(false);
    expect(scene.texts.some((t) => t.text === 'D1')).toBe(false);
  });
});

describe('buildScene3D — KiCad 3D models', () => {
  const padCenter = (doc: ProjectDocument, ref: string, number: string) => {
    const netlist = buildPcbNetlist(doc, buildConnectivity(doc, library), library, getFootprint, doc.pcb!.settings.logicSupplyNet);
    const pad = buildBoardModel(doc.pcb!, getFootprint, netlist.padNet).pads.find((p) => p.reference === ref && p.number === number)!;
    return { x: pad.center.x / 1e6, y: pad.center.y / 1e6 };
  };

  it("Example E's parts carry their KiCad twins' models, origins on the KiCad origin (pad 1 for the header)", () => {
    const doc = exampleE();
    const scene = sceneOf(doc);
    const files = Object.fromEntries(scene.models.map((m) => [m.reference, m.file]));
    expect(files).toEqual({
      J1: 'Connector_PinHeader_2.54mm.3dshapes/PinHeader_1x02_P2.54mm_Vertical',
      R1: 'Resistor_SMD.3dshapes/R_0805_2012Metric',
      D1: 'LED_SMD.3dshapes/LED_0805_2012Metric',
    });
    const surface = copperSurfaceY(scene.thickness, 'top');
    const origin = (ref: string) => applyMat4(scene.models.find((m) => m.reference === ref)!.matrix, [0, 0, 0]);
    // KiCad's pin header origin is pad 1; the SMD parts' is the body centre, between their pads.
    const j1 = padCenter(doc, 'J1', '1');
    origin('J1').forEach((v, i) => expect(v).toBeCloseTo([j1.x, surface, j1.y][i]!, 9));
    for (const ref of ['R1', 'D1']) {
      const [a, b] = [padCenter(doc, ref, '1'), padCenter(doc, ref, '2')];
      const o = origin(ref);
      expect(o[0]).toBeCloseTo((a.x + b.x) / 2, 9);
      expect(o[1]).toBeCloseTo(surface, 9);
      expect(o[2]).toBeCloseTo((a.y + b.y) / 2, 9);
    }
    // D1 is turned 90°: the LED's +x axis (pad 1 → pad 2 in KiCad) follows its pads.
    const d1 = scene.models.find((m) => m.reference === 'D1')!.matrix;
    const along = applyMat4(d1, [1, 0, 0]).map((v, i) => v - origin('D1')[i]!);
    const pads = [padCenter(doc, 'D1', '1'), padCenter(doc, 'D1', '2')];
    const dir = { x: pads[1]!.x - pads[0]!.x, y: pads[1]!.y - pads[0]!.y };
    const len = Math.hypot(dir.x, dir.y);
    expect(along[0]).toBeCloseTo(dir.x / len, 9);
    expect(along[2]).toBeCloseTo(dir.y / len, 9);
    // The boxes stay in the scene: they are what the viewer draws until (or unless) a model loads.
    expect(scene.bodies.filter((b) => b.reference === 'R1' && b.role === 'body').length).toBeGreaterThan(0);
  });

  it('a back-side part keeps its model, hanging below the board', () => {
    const base = exampleE();
    const doc = flipFootprints(base, [fpId(base, 'R1')]);
    const scene = sceneOf(doc);
    const m = scene.models.find((x) => x.reference === 'R1')!;
    const surface = copperSurfaceY(scene.thickness, 'bottom');
    expect(applyMat4(m.matrix, [0, 0, 0])[1]).toBeCloseTo(surface, 9);
    expect(applyMat4(m.matrix, [0, 0, 1])[1]).toBeCloseTo(surface - 1, 9);
  });

  it('hidden models and references outside the KiCad library are not drawn; the box is', () => {
    const r0805 = getFootprint('R_0805_2012Metric')!;
    registerFootprints([
      {
        ...r0805,
        name: 'Test_Models:R_Odd',
        models: [
          { path: '/home/someone/models/r.step', offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] },
          { path: '${KICAD10_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0805_2012Metric.step', offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0], hidden: true },
        ],
      },
    ]);
    const base = exampleE();
    const doc = produce(base, (d) => {
      d.pcb!.footprints.find((f) => f.reference === 'R1')!.footprint = 'Test_Models:R_Odd';
    });
    const scene = sceneOf(doc);
    expect(scene.models.some((m) => m.reference === 'R1')).toBe(false);
    expect(scene.bodies.some((b) => b.reference === 'R1')).toBe(true);
  });
});
