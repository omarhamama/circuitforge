import type { ComponentInstance, Point } from '@circuitforge/core-model';
import type { ComponentDefinition, Fill, SymbolPrimitive } from '@circuitforge/component-library';
import { pinTowardWorld, toWorld, transformLocal } from '@circuitforge/schematic-engine';

/** World-space drawing shapes derived from a symbol and its placement. */
export type Shape =
  | { type: 'polyline'; points: Point[]; closed: boolean; fill: Fill; width: number }
  | { type: 'circle'; cx: number; cy: number; r: number; fill: Fill }
  /** Clockwise (screen) from start to end, degrees. */
  | { type: 'arc'; cx: number; cy: number; r: number; start: number; end: number }
  | { type: 'text'; x: number; y: number; text: string; size: number; align: 'left' | 'center' | 'right'; role: 'symbol' | 'reference' | 'value' };

export const STROKE_WIDTH = 1.5;

function transformArc(start: number, end: number, rotation: number, mirror: boolean): [number, number] {
  // Mirror x -> -x maps angle θ to 180-θ and reverses the sweep direction.
  let s = start;
  let e = end;
  if (mirror) [s, e] = [180 - end, 180 - start];
  return [s + rotation, e + rotation];
}

function primitiveShapes(p: SymbolPrimitive, inst: Pick<ComponentInstance, 'position' | 'rotation' | 'mirror'>): Shape[] {
  switch (p.type) {
    case 'polyline':
      return [
        {
          type: 'polyline',
          points: p.points.map(([x, y]) => toWorld({ x, y }, inst)),
          closed: p.closed ?? false,
          fill: p.fill ?? 'none',
          width: p.width ?? STROKE_WIDTH,
        },
      ];
    case 'rect': {
      const corners: [number, number][] = [
        [p.x, p.y],
        [p.x + p.w, p.y],
        [p.x + p.w, p.y + p.h],
        [p.x, p.y + p.h],
      ];
      return [{ type: 'polyline', points: corners.map(([x, y]) => toWorld({ x, y }, inst)), closed: true, fill: p.fill ?? 'none', width: STROKE_WIDTH }];
    }
    case 'circle': {
      const c = toWorld({ x: p.cx, y: p.cy }, inst);
      return [{ type: 'circle', cx: c.x, cy: c.y, r: p.r, fill: p.fill ?? 'none' }];
    }
    case 'arc': {
      const c = toWorld({ x: p.cx, y: p.cy }, inst);
      const [start, end] = transformArc(p.start, p.end, inst.rotation, inst.mirror);
      return [{ type: 'arc', cx: c.x, cy: c.y, r: p.r, start, end }];
    }
    case 'text': {
      const at = toWorld({ x: p.x, y: p.y }, inst);
      return [{ type: 'text', x: at.x, y: at.y, text: p.text, size: p.size, align: worldAlign(p.align ?? 'center', inst), role: 'symbol' }];
    }
  }
}

/**
 * Text stays upright, so its alignment follows the local x axis: mirroring or
 * a half turn swaps left and right. On a quarter turn the local x axis is
 * vertical and the text is centred on its anchor.
 */
function worldAlign(align: 'left' | 'center' | 'right', inst: Pick<ComponentInstance, 'rotation' | 'mirror'>): 'left' | 'center' | 'right' {
  if (align === 'center') return align;
  if (inst.rotation === 90 || inst.rotation === 270) return 'center';
  const flipped = inst.mirror !== (inst.rotation === 180);
  return flipped ? (align === 'left' ? 'right' : 'left') : align;
}

/** World-space shapes for arbitrary symbol primitives of a placed part (indicator overlays). */
export function placedShapes(primitives: SymbolPrimitive[], inst: Pick<ComponentInstance, 'position' | 'rotation' | 'mirror'>): Shape[] {
  return primitives.flatMap((p) => primitiveShapes(p, inst));
}

/** Body + pin lines of a placed symbol (no reference/value text). */
export function symbolShapes(def: ComponentDefinition, inst: ComponentInstance): Shape[] {
  const out: Shape[] = [];
  for (const p of def.symbol.primitives) out.push(...primitiveShapes(p, inst));
  for (const cond of def.symbol.conditional ?? []) {
    const value = inst.properties[cond.param] ?? def.parameters.find((x) => x.key === cond.param)?.default;
    if (value === cond.value) for (const p of cond.primitives) out.push(...primitiveShapes(p, inst));
  }
  def.pins.forEach((pin, i) => {
    const at = inst.pins[i]?.position ?? toWorld(pin.position, inst);
    const dir = pinTowardWorld(pin, inst.rotation, inst.mirror);
    out.push({
      type: 'polyline',
      points: [at, { x: at.x + dir.x * pin.length, y: at.y + dir.y * pin.length }],
      closed: false,
      fill: 'none',
      width: STROKE_WIDTH,
    });
  });
  return out;
}

/** Reference/value text kept upright; side-aligned when the symbol is rotated. */
export function labelShapes(def: ComponentDefinition, inst: ComponentInstance): Shape[] {
  const out: Shape[] = [];
  const place = (local: Point, text: string, role: 'reference' | 'value') => {
    if (!text) return;
    const offset = transformLocal(local, inst.rotation, inst.mirror);
    const horizontal = Math.abs(offset.x) > Math.abs(offset.y) + 0.5;
    const align = horizontal ? (offset.x > 0 ? 'left' : 'right') : 'center';
    const x = inst.position.x + offset.x + (horizontal ? (offset.x > 0 ? -6 : 6) : 0);
    out.push({ type: 'text', x, y: inst.position.y + offset.y, text, size: role === 'reference' ? 10 : 9, align, role });
  };
  if (!def.symbol.hideReference) place(def.symbol.referencePosition, inst.reference, 'reference');
  if (!def.symbol.hideValue) place(def.symbol.valuePosition, inst.value, 'value');
  return out;
}
