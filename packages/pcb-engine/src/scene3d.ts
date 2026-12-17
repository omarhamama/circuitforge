import type { PcbDocument } from '@circuitforge/core-model';
import type { BodyPrimitive } from './footprint-types';
import type { BoardModel, PlacedFootprint } from './board';
import { BoxHash, circleShape, dist, pointInPolygon, polygonArea, shapeOutline, shapeToOutlineGap, type Pt } from './geometry';
import { kicadModelFile, modelWorldMatrix, type Mat4 } from './models3d';

/**
 * Renderer-independent 3D description of a board, derived from the board
 * model (the same geometry DRC uses). The web viewer turns it into Three.js
 * meshes; nothing here is decorative or hand-placed.
 *
 * Units are millimetres. 2D coordinates (`P2`) are board coordinates as in
 * the editor: x right, y down, seen from the top. The 3D world frame is
 * x = board x, z = board y, y = height, with the board's mid-plane at y = 0
 * — so a camera above the board looking down with "up" = −z sees exactly
 * the editor's layout.
 */

/** Copper foil thickness (1 oz). */
export const COPPER_THICKNESS_MM = 0.035;
/** How far through-hole leads stick out on the solder side. */
export const LEAD_PROTRUSION_MM = 1.5;
const LEAD_COLOR = '#c8c8c8';

export interface P2 {
  x: number;
  y: number;
}
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export interface Circle2 {
  center: P2;
  radius: number;
}
export type Side3D = 'top' | 'bottom';

export interface CopperFeature3D {
  /** Copper item key plus side, e.g. "pad:fp1|1@top". */
  key: string;
  kind: 'pad' | 'track' | 'via' | 'hole';
  side: Side3D;
  outline: P2[];
  hole: Circle2 | null;
  /** Left open by the solder mask: pads and plated mounting holes. Tracks and vias are tented. */
  exposed: boolean;
  net: string;
  footprintId: string | null;
}

export interface SilkLine3D {
  side: Side3D;
  a: P2;
  b: P2;
  width: number;
}

export interface SilkText3D {
  side: Side3D;
  text: string;
  position: P2;
  /** Character height. */
  size: number;
  /** Degrees, counter-clockwise as seen from the top. */
  rotation: number;
  /** Bottom-side text is mirrored so it reads correctly from below. */
  mirror: boolean;
  align: 'left' | 'center';
  footprintId: string | null;
}

export type BodyShape3D =
  /** Axis-aligned before yaw: x = width, y = height, z = depth. */
  | { kind: 'box'; size: Vec3 }
  /** Vertical cylinder. */
  | { kind: 'cylinder'; radius: number; height: number }
  /** Horizontal cylinder along the yawed x axis. */
  | { kind: 'axial'; radius: number; length: number };

export interface Body3D {
  footprintId: string;
  reference: string;
  role: 'body' | 'lead';
  shape: BodyShape3D;
  /** Centre of the primitive in world space. */
  center: Vec3;
  /** Rotation about +y in radians (right-handed, as Three.js `rotation.y`). */
  yaw: number;
  color: string;
}

/**
 * A KiCad 3D model to draw for a footprint, when the converted KiCad 3D
 * library has it. Its footprint's `bodies` are the fallback: the viewer
 * hides them once the model has loaded.
 */
export interface Model3D {
  footprintId: string;
  reference: string;
  /** "Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm": the model's place in the KiCad 3D library, without extension. */
  file: string;
  /** Model millimetres → world, column-major (see models3d.ts). */
  matrix: Mat4;
  opacity: number;
}

export interface Scene3D {
  thickness: number;
  outline: P2[];
  maskColor: PcbDocument['board']['maskColor'];
  /** Holes cut through the board: pad, via and mounting-hole drills. */
  drills: (Circle2 & { plated: boolean })[];
  copper: CopperFeature3D[];
  silk: SilkLine3D[];
  texts: SilkText3D[];
  bodies: Body3D[];
  models: Model3D[];
  bounds: { min: Vec3; max: Vec3 };
  /** References whose library footprint is unknown (nothing drawn). */
  missingFootprints: string[];
  /** References whose footprint has no 3D body (copper only). */
  withoutBody: string[];
  /** Drills not cut because they cross the outline or overlap another drill (DRC reports these). */
  skippedDrills: number;
}

const toMm = (nm: number) => nm / 1e6;
const p2 = (p: Pt): P2 => ({ x: toMm(p.x), y: toMm(p.y) });

/** World height of a surface: the top of the copper on `side`. */
export function copperSurfaceY(thickness: number, side: Side3D): number {
  const y = thickness / 2 + COPPER_THICKNESS_MM;
  return side === 'top' ? y : -y;
}

export function buildScene3D(model: BoardModel): Scene3D {
  const pcb = model.pcb;
  const thickness = toMm(pcb.board.thickness);
  let outlineNm: Pt[] = pcb.board.outline;
  if (polygonArea(outlineNm) < 0) outlineNm = [...outlineNm].reverse();
  const outline = outlineNm.map(p2);

  // Drills: cut only those fully inside the board and clear of earlier drills,
  // so the triangulated board stays valid. DRC reports the rest.
  const drills: Scene3D['drills'] = [];
  const cut = new Map<string, Circle2>();
  const drillKey = (center: Pt, diameter: number) => `${center.x}|${center.y}|${diameter}`;
  const hash = new BoxHash<{ center: Pt; r: number }>(2_000_000);
  let skippedDrills = 0;
  for (const d of model.drills) {
    const r = d.diameter / 2;
    const box = { minX: d.center.x - r, minY: d.center.y - r, maxX: d.center.x + r, maxY: d.center.y + r };
    const inside = pointInPolygon(d.center, outlineNm) && shapeToOutlineGap(circleShape(d.center, d.diameter), outlineNm) > 0;
    const overlaps = [...hash.query(box)].some((o) => dist(o.center, d.center) < o.r + r);
    if (!inside || overlaps) {
      skippedDrills++;
      continue;
    }
    hash.insert(box, { center: d.center, r });
    const circle = { center: p2(d.center), radius: toMm(r) };
    drills.push({ ...circle, plated: d.plated });
    cut.set(drillKey(d.center, d.diameter), circle);
  }
  const drillAt = (center: Pt, diameter: number): Circle2 | null => cut.get(drillKey(center, diameter)) ?? null;

  const copper: CopperFeature3D[] = [];
  const sideOf = (layer: string): Side3D => (layer === 'B.Cu' ? 'bottom' : 'top');
  for (const pad of model.pads) {
    const outlinePad = shapeOutline(pad.shape).map(p2);
    if (outlinePad.length < 3) continue;
    const hole = pad.drill ? drillAt(pad.center, pad.drill) : null;
    for (const layer of pad.layers) {
      const side = sideOf(layer);
      copper.push({ key: `${pad.key}@${side}`, kind: 'pad', side, outline: outlinePad, hole, exposed: true, net: pad.net, footprintId: pad.footprintId });
    }
  }
  const vias = new Map(pcb.vias.map((v) => [v.id, v]));
  const holes = new Map(pcb.holes.map((h) => [h.id, h]));
  for (const item of model.copper) {
    if (item.kind === 'pad') continue;
    const shape = shapeOutline(item.shape).map(p2);
    if (shape.length < 3) continue;
    let hole: Circle2 | null = null;
    if (item.kind === 'via') {
      const v = vias.get(item.id);
      hole = v ? drillAt(v.position, v.drill) : null;
    } else if (item.kind === 'hole') {
      const h = holes.get(item.id);
      hole = h ? drillAt(h.position, h.drill) : null;
    }
    for (const layer of item.layers) {
      const side = sideOf(layer);
      copper.push({ key: `${item.key}@${side}`, kind: item.kind, side, outline: shape, hole, exposed: item.kind === 'hole', net: item.net, footprintId: null });
    }
  }

  const silk: SilkLine3D[] = [];
  for (const s of model.silk) {
    // Board texts appear in the model as bounding capsules for DRC; they are drawn from pcb.texts below.
    if (s.footprintId === null) continue;
    const a = s.shape.poly[0]!;
    const b = s.shape.poly[s.shape.poly.length - 1]!;
    silk.push({ side: s.layer === 'B.SilkS' ? 'bottom' : 'top', a: p2(a), b: p2(b), width: toMm(s.shape.r * 2) });
  }
  const texts: SilkText3D[] = pcb.texts.map((t) => ({
    side: t.layer === 'B.SilkS' ? 'bottom' : 'top',
    text: t.text,
    position: p2(t.position),
    size: toMm(t.size),
    rotation: t.rotation,
    mirror: t.layer === 'B.SilkS',
    align: 'left',
    footprintId: null,
  }));

  const bodies: Body3D[] = [];
  const models: Model3D[] = [];
  const missingFootprints: string[] = [];
  const withoutBody: string[] = [];
  for (const placed of model.footprints) {
    const { fp, def } = placed;
    if (!def) {
      missingFootprints.push(fp.reference);
      continue;
    }
    const side: Side3D = fp.side === 'back' ? 'bottom' : 'top';
    texts.push({ side, text: fp.reference, position: p2(placed.transform(def.referenceAt)), size: 1, rotation: 0, mirror: side === 'bottom', align: 'center', footprintId: fp.id });
    for (const m of def.models ?? []) {
      const file = m.hidden ? null : kicadModelFile(m.path);
      if (!file) continue;
      models.push({ footprintId: fp.id, reference: fp.reference, file, matrix: modelWorldMatrix(placed.transform, side, copperSurfaceY(thickness, side), m), opacity: m.opacity ?? 1 });
    }
    if (def.body.length === 0) {
      withoutBody.push(fp.reference);
      continue;
    }
    for (const prim of def.body) bodies.push(placeBody(placed, prim, thickness, side));
    // Through-hole leads: through the board and out of the solder side.
    for (const pad of def.pads) {
      if (pad.kind !== 'tht' || !pad.drill) continue;
      const c = p2(placed.transform(pad.at));
      const radius = Math.min(0.5, Math.max(0.15, toMm(pad.drill) * 0.3));
      const length = thickness + LEAD_PROTRUSION_MM;
      const centerY = (side === 'top' ? -1 : 1) * (LEAD_PROTRUSION_MM / 2);
      bodies.push({
        footprintId: fp.id,
        reference: fp.reference,
        role: 'lead',
        shape: { kind: 'cylinder', radius, height: length },
        center: { x: c.x, y: centerY, z: c.y },
        yaw: 0,
        color: LEAD_COLOR,
      });
    }
  }

  return { thickness, outline, maskColor: pcb.board.maskColor, drills, copper, silk, texts, bodies, models, bounds: sceneBounds(outline, thickness, bodies), missingFootprints, withoutBody, skippedDrills };
}

function placeBody(placed: PlacedFootprint, prim: BodyPrimitive, thickness: number, side: Side3D): Body3D {
  const { fp } = placed;
  const c = p2(placed.transform(prim.center));
  // Yaw from where the footprint's local +x axis lands on the board.
  const ax = placed.transform({ x: prim.center.x + 1_000_000, y: prim.center.y });
  const dx = toMm(ax.x) - c.x;
  const dy = toMm(ax.y) - c.y;
  const yaw = Math.atan2(-dy, dx);
  const surface = copperSurfaceY(thickness, side);
  const up = side === 'top' ? 1 : -1;
  const z = toMm(prim.z);
  const base = { footprintId: fp.id, reference: fp.reference, role: 'body' as const, yaw, color: prim.color };
  switch (prim.kind) {
    case 'box': {
      const h = toMm(prim.height);
      return { ...base, shape: { kind: 'box', size: { x: toMm(prim.size.w), y: h, z: toMm(prim.size.h) } }, center: { x: c.x, y: surface + up * (z + h / 2), z: c.y } };
    }
    case 'cylinder': {
      const h = toMm(prim.height);
      return { ...base, shape: { kind: 'cylinder', radius: toMm(prim.radius), height: h }, center: { x: c.x, y: surface + up * (z + h / 2), z: c.y } };
    }
    case 'axial':
      return { ...base, shape: { kind: 'axial', radius: toMm(prim.radius), length: toMm(prim.length) }, center: { x: c.x, y: surface + up * z, z: c.y } };
  }
}

/** Half-extents of a body along world y and its horizontal bounding radius. */
function bodyExtent(b: Body3D): { halfY: number; reach: number } {
  switch (b.shape.kind) {
    case 'box':
      return { halfY: b.shape.size.y / 2, reach: Math.hypot(b.shape.size.x, b.shape.size.z) / 2 };
    case 'cylinder':
      return { halfY: b.shape.height / 2, reach: b.shape.radius };
    case 'axial':
      return { halfY: b.shape.radius, reach: Math.hypot(b.shape.length / 2, b.shape.radius) };
  }
}

function sceneBounds(outline: P2[], thickness: number, bodies: Body3D[]): Scene3D['bounds'] {
  const min = { x: Infinity, y: -thickness / 2, z: Infinity };
  const max = { x: -Infinity, y: thickness / 2, z: -Infinity };
  for (const p of outline) {
    min.x = Math.min(min.x, p.x);
    max.x = Math.max(max.x, p.x);
    min.z = Math.min(min.z, p.y);
    max.z = Math.max(max.z, p.y);
  }
  for (const b of bodies) {
    const { halfY, reach } = bodyExtent(b);
    min.x = Math.min(min.x, b.center.x - reach);
    max.x = Math.max(max.x, b.center.x + reach);
    min.z = Math.min(min.z, b.center.z - reach);
    max.z = Math.max(max.z, b.center.z + reach);
    min.y = Math.min(min.y, b.center.y - halfY);
    max.y = Math.max(max.y, b.center.y + halfY);
  }
  return { min, max };
}
