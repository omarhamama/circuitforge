import type { Point } from '@circuitforge/core-model';
import type { Rect } from './geometry';

/**
 * Uniform-grid spatial hash. Items are registered by bounding box; queries
 * return candidates whose cells overlap the query rect (callers do exact tests).
 */
export class SpatialHash<T> {
  private readonly cells = new Map<string, T[]>();

  constructor(private readonly cellSize = 40) {}

  insert(rect: Rect, item: T): void {
    const [x0, y0, x1, y1] = this.range(rect);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const key = `${cx}:${cy}`;
        const bucket = this.cells.get(key);
        if (bucket) bucket.push(item);
        else this.cells.set(key, [item]);
      }
    }
  }

  query(rect: Rect): Set<T> {
    const out = new Set<T>();
    const [x0, y0, x1, y1] = this.range(rect);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const bucket = this.cells.get(`${cx}:${cy}`);
        if (bucket) for (const item of bucket) out.add(item);
      }
    }
    return out;
  }

  queryPoint(p: Point, radius = 0): Set<T> {
    return this.query({ x: p.x - radius, y: p.y - radius, w: radius * 2, h: radius * 2 });
  }

  private range(rect: Rect): [number, number, number, number] {
    const s = this.cellSize;
    return [Math.floor(rect.x / s), Math.floor(rect.y / s), Math.floor((rect.x + rect.w) / s), Math.floor((rect.y + rect.h) / s)];
  }
}
