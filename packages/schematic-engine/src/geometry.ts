import { pinId, type ComponentInstance, type PinInstance, type Point, type Rotation } from '@circuitforge/core-model';
import type { ComponentDefinition, PinDefinition, SymbolPrimitive } from '@circuitforge/component-library';

/**
 * Canonical schematic geometry. Rendering, hit-testing, connectivity and
 * serialization all go through these functions, so a pin is always exactly
 * where it is drawn and where wires connect to it.
 *
 * Local -> world: mirror (x -> -x) first, then rotate clockwise on screen
 * (y axis points down), then translate by the instance position.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const EPSILON = 1e-6;

export function transformLocal(p: Point, rotation: Rotation, mirror: boolean): Point {
  const x = mirror ? -p.x : p.x;
  const y = p.y;
  switch (rotation) {
    case 0:
      return { x, y };
    case 90:
      return { x: -y, y: x };
    case 180:
      return { x: -x, y: -y };
    case 270:
      return { x: y, y: -x };
  }
}

export function toWorld(p: Point, instance: Pick<ComponentInstance, 'position' | 'rotation' | 'mirror'>): Point {
  const t = transformLocal(p, instance.rotation, instance.mirror);
  return { x: clean(t.x + instance.position.x), y: clean(t.y + instance.position.y) };
}

/** Avoid -0 and floating noise in derived coordinates. */
function clean(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

export function computePinPositions(
  def: ComponentDefinition,
  instance: Pick<ComponentInstance, 'id' | 'position' | 'rotation' | 'mirror'>,
): PinInstance[] {
  return def.pins.map((p) => ({
    id: pinId(instance.id, p.number),
    number: p.number,
    name: p.name,
    position: toWorld(p.position, instance),
  }));
}

const DIRECTION_VECTORS: Record<PinDefinition['toward'], Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

/** World-space unit vector from a pin's connection point toward the body. */
export function pinTowardWorld(pin: PinDefinition, rotation: Rotation, mirror: boolean): Point {
  return transformLocal(DIRECTION_VECTORS[pin.toward], rotation, mirror);
}

export function rotatePoint(p: Point, center: Point, degrees: 90 | 180 | 270): Point {
  const local = { x: p.x - center.x, y: p.y - center.y };
  const r = transformLocal(local, degrees, false);
  return { x: clean(r.x + center.x), y: clean(r.y + center.y) };
}

export function mirrorPointX(p: Point, centerX: number): Point {
  return { x: clean(2 * centerX - p.x), y: p.y };
}

export function addRotation(a: Rotation, b: number): Rotation {
  return ((((a + b) % 360) + 360) % 360) as Rotation;
}

export function snapToGrid(p: Point, grid: number): Point {
  return { x: clean(Math.round(p.x / grid) * grid), y: clean(Math.round(p.y / grid) * grid) };
}

export function pointsEqual(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < EPSILON && Math.abs(a.y - b.y) < EPSILON;
}

export function pointKey(p: Point): string {
  return `${clean(p.x)},${clean(p.y)}`;
}

/** True when p lies on segment ab (endpoints included). */
export function pointOnSegment(p: Point, a: Point, b: Point, tolerance = EPSILON): boolean {
  if (p.x < Math.min(a.x, b.x) - tolerance || p.x > Math.max(a.x, b.x) + tolerance) return false;
  if (p.y < Math.min(a.y, b.y) - tolerance || p.y > Math.max(a.y, b.y) + tolerance) return false;
  return distancePointToSegment(p, a, b) <= tolerance;
}

/** True when p lies strictly inside segment ab (not at an endpoint). */
export function pointInSegmentInterior(p: Point, a: Point, b: Point): boolean {
  return pointOnSegment(p, a, b) && !pointsEqual(p, a) && !pointsEqual(p, b);
}

export function distancePointToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function isOrthogonal(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < EPSILON || Math.abs(a.y - b.y) < EPSILON;
}

// ---------------------------------------------------------------------------
// Rectangles

export function rectFromPoints(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function expandRect(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by };
}

export function unionRect(a: Rect | null, b: Rect): Rect {
  if (!a) return { ...b };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export function rectContainsPoint(r: Rect, p: Point): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

export function rectContainsRect(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

export function segmentIntersectsRect(a: Point, b: Point, r: Rect): boolean {
  if (rectContainsPoint(r, a) || rectContainsPoint(r, b)) return true;
  if (!rectsIntersect(rectFromPoints(a, b), r)) return false;
  // Orthogonal segments: bounding box overlap is sufficient.
  if (isOrthogonal(a, b)) return true;
  const corners: Point[] = [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ];
  const side = (p: Point) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
  const sides = new Set(corners.map(side));
  return sides.size > 1 || sides.has(0);
}

// ---------------------------------------------------------------------------
// Symbol bounds

const boundsCache = new WeakMap<ComponentDefinition, Rect>();

/** Local-space bounding box of a symbol body and its pins. */
export function symbolLocalBounds(def: ComponentDefinition): Rect {
  const cached = boundsCache.get(def);
  if (cached) return cached;
  let r: Rect | null = null;
  const add = (x: number, y: number) => {
    r = unionRect(r, { x, y, w: 0, h: 0 });
  };
  const primitives: SymbolPrimitive[] = [...def.symbol.primitives, ...(def.symbol.conditional ?? []).flatMap((c) => c.primitives)];
  for (const p of primitives) {
    switch (p.type) {
      case 'polyline':
        for (const [x, y] of p.points) add(x, y);
        break;
      case 'rect':
        add(p.x, p.y);
        add(p.x + p.w, p.y + p.h);
        break;
      case 'circle':
      case 'arc':
        add(p.cx - p.r, p.cy - p.r);
        add(p.cx + p.r, p.cy + p.r);
        break;
      case 'text':
        add(p.x - p.size / 2, p.y - p.size / 2);
        add(p.x + p.size / 2, p.y + p.size / 2);
        break;
    }
  }
  for (const pin of def.pins) add(pin.position.x, pin.position.y);
  const result: Rect = expandRect(r ?? { x: -10, y: -10, w: 20, h: 20 }, 2);
  boundsCache.set(def, result);
  return result;
}

export function componentWorldBounds(def: ComponentDefinition, instance: Pick<ComponentInstance, 'position' | 'rotation' | 'mirror'>): Rect {
  const b = symbolLocalBounds(def);
  const a = toWorld({ x: b.x, y: b.y }, instance);
  const c = toWorld({ x: b.x + b.w, y: b.y + b.h }, instance);
  return rectFromPoints(a, c);
}
