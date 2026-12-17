import type { PinInstance, Point, Sheet, Wire } from '@circuitforge/core-model';
import type { ComponentLibrary } from '@circuitforge/component-library';
import {
  componentWorldBounds,
  distancePointToSegment,
  expandRect,
  rectContainsPoint,
  rectContainsRect,
  rectFromPoints,
  rectsIntersect,
  segmentIntersectsRect,
  type Rect,
} from './geometry';
import { emptySelection, type Selection, type SelectionKind } from './operations';
import { SpatialHash } from './spatial';

export interface HitTarget {
  kind: SelectionKind;
  id: string;
}

type Indexed = { kind: SelectionKind; id: string; bounds: Rect };

export function textBounds(text: string, fontSize: number, at: Point): Rect {
  const lines = text.split('\n');
  const width = Math.max(...lines.map((l) => l.length), 1) * fontSize * 0.6;
  return { x: at.x, y: at.y - fontSize, w: width, h: fontSize * 1.25 * lines.length };
}

/** Net label tag geometry (shared by renderers and hit-testing). */
export const LABEL_FONT_SIZE = 10;
export const LABEL_HALF_HEIGHT = 7;

export function labelWidth(name: string): number {
  return name.length * 6.2 + 14;
}

/** Labels extend to the right of their anchor (rotation 0/90) or to the left (180/270). */
export function labelBounds(name: string, at: Point, rotation = 0): Rect {
  const w = labelWidth(name);
  const left = rotation === 180 || rotation === 270;
  return { x: left ? at.x - w - 2 : at.x - 2, y: at.y - LABEL_HALF_HEIGHT - 1, w: w + 4, h: LABEL_HALF_HEIGHT * 2 + 2 };
}

export const PROBE_RADIUS = 9;

export function probeBounds(at: Point): Rect {
  // The probe marker is drawn up and to the right of its tip.
  return { x: at.x - 2, y: at.y - 26, w: 26, h: 28 };
}

/**
 * Spatial index over one sheet for hit-testing and box selection. Build once
 * per sheet object (sheets are immutable, so identity == version).
 */
export class SheetIndex {
  private readonly hash = new SpatialHash<Indexed>(60);
  private readonly items: Indexed[] = [];
  private readonly pins = new SpatialHash<{ componentId: string; pin: PinInstance }>(40);

  constructor(
    readonly sheet: Sheet,
    library: ComponentLibrary,
  ) {
    const add = (item: Indexed) => {
      this.items.push(item);
      this.hash.insert(item.bounds, item);
    };
    for (const c of sheet.components) {
      const def = library.get(c.type);
      const bounds = def ? componentWorldBounds(def, c) : { x: c.position.x - 10, y: c.position.y - 10, w: 20, h: 20 };
      add({ kind: 'components', id: c.id, bounds });
      for (const pin of c.pins) this.pins.insert({ x: pin.position.x, y: pin.position.y, w: 0, h: 0 }, { componentId: c.id, pin });
    }
    for (const w of sheet.wires) add({ kind: 'wires', id: w.id, bounds: rectFromPoints(w.start, w.end) });
    for (const l of sheet.labels) add({ kind: 'labels', id: l.id, bounds: labelBounds(l.name, l.position, l.rotation) });
    for (const j of sheet.junctions) add({ kind: 'junctions', id: j.id, bounds: { x: j.position.x - 4, y: j.position.y - 4, w: 8, h: 8 } });
    for (const t of sheet.texts) add({ kind: 'texts', id: t.id, bounds: textBounds(t.text, t.fontSize, t.position) });
    for (const p of sheet.probes) add({ kind: 'probes', id: p.id, bounds: probeBounds(p.position) });
  }

  private wire(id: string): Wire | undefined {
    return this.sheet.wires.find((w) => w.id === id);
  }

  /** Topmost item under the point. Priority: probes, labels, junctions, texts, components, wires. */
  hit(point: Point, tolerance: number): HitTarget | null {
    const candidates = [...this.hash.queryPoint(point, tolerance)];
    const order: SelectionKind[] = ['probes', 'labels', 'junctions', 'texts', 'components', 'wires'];
    for (const kind of order) {
      const ofKind = candidates.filter((c) => c.kind === kind);
      if (kind === 'wires') {
        let best: { id: string; d: number } | null = null;
        for (const c of ofKind) {
          const w = this.wire(c.id);
          if (!w) continue;
          const d = distancePointToSegment(point, w.start, w.end);
          if (d <= tolerance && (!best || d < best.d)) best = { id: c.id, d };
        }
        if (best) return { kind, id: best.id };
        continue;
      }
      const inside = ofKind.filter((c) => rectContainsPoint(expandRect(c.bounds, kind === 'components' ? 0 : tolerance / 2), point));
      if (inside.length > 0) {
        // Smallest item wins (a small part drawn inside a big one).
        inside.sort((a, b) => a.bounds.w * a.bounds.h - b.bounds.w * b.bounds.h);
        return { kind, id: inside[0]!.id };
      }
    }
    return null;
  }

  pinAt(point: Point, tolerance: number): { componentId: string; pin: PinInstance } | null {
    let best: { componentId: string; pin: PinInstance; d: number } | null = null;
    for (const candidate of this.pins.queryPoint(point, tolerance)) {
      const d = Math.hypot(candidate.pin.position.x - point.x, candidate.pin.position.y - point.y);
      if (d <= tolerance && (!best || d < best.d)) best = { ...candidate, d };
    }
    return best ? { componentId: best.componentId, pin: best.pin } : null;
  }

  wireAt(point: Point, tolerance: number): Wire | null {
    const hit = [...this.hash.queryPoint(point, tolerance)]
      .filter((c) => c.kind === 'wires')
      .map((c) => this.wire(c.id))
      .filter((w): w is Wire => !!w)
      .map((w) => ({ w, d: distancePointToSegment(point, w.start, w.end) }))
      .filter((x) => x.d <= tolerance)
      .sort((a, b) => a.d - b.d)[0];
    return hit?.w ?? null;
  }

  /** Box selection: "contain" selects items fully inside; "touch" selects anything intersecting. */
  inRect(rect: Rect, mode: 'contain' | 'touch'): Selection {
    const sel = emptySelection();
    for (const item of this.hash.query(rect)) {
      let ok: boolean;
      if (item.kind === 'wires') {
        const w = this.wire(item.id);
        ok = !!w && (mode === 'contain' ? rectContainsRect(rect, item.bounds) : segmentIntersectsRect(w.start, w.end, rect));
      } else {
        ok = mode === 'contain' ? rectContainsRect(rect, item.bounds) : rectsIntersect(rect, item.bounds);
      }
      if (ok && !sel[item.kind].includes(item.id)) sel[item.kind].push(item.id);
    }
    return sel;
  }

  /** Items whose bounds intersect a rect (for viewport culling). */
  visible(rect: Rect): Set<string> {
    return new Set([...this.hash.query(rect)].map((i) => i.id));
  }
}
