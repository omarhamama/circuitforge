import type { PcbFootprint } from '@circuitforge/core-model';
import type { FpPoint, PadDef } from './footprint-types';

/**
 * Board geometry in nanometres.
 *
 * Every copper feature is a **convex polygon swept by a radius** (a
 * Minkowski sum): a circle is one point + radius, an oval or track is a
 * segment + radius, a rectangle is four corners + 0, a rounded rectangle is
 * its inner rectangle + corner radius. Clearance between two features is
 * then exactly `distance(polygons) − rA − rB`, which keeps DRC, connectivity
 * and hit-testing on one definition.
 */

export interface Pt {
  x: number;
  y: number;
}

export interface Shape {
  /** Convex polygon, 1 (point), 2 (segment) or ≥ 3 vertices. */
  poly: Pt[];
  r: number;
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
export const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
export const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x;
export const len = (a: Pt) => Math.hypot(a.x, a.y);
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Counter-clockwise on screen (y down): (1, 0) rotated by 90° is (0, −1). */
export function rotate(p: Pt, degrees: number): Pt {
  if (degrees === 0) return { x: p.x, y: p.y };
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: clean(p.x * c + p.y * s), y: clean(-p.x * s + p.y * c) };
}

function clean(v: number): number {
  const r = Math.round(v * 1000) / 1000; // 1/1000 nm: kills trig noise, exact for right angles
  return r === 0 ? 0 : r;
}

/** Footprint-local → board coordinates: mirror (back side), rotate, translate. */
export function footprintTransform(fp: Pick<PcbFootprint, 'position' | 'rotation' | 'side'>) {
  return (p: FpPoint): Pt => {
    const m = fp.side === 'back' ? { x: -p.x, y: p.y } : p;
    const r = rotate(m, fp.rotation);
    return { x: r.x + fp.position.x, y: r.y + fp.position.y };
  };
}

/** Pad copper in footprint-local coordinates (pad rotation applied). */
export function padLocalShape(pad: PadDef): Shape {
  const { w, h } = pad.size;
  const place = (p: Pt) => add(rotate(p, pad.rotation), pad.at);
  switch (pad.shape) {
    case 'circle':
      return { poly: [{ ...pad.at }], r: Math.min(w, h) / 2 };
    case 'oval': {
      const r = Math.min(w, h) / 2;
      const half = Math.abs(w - h) / 2;
      const axis = w >= h ? { x: half, y: 0 } : { x: 0, y: half };
      return half === 0 ? { poly: [{ ...pad.at }], r } : { poly: [place({ x: -axis.x, y: -axis.y }), place(axis)], r };
    }
    case 'rect':
      return { poly: rectCorners(w / 2, h / 2).map(place), r: 0 };
    case 'roundrect': {
      const rr = Math.min(w, h) * Math.min(0.5, Math.max(0, pad.roundness ?? 0.25));
      const hw = w / 2 - rr;
      const hh = h / 2 - rr;
      if (hw <= 0 && hh <= 0) return { poly: [{ ...pad.at }], r: rr };
      if (hw <= 0) return { poly: [place({ x: 0, y: -hh }), place({ x: 0, y: hh })], r: rr };
      if (hh <= 0) return { poly: [place({ x: -hw, y: 0 }), place({ x: hw, y: 0 })], r: rr };
      return { poly: rectCorners(hw, hh).map(place), r: rr };
    }
  }
}

function rectCorners(hw: number, hh: number): Pt[] {
  return [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ];
}

export function transformShape(shape: Shape, t: (p: Pt) => Pt): Shape {
  return { poly: shape.poly.map(t), r: shape.r };
}

export const segmentShape = (a: Pt, b: Pt, width: number): Shape => ({ poly: [{ ...a }, { ...b }], r: width / 2 });
export const circleShape = (c: Pt, diameter: number): Shape => ({ poly: [{ ...c }], r: diameter / 2 });

export function shapeBox(s: Shape): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of s.poly) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { minX: minX - s.r, minY: minY - s.r, maxX: maxX + s.r, maxY: maxY + s.r };
}

export function boxesOverlap(a: Box, b: Box, margin = 0): boolean {
  return a.minX - margin <= b.maxX && b.minX - margin <= a.maxX && a.minY - margin <= b.maxY && b.minY - margin <= a.maxY;
}

export function pointSegmentDistance(p: Pt, a: Pt, b: Pt): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return dist(p, { x: a.x + t * ab.x, y: a.y + t * ab.y });
}

function orient(a: Pt, b: Pt, c: Pt): number {
  const v = cross(sub(b, a), sub(c, a));
  return Math.abs(v) < 1e-6 ? 0 : Math.sign(v);
}

export function segmentsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  const onSeg = (p: Pt, q: Pt, r: Pt) => Math.min(p.x, r.x) - 1e-6 <= q.x && q.x <= Math.max(p.x, r.x) + 1e-6 && Math.min(p.y, r.y) - 1e-6 <= q.y && q.y <= Math.max(p.y, r.y) + 1e-6;
  if (o1 === 0 && onSeg(a, c, b)) return true;
  if (o2 === 0 && onSeg(a, d, b)) return true;
  if (o3 === 0 && onSeg(c, a, d)) return true;
  if (o4 === 0 && onSeg(c, b, d)) return true;
  return false;
}

export function segmentSegmentDistance(a: Pt, b: Pt, c: Pt, d: Pt): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}

/** Point inside a convex polygon (either winding), boundary included. */
export function pointInConvex(p: Pt, poly: Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const s = orient(poly[i]!, poly[(i + 1) % poly.length]!, p);
    if (s === 0) continue;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function edges(poly: Pt[]): [Pt, Pt][] {
  if (poly.length === 1) return [[poly[0]!, poly[0]!]];
  if (poly.length === 2) return [[poly[0]!, poly[1]!]];
  return poly.map((p, i) => [p, poly[(i + 1) % poly.length]!] as [Pt, Pt]);
}

/** Euclidean distance between two convex polygons (0 when they overlap). */
export function polygonDistance(a: Pt[], b: Pt[]): number {
  if (a.length >= 3 && pointInConvex(b[0]!, a)) return 0;
  if (b.length >= 3 && pointInConvex(a[0]!, b)) return 0;
  let best = Infinity;
  for (const [p, q] of edges(a)) {
    for (const [r, s] of edges(b)) {
      best = Math.min(best, segmentSegmentDistance(p, q, r, s));
      if (best === 0) return 0;
    }
  }
  return best;
}

/** Copper-to-copper gap; ≤ 0 means touching or overlapping. */
export function shapeGap(a: Shape, b: Shape): number {
  return polygonDistance(a.poly, b.poly) - a.r - b.r;
}

/** Distance from a shape's edge to a polyline/polygon outline (gap ≤ 0 = crosses it). */
export function shapeToOutlineGap(s: Shape, outline: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    best = Math.min(best, polygonDistance(s.poly, [a, b]));
  }
  return best - s.r;
}

/** Even-odd point-in-polygon for arbitrary (possibly concave) outlines. */
export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function polygonArea(poly: Pt[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) s += cross(poly[i]!, poly[(i + 1) % poly.length]!);
  return s / 2;
}

/** Closest points between two shapes' skeletons (for marker placement). */
export function gapLocation(a: Shape, b: Shape): Pt {
  let best = { d: Infinity, p: a.poly[0]! };
  const consider = (p: Pt, q: Pt, r: Pt, s: Pt) => {
    for (const [pt, seg] of [
      [p, [r, s]],
      [q, [r, s]],
      [r, [p, q]],
      [s, [p, q]],
    ] as [Pt, [Pt, Pt]][]) {
      const d = pointSegmentDistance(pt, seg[0], seg[1]);
      if (d < best.d) {
        const ab = sub(seg[1], seg[0]);
        const l2 = dot(ab, ab);
        const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, dot(sub(pt, seg[0]), ab) / l2));
        const foot = { x: seg[0].x + t * ab.x, y: seg[0].y + t * ab.y };
        best = { d, p: { x: (pt.x + foot.x) / 2, y: (pt.y + foot.y) / 2 } };
      }
    }
  };
  for (const [p, q] of edges(a.poly)) for (const [r, s] of edges(b.poly)) consider(p, q, r, s);
  return best.p;
}

/**
 * Boundary of a shape (convex polygon ⊕ disk) as a simple polygon with
 * positive signed area: offset edges joined by arcs, each arc split into
 * steps of at most `maxStep` degrees. Empty for zero-area shapes.
 */
export function shapeOutline(s: Shape, maxStep = 15): Pt[] {
  const { r } = s;
  let poly = s.poly;
  if (r <= 0) return poly.length >= 3 ? poly.map((p) => ({ ...p })) : [];
  const step = (maxStep * Math.PI) / 180;
  if (poly.length === 1) {
    const c = poly[0]!;
    const n = Math.max(8, Math.ceil((2 * Math.PI) / step));
    return Array.from({ length: n }, (_, i) => ({ x: c.x + r * Math.cos((2 * Math.PI * i) / n), y: c.y + r * Math.sin((2 * Math.PI * i) / n) }));
  }
  if (poly.length > 2 && polygonArea(poly) < 0) poly = [...poly].reverse();
  const normal = (a: Pt, b: Pt) => {
    const l = dist(a, b) || 1;
    return Math.atan2(-(b.x - a.x) / l, (b.y - a.y) / l);
  };
  const out: Pt[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const v = poly[i]!;
    const from = normal(poly[(i - 1 + n) % n]!, v);
    let sweep = normal(v, poly[(i + 1) % n]!) - from;
    while (sweep < 0) sweep += 2 * Math.PI;
    // Collinear vertices (and trig noise around them) contribute one point.
    if (sweep < 1e-9 || sweep > 2 * Math.PI - 1e-9) sweep = 0;
    const k = sweep === 0 ? 0 : Math.ceil(sweep / step);
    for (let j = 0; j <= k; j++) {
      const a = from + (k === 0 ? 0 : (sweep * j) / k);
      out.push({ x: v.x + r * Math.cos(a), y: v.y + r * Math.sin(a) });
    }
  }
  return out;
}

export function shapeCenter(s: Shape): Pt {
  const n = s.poly.length;
  return { x: s.poly.reduce((v, p) => v + p.x, 0) / n, y: s.poly.reduce((v, p) => v + p.y, 0) / n };
}

/** Uniform-grid spatial hash over boxes. */
export class BoxHash<T> {
  private readonly cells = new Map<string, T[]>();
  constructor(private readonly cell: number) {}

  insert(box: Box, item: T): void {
    for (let x = Math.floor(box.minX / this.cell); x <= Math.floor(box.maxX / this.cell); x++) {
      for (let y = Math.floor(box.minY / this.cell); y <= Math.floor(box.maxY / this.cell); y++) {
        const k = `${x},${y}`;
        const list = this.cells.get(k);
        if (list) list.push(item);
        else this.cells.set(k, [item]);
      }
    }
  }

  query(box: Box): Set<T> {
    const out = new Set<T>();
    for (let x = Math.floor(box.minX / this.cell); x <= Math.floor(box.maxX / this.cell); x++) {
      for (let y = Math.floor(box.minY / this.cell); y <= Math.floor(box.maxY / this.cell); y++) {
        for (const item of this.cells.get(`${x},${y}`) ?? []) out.add(item);
      }
    }
    return out;
  }
}
