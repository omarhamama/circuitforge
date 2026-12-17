import type { Point, Sheet } from '@circuitforge/core-model';
import type { ComponentLibrary } from '@circuitforge/component-library';
import { componentWorldBounds, pinTowardWorld } from './geometry';

/**
 * Orthogonal wire routing on the schematic grid, for connections the user
 * didn't draw (the AI assistant's `connect` operations).
 *
 * A route may only touch the net it belongs to. Following the connectivity
 * rules (docs/architecture §5), that means it never passes over another net's
 * pin, label or junction, never ends or bends on another net's wire (that
 * would make a T-connection) and never runs along one; it may cross another
 * wire at a right angle. It doesn't enter part bodies. It leaves its pin
 * outward, away from the body, and enters a target pin the same way.
 */

export interface RouteRequest {
  /** Where the wire starts: a pin end, with the direction pointing away from its body. */
  from: { position: Point; outward: Point };
  /** Pins of the net being joined: reached only from outside their body. */
  targetPins: { position: Point; outward: Point }[];
  /** Wires of the net being joined: reached anywhere. */
  targetWires: { start: Point; end: Point }[];
  /** Pin ids that belong to the net (its pins are not obstacles). */
  netPinIds: Set<string>;
  /** Wire ids that belong to the net. */
  netWireIds: Set<string>;
  /** Label ids that belong to the net. */
  netLabelIds?: Set<string>;
}

const DIRS = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];
const STEP = 1;
const BEND = 6;
const CROSS = 4;
const NEAR_BODY = 0.6;
const MARGIN_CELLS = 12;
const MAX_CELLS = 400_000;

type Cell = { x: number; y: number };
const key = (x: number, y: number) => `${x},${y}`;

/** The outward direction of a pin (away from its body) as a unit grid vector. */
export function pinOutward(library: ComponentLibrary, component: Sheet['components'][number], pinNumber: string): Point {
  const def = library.get(component.type);
  const pin = def?.pins.find((p) => p.number === pinNumber);
  if (!def || !pin) return { x: 0, y: 0 };
  const t = pinTowardWorld(pin, component.rotation, component.mirror);
  return { x: -Math.sign(Math.round(t.x)), y: -Math.sign(Math.round(t.y)) };
}

/**
 * Finds a path and returns its corner points (from the start pin to the point
 * where it meets the net), or null when there's no clean path.
 */
export function routeWire(sheet: Sheet, library: ComponentLibrary, grid: number, req: RouteRequest): Point[] | null {
  const toCell = (p: Point): Cell => ({ x: Math.round(p.x / grid), y: Math.round(p.y / grid) });
  const onGrid = (p: Point) => Math.abs(p.x / grid - Math.round(p.x / grid)) < 1e-9 && Math.abs(p.y / grid - Math.round(p.y / grid)) < 1e-9;
  if (!onGrid(req.from.position)) return null;

  // Area: everything on the sheet plus a margin.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (p: Point) => {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  };
  const bodies: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const c of sheet.components) {
    const def = library.get(c.type);
    if (!def) continue;
    const b = componentWorldBounds(def, c);
    grow({ x: b.x, y: b.y });
    grow({ x: b.x + b.w, y: b.y + b.h });
    bodies.push({ x0: Math.ceil(b.x / grid - 1e-9), y0: Math.ceil(b.y / grid - 1e-9), x1: Math.floor((b.x + b.w) / grid + 1e-9), y1: Math.floor((b.y + b.h) / grid + 1e-9) });
  }
  for (const w of sheet.wires) {
    grow(w.start);
    grow(w.end);
  }
  for (const l of sheet.labels) grow(l.position);
  grow(req.from.position);
  for (const t of req.targetPins) grow(t.position);
  const gx0 = Math.floor(minX / grid) - MARGIN_CELLS;
  const gy0 = Math.floor(minY / grid) - MARGIN_CELLS;
  const gx1 = Math.ceil(maxX / grid) + MARGIN_CELLS;
  const gy1 = Math.ceil(maxY / grid) + MARGIN_CELLS;
  const W = gx1 - gx0 + 1;
  const H = gy1 - gy0 + 1;
  if (W * H > MAX_CELLS) return null;
  const idx = (x: number, y: number) => (y - gy0) * W + (x - gx0);
  const inside = (x: number, y: number) => x >= gx0 && x <= gx1 && y >= gy0 && y <= gy1;

  // Cell kinds.
  const BLOCK = 1;
  const BODY = 2;
  const kind = new Uint8Array(W * H);
  const near = new Uint8Array(W * H);
  for (const b of bodies) {
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (inside(x, y)) kind[idx(x, y)] = BODY;
    for (let y = b.y0 - 1; y <= b.y1 + 1; y++) for (let x = b.x0 - 1; x <= b.x1 + 1; x++) if (inside(x, y)) near[idx(x, y)] = 1;
  }
  const block = (p: Point) => {
    if (!onGrid(p)) return;
    const c = toCell(p);
    if (inside(c.x, c.y)) kind[idx(c.x, c.y)] = BLOCK;
  };
  // Another net's pins, labels and junctions: never touched.
  for (const c of sheet.components) for (const p of c.pins) if (!req.netPinIds.has(p.id)) block(p.position);
  for (const l of sheet.labels) if (!req.netLabelIds?.has(l.id)) block(l.position);
  for (const j of sheet.junctions) block(j.position);
  // Another net's wires: crossed straight at a right angle only; their ends are blocked.
  const crossH = new Uint8Array(W * H); // a horizontal foreign wire runs through: may be crossed vertically
  const crossV = new Uint8Array(W * H);
  const mark = (a: Point, b: Point, own: boolean, onCell: (x: number, y: number, horizontal: boolean, end: boolean) => void) => {
    if (!onGrid(a) || !onGrid(b)) {
      // Off-grid or diagonal wire: block its ends; the route keeps a cell away from it at least at the ends.
      if (!own) {
        block(a);
        block(b);
      }
      return;
    }
    const s = toCell(a);
    const e = toCell(b);
    if (s.x !== e.x && s.y !== e.y) return;
    const horizontal = s.y === e.y;
    const n = Math.max(Math.abs(e.x - s.x), Math.abs(e.y - s.y));
    for (let i = 0; i <= n; i++) {
      const x = s.x + Math.sign(e.x - s.x) * i;
      const y = s.y + Math.sign(e.y - s.y) * i;
      if (inside(x, y)) onCell(x, y, horizontal, i === 0 || i === n);
    }
  };
  for (const w of sheet.wires) {
    if (req.netWireIds.has(w.id)) continue;
    mark(w.start, w.end, false, (x, y, horizontal, end) => {
      const i = idx(x, y);
      if (end) kind[i] = BLOCK;
      else if (horizontal) crossH[i] = 1;
      else crossV[i] = 1;
    });
  }
  // A cell crossed by foreign wires both ways is a crossing point of two other wires: keep off it.
  for (let i = 0; i < W * H; i++) if (crossH[i] && crossV[i]) kind[i] = BLOCK;

  // Targets.
  const targetAny = new Uint8Array(W * H); // reached from any direction (net wires)
  const targetFrom = new Map<number, number>(); // pin cell → the direction index it must be entered with
  for (const w of req.targetWires) mark(w.start, w.end, true, (x, y) => (targetAny[idx(x, y)] = 1));
  for (const t of req.targetPins) {
    if (!onGrid(t.position)) continue;
    const c = toCell(t.position);
    if (!inside(c.x, c.y)) continue;
    const d = DIRS.findIndex((v) => v.x === -t.outward.x && v.y === -t.outward.y);
    if (d >= 0) targetFrom.set(idx(c.x, c.y), d);
  }
  const start = toCell(req.from.position);
  const startDir = DIRS.findIndex((v) => v.x === req.from.outward.x && v.y === req.from.outward.y);
  if (startDir < 0 || !inside(start.x, start.y)) return null;

  // Dijkstra over (cell, direction of arrival).
  const N = W * H * 4;
  const dist = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const done = new Uint8Array(N);
  const heap = new MinHeap();
  const first = idx(start.x + DIRS[startDir]!.x, start.y + DIRS[startDir]!.y);
  const firstX = start.x + DIRS[startDir]!.x;
  const firstY = start.y + DIRS[startDir]!.y;
  if (!inside(firstX, firstY)) return null;
  const s0 = first * 4 + startDir;
  if (!enterable(first, startDir)) return null;
  dist[s0] = STEP;
  heap.push(s0, STEP);
  let goal = -1;

  function enterable(cell: number, dir: number): boolean {
    const k = kind[cell]!;
    const tf = targetFrom.get(cell);
    if (tf !== undefined) return tf === dir;
    if (targetAny[cell]) return true;
    if (k === BLOCK || k === BODY) return false;
    if (crossH[cell] && dir % 2 === 0) return false; // along a horizontal foreign wire
    if (crossV[cell] && dir % 2 === 1) return false;
    return true;
  }

  while (heap.size > 0) {
    const s = heap.pop()!;
    if (done[s]) continue;
    done[s] = 1;
    const d = dist[s]!;
    const cell = s >> 2;
    const dir = s & 3;
    if (targetAny[cell] || targetFrom.has(cell)) {
      goal = s;
      break;
    }
    const x = (cell % W) + gx0;
    const y = Math.floor(cell / W) + gy0;
    // On a foreign wire: no turning there (that would be a T-connection).
    const onForeign = crossH[cell] || crossV[cell];
    for (let nd = 0; nd < 4; nd++) {
      if ((nd + 2) % 4 === dir) continue;
      if (onForeign && nd !== dir) continue;
      const nx = x + DIRS[nd]!.x;
      const ny = y + DIRS[nd]!.y;
      if (!inside(nx, ny)) continue;
      const ncell = idx(nx, ny);
      if (!enterable(ncell, nd)) continue;
      const cost = d + STEP + (nd !== dir ? BEND : 0) + (near[ncell] ? NEAR_BODY : 0) + (crossH[ncell] || crossV[ncell] ? CROSS : 0);
      const ns = ncell * 4 + nd;
      if (cost < dist[ns]!) {
        dist[ns] = cost;
        prev[ns] = s;
        heap.push(ns, cost);
      }
    }
  }
  if (goal < 0) return null;

  // Back to points: start pin, then every corner, then the meeting point.
  const cells: Cell[] = [];
  for (let s = goal; s >= 0; s = prev[s]!) {
    const cell = s >> 2;
    cells.push({ x: (cell % W) + gx0, y: Math.floor(cell / W) + gy0 });
  }
  cells.push(start);
  cells.reverse();
  const points: Point[] = [cells[0]!];
  for (let i = 1; i + 1 < cells.length; i++) {
    const a = cells[i - 1]!;
    const b = cells[i]!;
    const c = cells[i + 1]!;
    if ((b.x - a.x) * (c.y - b.y) !== (b.y - a.y) * (c.x - b.x)) points.push(b);
  }
  points.push(cells[cells.length - 1]!);
  return points.map((c) => ({ x: c.x * grid, y: c.y * grid }));
}

class MinHeap {
  private items: number[] = [];
  private keys: number[] = [];
  get size() {
    return this.items.length;
  }
  push(item: number, k: number) {
    const items = this.items;
    const keys = this.keys;
    let i = items.length;
    items.push(item);
    keys.push(k);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= k) break;
      items[i] = items[p]!;
      keys[i] = keys[p]!;
      i = p;
    }
    items[i] = item;
    keys[i] = k;
  }
  pop(): number | undefined {
    const items = this.items;
    const keys = this.keys;
    if (items.length === 0) return undefined;
    const top = items[0]!;
    const lastItem = items.pop()!;
    const lastKey = keys.pop()!;
    if (items.length > 0) {
      let i = 0;
      const n = items.length;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r]! < keys[l]! ? r : l;
        if (keys[c]! >= lastKey) break;
        items[i] = items[c]!;
        keys[i] = keys[c]!;
        i = c;
      }
      items[i] = lastItem;
      keys[i] = lastKey;
    }
    return top;
  }
}
