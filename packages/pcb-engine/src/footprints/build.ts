/**
 * Shared helpers for the parametric footprint generators.
 *
 * Generators describe a footprint in MILLIMETRES (a `FootprintDraft`, same
 * shape as `FootprintDef`); `finalize` clips the silkscreen away from the
 * pads, derives the courtyard and the reference position, and converts every
 * length to integer nanometres.
 *
 * Geometry is our own (IPC-7351 nominal-density style land patterns built
 * from standard package dimensions); no third-party CAD data is used.
 */
import type { BodyPrimitive, FootprintDef, FpGraphic, FpPoint, PadDef, PadShape } from '../footprint-types';

/** Millimetres → integer nanometres (never returns -0). */
export const mm = (v: number): number => Math.round(v * 1e6) || 0;

export const FOOTPRINT_SOURCE =
  'CircuitForge generated footprint (nominal dimensions; verify against the part datasheet before fabrication)';

/** Silkscreen line width (mm). */
export const SILK_W = 0.12;
/** Fabrication-layer line width (mm). */
export const FAB_W = 0.1;
/** Minimum gap between the edge of a silk stroke and pad copper (mm). */
export const SILK_CLEARANCE = 0.15;
/** Offset of the silk outline outside the fab body outline (mm). */
export const SILK_OFFSET = 0.12;
/** Courtyard margin around pads and body (mm). */
export const COURTYARD_MARGIN = 0.25;
/** Total radius of a filled pin-1 dot (radius + half stroke, mm). */
export const DOT_R = 0.16;

/** Courtyard edges are rounded outward to this grid (nm). */
const COURTYARD_GRID_NM = 10_000;
/** Distance from the courtyard top edge to the reference text anchor (mm). */
const REFERENCE_GAP = 0.8;
/** Silk segments shortened by pad clipping are dropped below this length (mm). */
const MIN_CLIPPED_SILK = 0.3;
/** Extra safety added to the clipping keep-out (mm). */
const CLIP_EPS = 0.005;

// Colours for the simplified 3D bodies.
export const COLOR = {
  epoxy: '#1a1a1a',
  tin: '#c8c8c8',
  gold: '#d4af37',
  chipResistor: '#1c1c1c',
  mlcc: '#b58e5a',
  ferrite: '#3a3a3a',
  ledPackage: '#f0f0ea',
  ledLens: '#d93a2e',
  axialResistor: '#d2b48c',
  glass: '#e07b39',
  band: '#202020',
  bandLight: '#d0d0d0',
  ceramicDisc: '#d4892a',
  electrolytic: '#1d2a4d',
  electrolyticTop: '#a8a8a8',
  trimmer: '#2f5fb3',
  brass: '#d9c27a',
  switchBody: '#b5b5b5',
  terminalBlock: '#2e8b57',
} as const;

export interface FootprintDraft {
  name: string;
  description: string;
  keywords: string[];
  /** All lengths in mm. */
  pads: PadDef[];
  silk: FpGraphic[];
  fab: FpGraphic[];
  body: BodyPrimitive[];
  /** Make the courtyard symmetric about the origin (default false). */
  symmetricCourtyard?: boolean;
}

// ---------------------------------------------------------------------------
// Pads

export function smdPad(number: string, x: number, y: number, w: number, h: number, shape: PadShape = 'roundrect', roundness = 0.25): PadDef {
  const pad: PadDef = { number, kind: 'smd', shape, at: { x, y }, size: { w, h }, rotation: 0 };
  if (shape === 'roundrect') pad.roundness = roundness;
  return pad;
}

export function thtPad(number: string, x: number, y: number, w: number, h: number, drill: number, shape: PadShape): PadDef {
  return { number, kind: 'tht', shape, at: { x, y }, size: { w, h }, rotation: 0, drill };
}

// ---------------------------------------------------------------------------
// Graphics

export const pt = (x: number, y: number): FpPoint => ({ x, y });

export function line(ax: number, ay: number, bx: number, by: number, width: number): FpGraphic {
  return { kind: 'line', a: pt(ax, ay), b: pt(bx, by), width };
}

/** Polyline as individual line segments (closed = add the segment back to the first point). */
export function polyline(points: [number, number][], width: number, closed = false): FpGraphic[] {
  const out: FpGraphic[] = [];
  const n = points.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    if (a && b) out.push(line(a[0], a[1], b[0], b[1], width));
  }
  return out;
}

export function rectOutline(x1: number, y1: number, x2: number, y2: number, width: number): FpGraphic[] {
  return polyline([[x1, y1], [x2, y1], [x2, y2], [x1, y2]], width, true);
}

/** Rectangle outline with the top-left corner chamfered (pin-1 corner on fab drawings). */
export function chamferedOutline(x1: number, y1: number, x2: number, y2: number, chamfer: number, width: number): FpGraphic[] {
  return polyline([[x1 + chamfer, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1 + chamfer]], width, true);
}

export function circle(cx: number, cy: number, radius: number, width: number, fill = false): FpGraphic {
  return { kind: 'circle', center: pt(cx, cy), radius, width, fill };
}

/** Filled silk dot whose total radius (radius + half stroke) is DOT_R. */
export function silkDot(cx: number, cy: number): FpGraphic {
  return circle(cx, cy, DOT_R - SILK_W / 2, SILK_W, true);
}

/**
 * Arc drawn counter-clockwise (on screen) from `start` to `end` degrees.
 * Normalised so that -360 < start < end <= 360 and end - start <= 360.
 */
export function arc(cx: number, cy: number, radius: number, start: number, end: number, width: number): FpGraphic {
  let s = start % 360;
  let e = end;
  while (e <= s) e += 360;
  while (e - s > 360) e -= 360;
  if (e > 360) {
    s -= 360;
    e -= 360;
  }
  return { kind: 'arc', center: pt(cx, cy), radius, start: round3(s), end: round3(e), width };
}

/** Point on a circle at `deg` (counter-clockwise on screen, y down). */
export function polar(cx: number, cy: number, r: number, deg: number): FpPoint {
  const t = (deg * Math.PI) / 180;
  return pt(cx + r * Math.cos(t), cy - r * Math.sin(t));
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** Format a mm value for descriptions (trims float noise). */
export const fmt = (v: number): string => String(Math.round(v * 1e4) / 1e4 || 0);

/** "+" sign made of two silk lines. */
export function plusSign(cx: number, cy: number, arm: number, width: number): FpGraphic[] {
  return [line(cx - arm, cy, cx + arm, cy, width), line(cx, cy - arm, cx, cy + arm, width)];
}

// ---------------------------------------------------------------------------
// 3D body primitives

export function box3d(cx: number, cy: number, w: number, h: number, z: number, height: number, color: string): BodyPrimitive {
  return { kind: 'box', center: pt(cx, cy), size: { w, h }, z, height, color };
}

export function cylinder3d(cx: number, cy: number, radius: number, z: number, height: number, color: string): BodyPrimitive {
  return { kind: 'cylinder', center: pt(cx, cy), radius, z, height, color };
}

export function axial3d(cx: number, cy: number, radius: number, length: number, z: number, color: string): BodyPrimitive {
  return { kind: 'axial', center: pt(cx, cy), radius, length, z, color };
}

// ---------------------------------------------------------------------------
// Bounding boxes (mm)

export interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const EMPTY: Box = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };

function union(a: Box, b: Box): Box {
  return { x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) };
}

function inflate(b: Box, d: number): Box {
  return { x1: b.x1 - d, y1: b.y1 - d, x2: b.x2 + d, y2: b.y2 + d };
}

function pointsBox(points: FpPoint[], pad: number): Box {
  let b = EMPTY;
  for (const p of points) b = union(b, { x1: p.x - pad, y1: p.y - pad, x2: p.x + pad, y2: p.y + pad });
  return b;
}

/** Copper bounding box of a pad (rotation-aware, conservative for rounded shapes). */
export function padBox(p: PadDef): Box {
  const t = (p.rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(t));
  const s = Math.abs(Math.sin(t));
  const ex = (p.size.w / 2) * c + (p.size.h / 2) * s;
  const ey = (p.size.w / 2) * s + (p.size.h / 2) * c;
  return { x1: p.at.x - ex, y1: p.at.y - ey, x2: p.at.x + ex, y2: p.at.y + ey };
}

/** Sweep angles of an arc graphic: endpoints plus every axis crossing in between. */
function arcExtremeAngles(start: number, end: number): number[] {
  const angles = [start, end];
  for (let k = Math.ceil(start / 90) * 90; k < end; k += 90) angles.push(k);
  return angles;
}

export function graphicBox(g: FpGraphic): Box {
  switch (g.kind) {
    case 'line':
      return pointsBox([g.a, g.b], g.width / 2);
    case 'circle':
      return inflate({ x1: g.center.x, y1: g.center.y, x2: g.center.x, y2: g.center.y }, g.radius + g.width / 2);
    case 'arc':
      return pointsBox(
        arcExtremeAngles(g.start, g.end).map((a) => polar(g.center.x, g.center.y, g.radius, a)),
        g.width / 2,
      );
    case 'poly':
      return pointsBox(g.points, g.width / 2);
  }
}

function bodyBox(b: BodyPrimitive): Box {
  switch (b.kind) {
    case 'box':
      return { x1: b.center.x - b.size.w / 2, y1: b.center.y - b.size.h / 2, x2: b.center.x + b.size.w / 2, y2: b.center.y + b.size.h / 2 };
    case 'cylinder':
      return inflate({ x1: b.center.x, y1: b.center.y, x2: b.center.x, y2: b.center.y }, b.radius);
    case 'axial':
      return { x1: b.center.x - b.length / 2, y1: b.center.y - b.radius, x2: b.center.x + b.length / 2, y2: b.center.y + b.radius };
  }
}

// ---------------------------------------------------------------------------
// Silk clipping

/** Parameter interval [t0, t1] of segment a→b that lies inside `box`, or null. */
function segmentInBox(a: FpPoint, b: FpPoint, box: Box): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (!clip(-dx, a.x - box.x1)) return null;
  if (!clip(dx, box.x2 - a.x)) return null;
  if (!clip(-dy, a.y - box.y1)) return null;
  if (!clip(dy, box.y2 - a.y)) return null;
  return t0 < t1 ? [t0, t1] : null;
}

/**
 * Remove the parts of silk LINES that come closer than SILK_CLEARANCE to any
 * pad's copper bounding box (accounting for the stroke width). Circles, arcs
 * and polygons are placed clear of the pads by construction (and checked by
 * the tests).
 */
export function clipSilk(silk: FpGraphic[], pads: PadDef[]): FpGraphic[] {
  const out: FpGraphic[] = [];
  for (const g of silk) {
    if (g.kind !== 'line') {
      out.push(g);
      continue;
    }
    const keepOut = pads.map((p) => inflate(padBox(p), SILK_CLEARANCE + g.width / 2 + CLIP_EPS));
    let intervals: [number, number][] = [[0, 1]];
    let clipped = false;
    for (const k of keepOut) {
      const hit = segmentInBox(g.a, g.b, k);
      if (!hit) continue;
      clipped = true;
      const [h0, h1] = hit;
      const next: [number, number][] = [];
      for (const [s, e] of intervals) {
        if (h1 <= s || h0 >= e) {
          next.push([s, e]);
          continue;
        }
        if (h0 > s) next.push([s, h0]);
        if (h1 < e) next.push([h1, e]);
      }
      intervals = next;
    }
    if (!clipped) {
      out.push(g);
      continue;
    }
    const len = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
    for (const [s, e] of intervals) {
      if ((e - s) * len < MIN_CLIPPED_SILK) continue;
      const at = (t: number) => pt(g.a.x + (g.b.x - g.a.x) * t, g.a.y + (g.b.y - g.a.y) * t);
      const a = at(s);
      const b = at(e);
      out.push(line(a.x, a.y, b.x, b.y, g.width));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Unit conversion

const nmPoint = (p: FpPoint): FpPoint => ({ x: mm(p.x), y: mm(p.y) });

function nmPad(p: PadDef): PadDef {
  const out: PadDef = {
    number: p.number,
    kind: p.kind,
    shape: p.shape,
    at: nmPoint(p.at),
    size: { w: mm(p.size.w), h: mm(p.size.h) },
    rotation: p.rotation,
  };
  if (p.roundness !== undefined) out.roundness = p.roundness;
  if (p.drill !== undefined) out.drill = mm(p.drill);
  return out;
}

function nmGraphic(g: FpGraphic): FpGraphic {
  switch (g.kind) {
    case 'line':
      return { kind: 'line', a: nmPoint(g.a), b: nmPoint(g.b), width: mm(g.width) };
    case 'circle':
      return { kind: 'circle', center: nmPoint(g.center), radius: mm(g.radius), width: mm(g.width), fill: g.fill };
    case 'arc':
      return { kind: 'arc', center: nmPoint(g.center), radius: mm(g.radius), start: g.start, end: g.end, width: mm(g.width) };
    case 'poly':
      return { kind: 'poly', points: g.points.map(nmPoint), width: mm(g.width), fill: g.fill };
  }
}

function nmBody(b: BodyPrimitive): BodyPrimitive {
  switch (b.kind) {
    case 'box':
      return { kind: 'box', center: nmPoint(b.center), size: { w: mm(b.size.w), h: mm(b.size.h) }, z: mm(b.z), height: mm(b.height), color: b.color };
    case 'cylinder':
      return { kind: 'cylinder', center: nmPoint(b.center), radius: mm(b.radius), z: mm(b.z), height: mm(b.height), color: b.color };
    case 'axial':
      return { kind: 'axial', center: nmPoint(b.center), radius: mm(b.radius), length: mm(b.length), z: mm(b.z), color: b.color };
  }
}

const floorGrid = (nm: number) => Math.floor(nm / COURTYARD_GRID_NM) * COURTYARD_GRID_NM || 0;
const ceilGrid = (nm: number) => Math.ceil(nm / COURTYARD_GRID_NM) * COURTYARD_GRID_NM || 0;

/**
 * Clip silk, compute the courtyard (pads ∪ fab ∪ 3D body, + margin, ∪ silk;
 * edges on a 0.01 mm grid) and the reference position, then convert to nm.
 */
export function finalize(d: FootprintDraft): FootprintDef {
  const silk = clipSilk(d.silk, d.pads);
  let b = EMPTY;
  for (const p of d.pads) b = union(b, padBox(p));
  for (const g of d.fab) b = union(b, graphicBox(g));
  for (const p of d.body) b = union(b, bodyBox(p));
  b = inflate(b, COURTYARD_MARGIN);
  for (const g of silk) b = union(b, graphicBox(g));
  if (d.symmetricCourtyard) {
    const ex = Math.max(-b.x1, b.x2);
    const ey = Math.max(-b.y1, b.y2);
    b = { x1: -ex, y1: -ey, x2: ex, y2: ey };
  }
  const x1 = floorGrid(mm(b.x1));
  const y1 = floorGrid(mm(b.y1));
  const x2 = ceilGrid(mm(b.x2));
  const y2 = ceilGrid(mm(b.y2));
  return {
    name: d.name,
    description: d.description,
    keywords: d.keywords,
    pads: d.pads.map(nmPad),
    silk: silk.map(nmGraphic),
    fab: d.fab.map(nmGraphic),
    courtyard: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 },
    body: d.body.map(nmBody),
    referenceAt: { x: Math.round((x1 + x2) / 2) || 0, y: y1 - mm(REFERENCE_GAP) },
    source: FOOTPRINT_SOURCE,
  };
}

/**
 * Pad positions for a dual-row package (SOIC/SSOP/DIP): pins 1..n/2 down the
 * left row (x = -rowX) from top to bottom, then n/2+1..n up the right row,
 * i.e. counter-clockwise viewed from the top with pin 1 at the top-left.
 */
export function dualRowPositions(pins: number, pitch: number, rowX: number): { number: string; x: number; y: number }[] {
  const k = pins / 2;
  const out: { number: string; x: number; y: number }[] = [];
  for (let i = 0; i < k; i++) out.push({ number: String(i + 1), x: -rowX, y: (i - (k - 1) / 2) * pitch });
  for (let j = 0; j < k; j++) out.push({ number: String(k + j + 1), x: rowX, y: ((k - 1) / 2 - j) * pitch });
  return out;
}
