import { newId, type CopperLayer, type PcbDocument, type PcbTrack, type PcbVia } from '@circuitforge/core-model';
import { copperIslands } from './analysis';
import { buildBoardModel, type BoardModel, type CopperItem } from './board';
import { BoxHash, circleShape, dist, pointInPolygon, segmentShape, shapeBox, shapeCenter, shapeGap, shapeToOutlineGap, type Box, type Pt, type Shape } from './geometry';
import type { FootprintResolver } from './nets';

/**
 * Two-layer grid autorouter.
 *
 * Each layer is a grid (0.1 mm by default). A cell records which net may put a
 * track centre there: free, one net, or nobody. Every copper feature, the board
 * edge and the holes are rasterized with the design rules — track width/2 +
 * clearance, *plus a margin of 0.71 × pitch* so that every point of a segment
 * between two allowed cells (at most 0.71 pitch from one of them) still keeps
 * the full clearance. Connections are found with A* (8 directions, 45°
 * segments, bend and via costs, a preferred direction per layer), one net at a
 * time, growing each net's copper tree to its nearest unconnected island. Every
 * new segment and via is then checked again on exact geometry before it is
 * kept, so a result is DRC-clean by construction.
 *
 * "Best": several net orders are tried; the result routing the most
 * connections, then with the fewest vias, then the least track, wins.
 */

export interface AutorouteOptions {
  /** Route only these nets (all other copper still counts as obstacles). Default: every net. */
  nets?: string[];
  /** Layers tracks may use. Default: both. */
  layers?: CopperLayer[];
  allowVias?: boolean;
  /** Net orders to try (1–6). Default 4. */
  passes?: number;
  /** Grid pitch in nm. Default 0.1 mm, coarser on very large boards. */
  pitch?: number;
  /** Search budget per connection (A* expansions). */
  maxExpansions?: number;
  onProgress?: (p: { pass: number; passes: number; done: number; total: number }) => void;
  /** Polled between connections; returning true stops with the best result so far. */
  shouldStop?: () => boolean;
}

export interface AutorouteReport {
  /** Connections that needed routing (islands − 1, summed over nets). */
  connections: number;
  routed: number;
  failed: { net: string; a: Pt; b: Pt }[];
  tracks: number;
  vias: number;
  /** Total length of the new tracks, nm. */
  trackLength: number;
  passes: number;
  bestPass: number;
  pitch: number;
  ms: number;
  stopped: boolean;
  newTrackIds: string[];
  newViaIds: string[];
}

export type PadNetLookup = (componentId: string, pad: string) => string;

const FREE = -1;
const BLOCKED = -2;
const MAX_CELLS_PER_LAYER = 1_500_000;
const LAYERS: CopperLayer[] = ['F.Cu', 'B.Cu'];
const DIRS: [number, number, number][] = [
  [1, 0, 1],
  [1, 1, Math.SQRT2],
  [0, 1, 1],
  [-1, 1, Math.SQRT2],
  [-1, 0, 1],
  [-1, -1, Math.SQRT2],
  [0, -1, 1],
  [1, -1, Math.SQRT2],
];
const DIR_VIA = 8;

interface Added {
  tracks: PcbTrack[];
  vias: PcbVia[];
  length: number;
}

interface PassResult {
  added: Added;
  routed: number;
  failed: AutorouteReport['failed'];
  stopped: boolean;
}

/** Obstacle as the router sees it: exact shape, layers, net index (BLOCKED = no net may touch it). */
interface Obstacle {
  shape: Shape;
  layers: CopperLayer[];
  owner: number;
  box: Box;
}

export function autoroutePcb(pcb: PcbDocument, resolve: FootprintResolver, padNet: PadNetLookup, options: AutorouteOptions = {}): { pcb: PcbDocument; report: AutorouteReport } {
  const started = Date.now();
  const model = buildBoardModel(pcb, resolve, padNet);
  const rules = pcb.rules;
  const outline = pcb.board.outline;
  const xs = outline.map((p) => p.x);
  const ys = outline.map((p) => p.y);
  const extent = { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  let pitch = Math.round(options.pitch ?? 100_000);
  while (((extent.maxX - extent.minX) / pitch + 1) * ((extent.maxY - extent.minY) / pitch + 1) > MAX_CELLS_PER_LAYER) pitch = Math.round(pitch * 1.25);
  const passes = Math.min(6, Math.max(1, Math.round(options.passes ?? 4)));

  const nets = [...model.netPads.keys()].filter((n) => !options.nets || options.nets.includes(n));
  const plan = planConnections(model, nets);
  const connections = [...plan.values()].reduce((n, groups) => n + Math.max(0, groups.length - 1), 0);
  const orders = netOrders(plan, passes);

  let best: PassResult | null = null;
  let bestPass = 0;
  let stopped = false;
  // The existing copper, edges and holes are rasterized once; each pass starts from a copy.
  const base = new Router(model, rules, pitch, extent, outline, options);
  for (let pass = 0; pass < orders.length && !stopped; pass++) {
    // Retry what failed first, once something has failed.
    const order = pass === 2 && best && best.failed.length > 0 ? [...new Set([...best.failed.map((f) => f.net), ...orders[0]!])] : orders[pass]!;
    const router = base.copy();
    const result = router.run(order, plan, (done) => options.onProgress?.({ pass: pass + 1, passes: orders.length, done, total: connections }));
    stopped = result.stopped;
    if (!best || better(result, best)) {
      best = result;
      bestPass = pass + 1;
    }
    if (best.failed.length === 0 && best.added.vias.length === 0) break; // cannot do better than complete with no vias
  }
  const added = best!.added;
  const out: PcbDocument = { ...pcb, tracks: [...pcb.tracks, ...added.tracks], vias: [...pcb.vias, ...added.vias] };
  return {
    pcb: out,
    report: {
      connections,
      routed: best!.routed,
      failed: best!.failed,
      tracks: added.tracks.length,
      vias: added.vias.length,
      trackLength: Math.round(added.length),
      passes: orders.length,
      bestPass,
      pitch,
      ms: Date.now() - started,
      stopped,
      newTrackIds: added.tracks.map((t) => t.id),
      newViaIds: added.vias.map((v) => v.id),
    },
  };
}

function better(a: PassResult, b: PassResult): boolean {
  if (a.failed.length !== b.failed.length) return a.failed.length < b.failed.length;
  if (a.added.vias.length !== b.added.vias.length) return a.added.vias.length < b.added.vias.length;
  return a.added.length < b.added.length - 1;
}

/** Per net, the groups of copper that must be joined (one group per existing copper island). */
function planConnections(model: BoardModel, nets: string[]): Map<string, CopperItem[][]> {
  const islands = copperIslands(model);
  const plan = new Map<string, CopperItem[][]>();
  for (const net of nets) {
    const seen = new Map<number, CopperItem[]>();
    for (const key of model.netPads.get(net) ?? []) {
      const island = islands.islandOf.get(key);
      if (island === undefined || seen.has(island)) continue;
      seen.set(island, islands.islands[island]!.filter((c) => c.net === net && c.kind !== 'hole'));
    }
    if (seen.size > 1) plan.set(net, [...seen.values()]);
  }
  return plan;
}

/** Deterministic net orders: short nets first, long first, retry-failed-first (filled in later), most pads first. */
function netOrders(plan: Map<string, CopperItem[][]>, passes: number): string[][] {
  const span = (groups: CopperItem[][]) => {
    const pts = groups.flat().map((c) => shapeCenter(c.shape));
    const x = pts.map((p) => p.x);
    const y = pts.map((p) => p.y);
    return Math.max(...x) - Math.min(...x) + Math.max(...y) - Math.min(...y);
  };
  const nets = [...plan.keys()].sort();
  const short = [...nets].sort((a, b) => span(plan.get(a)!) - span(plan.get(b)!) || a.localeCompare(b));
  const long = [...short].reverse();
  const pads = [...nets].sort((a, b) => plan.get(b)!.length - plan.get(a)!.length || a.localeCompare(b));
  const all = [short, long, short, pads, [...pads].reverse(), nets];
  return all.slice(0, passes);
}

// ---------------------------------------------------------------------------

class Router {
  private readonly nx: number;
  private readonly ny: number;
  private readonly n: number;
  private readonly x0: number;
  private readonly y0: number;
  private readonly margin: number;
  private readonly width: number;
  private readonly viaDiameter: number;
  private readonly trackMap: [Int32Array, Int32Array];
  private readonly viaMap: Int32Array;
  private readonly netIndex = new Map<string, number>();
  private readonly obstacles: Obstacle[] = [];
  private readonly hash = new BoxHash<Obstacle>(2_000_000);
  private readonly drills: { center: Pt; diameter: number }[];
  private readonly npth: { center: Pt; diameter: number }[];
  private readonly allowedLayer: [boolean, boolean];
  private readonly allowVias: boolean;
  private readonly viaCost: number;
  private readonly maxExpansions: number;
  // A* scratch, reused across searches.
  private readonly g: Float64Array;
  private readonly from: Int32Array;
  private readonly dir: Int8Array;
  private readonly closed: Uint8Array;
  private touched: number[] = [];

  constructor(
    private readonly model: BoardModel,
    private readonly rules: PcbDocument['rules'],
    private readonly pitch: number,
    private readonly extent: Box,
    private readonly outline: Pt[],
    private readonly options: AutorouteOptions,
    from?: Router,
  ) {
    this.x0 = Math.floor(extent.minX / pitch) * pitch;
    this.y0 = Math.floor(extent.minY / pitch) * pitch;
    this.nx = Math.floor((extent.maxX - this.x0) / pitch) + 1;
    this.ny = Math.floor((extent.maxY - this.y0) / pitch) + 1;
    this.n = this.nx * this.ny;
    this.margin = Math.ceil(pitch * 0.7072);
    this.width = rules.trackWidth;
    this.viaDiameter = rules.viaDiameter;
    this.trackMap = [new Int32Array(this.n).fill(FREE), new Int32Array(this.n).fill(FREE)];
    this.viaMap = new Int32Array(this.n).fill(FREE);
    const layers = options.layers ?? LAYERS;
    this.allowedLayer = [layers.includes('F.Cu'), layers.includes('B.Cu')];
    this.allowVias = (options.allowVias ?? true) && this.allowedLayer[0] && this.allowedLayer[1];
    this.viaCost = 10 + (2 * rules.viaDiameter) / pitch;
    this.maxExpansions = options.maxExpansions ?? 4 * 2 * this.n;
    this.g = new Float64Array(2 * this.n).fill(Infinity);
    this.from = new Int32Array(2 * this.n).fill(-1);
    this.dir = new Int8Array(2 * this.n).fill(-1);
    this.closed = new Uint8Array(2 * this.n);
    this.drills = model.drills.map((d) => ({ center: d.center, diameter: d.diameter }));
    this.npth = model.drills.filter((d) => !d.plated).map((d) => ({ center: d.center, diameter: d.diameter }));

    [...model.netPads.keys()].sort().forEach((net, i) => this.netIndex.set(net, i));
    if (from) {
      this.trackMap[0].set(from.trackMap[0]);
      this.trackMap[1].set(from.trackMap[1]);
      this.viaMap.set(from.viaMap);
      for (const ob of from.obstacles) {
        this.obstacles.push(ob);
        this.hash.insert(ob.box, ob);
      }
      return;
    }
    this.rasterizeEdges();
    for (const item of model.copper) this.addObstacle(item.shape, item.layers, item.net ? (this.netIndex.get(item.net) ?? BLOCKED) : BLOCKED);
    for (const h of this.npth) this.addObstacle(circleShape(h.center, h.diameter), LAYERS, BLOCKED, true);
  }

  /** A router with the same obstacles, ready for another pass. */
  copy(): Router {
    return new Router(this.model, this.rules, this.pitch, this.extent, this.outline, this.options, this);
  }

  private center(c: number): Pt {
    return { x: this.x0 + (c % this.nx) * this.pitch, y: this.y0 + Math.floor(c / this.nx) * this.pitch };
  }

  private cellsIn(box: Box, grow: number, visit: (c: number, p: Pt) => void) {
    const i0 = Math.max(0, Math.floor((box.minX - grow - this.x0) / this.pitch));
    const i1 = Math.min(this.nx - 1, Math.ceil((box.maxX + grow - this.x0) / this.pitch));
    const j0 = Math.max(0, Math.floor((box.minY - grow - this.y0) / this.pitch));
    const j1 = Math.min(this.ny - 1, Math.ceil((box.maxY + grow - this.y0) / this.pitch));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) visit(j * this.nx + i, { x: this.x0 + i * this.pitch, y: this.y0 + j * this.pitch });
  }

  private static mark(map: Int32Array, c: number, owner: number) {
    const cur = map[c]!;
    if (owner === BLOCKED) map[c] = BLOCKED;
    else if (cur === FREE) map[c] = owner;
    else if (cur !== owner) map[c] = BLOCKED;
  }

  private rasterizeEdges() {
    const trackProbe = this.width + 2 * this.margin;
    for (let c = 0; c < this.n; c++) {
      const p = this.center(c);
      const inside = pointInPolygon(p, this.outline);
      if (!inside || shapeToOutlineGap(circleShape(p, trackProbe), this.outline) < this.rules.edgeClearance) {
        this.trackMap[0][c] = BLOCKED;
        this.trackMap[1][c] = BLOCKED;
      }
      if (!inside || shapeToOutlineGap(circleShape(p, this.viaDiameter), this.outline) < this.rules.edgeClearance) this.viaMap[c] = BLOCKED;
      for (const d of this.drills) {
        if (dist(p, d.center) - d.diameter / 2 - this.rules.viaDrill / 2 < this.rules.holeClearance) {
          this.viaMap[c] = BLOCKED;
          break;
        }
      }
    }
  }

  /** Records copper (or a hole) and rasterizes the cells it denies to other nets. */
  private addObstacle(shape: Shape, layers: CopperLayer[], owner: number, keepRecord = true) {
    const box = shapeBox(shape);
    const ob: Obstacle = { shape, layers, owner, box };
    if (keepRecord) {
      this.obstacles.push(ob);
      this.hash.insert(box, ob);
    }
    const clearance = this.rules.clearance;
    const trackProbe = this.width + 2 * this.margin;
    for (const layer of layers) {
      const map = this.trackMap[layer === 'F.Cu' ? 0 : 1];
      this.cellsIn(box, clearance + trackProbe / 2, (c, p) => {
        if (map[c] === BLOCKED || map[c] === owner) return;
        if (shapeGap(circleShape(p, trackProbe), shape) < clearance) Router.mark(map, c, owner);
      });
    }
    this.cellsIn(box, clearance + this.viaDiameter / 2, (c, p) => {
      if (this.viaMap[c] === BLOCKED || this.viaMap[c] === owner) return;
      if (shapeGap(circleShape(p, this.viaDiameter), shape) < clearance) Router.mark(this.viaMap, c, owner);
    });
  }

  private passable(layer: number, c: number, net: number): boolean {
    const v = this.trackMap[layer]![c]!;
    return v === FREE || v === net;
  }

  /** Cells (as nodes) inside a copper item on its layers where this net may run a track. */
  private cellsOf(item: { shape: Shape; layers: CopperLayer[] }, net: number): number[] {
    const out: number[] = [];
    const box = shapeBox(item.shape);
    for (const layer of item.layers) {
      const l = layer === 'F.Cu' ? 0 : 1;
      if (!this.allowedLayer[l]) continue;
      this.cellsIn(box, 0, (c, p) => {
        if (this.passable(l, c, net) && shapeGap({ poly: [p], r: 0 }, item.shape) <= 0) out.push(l * this.n + c);
      });
    }
    return out;
  }

  /** Exact check of new copper against everything of other nets, the edge and unplated holes. */
  private clear(shape: Shape, layers: CopperLayer[], net: number, isVia: boolean): boolean {
    const box = shapeBox(shape);
    const c = this.rules.clearance;
    for (const ob of this.hash.query({ minX: box.minX - c, minY: box.minY - c, maxX: box.maxX + c, maxY: box.maxY + c })) {
      if (ob.owner === net || !ob.layers.some((l) => layers.includes(l))) continue;
      if (shapeGap(shape, ob.shape) < c) return false;
    }
    if (!shape.poly.every((p) => pointInPolygon(p, this.outline)) || shapeToOutlineGap(shape, this.outline) < this.rules.edgeClearance) return false;
    if (isVia) {
      const p = shape.poly[0]!;
      for (const d of this.drills) if (dist(p, d.center) - d.diameter / 2 - this.rules.viaDrill / 2 < this.rules.holeClearance) return false;
    }
    return true;
  }

  run(order: string[], plan: Map<string, CopperItem[][]>, progress: (done: number) => void): PassResult {
    const added: Added = { tracks: [], vias: [], length: 0 };
    const failed: AutorouteReport['failed'] = [];
    let routed = 0;
    let done = 0;
    let stopped = false;
    for (const net of order) {
      const groups = plan.get(net);
      if (!groups) continue;
      const k = this.netIndex.get(net)!;
      const tree: { shape: Shape; layers: CopperLayer[]; pad?: Pt }[] = groups[0]!.map((c) => this.asTreeItem(c));
      const remaining = new Map<number, CopperItem[]>(groups.slice(1).map((g, i) => [i + 1, g]));
      while (remaining.size > 0) {
        if (this.options.shouldStop?.()) {
          stopped = true;
          break;
        }
        const sources = tree.flatMap((t) => this.cellsOf(t, k).map((node) => ({ node, item: t })));
        const targets = new Map<number, { group: number; item: { shape: Shape; layers: CopperLayer[]; pad?: Pt } }>();
        const rects: Box[] = [];
        for (const [group, items] of remaining) {
          for (const item of items) {
            const t = this.asTreeItem(item);
            for (const node of this.cellsOf(t, k)) targets.set(node, { group, item: t });
            rects.push(shapeBox(item.shape));
          }
        }
        const path = sources.length > 0 && targets.size > 0 ? this.search(k, sources.map((s) => s.node), targets, rects) : null;
        const committed = path ? this.commit(path, net, k, sources, targets, added) : null;
        done++;
        progress(done);
        if (!committed) {
          for (const [, items] of remaining) failed.push({ net, a: shapeCenter(groups[0]![0]!.shape), b: shapeCenter(items[0]!.shape) });
          done += remaining.size - 1;
          break;
        }
        routed++;
        tree.push(...committed.items, ...remaining.get(committed.group)!.map((c) => this.asTreeItem(c)));
        remaining.delete(committed.group);
      }
      if (stopped) break;
    }
    return { added, routed, failed, stopped };
  }

  private asTreeItem(c: CopperItem): { shape: Shape; layers: CopperLayer[]; pad?: Pt } {
    if (c.kind === 'pad') {
      const pad = this.model.pads.find((p) => p.key === c.key);
      return { shape: c.shape, layers: c.layers, pad: pad?.center };
    }
    return { shape: c.shape, layers: c.layers };
  }

  // ---- A* ------------------------------------------------------------------

  private search(net: number, sources: number[], targets: Map<number, unknown>, rects: Box[]): number[] | null {
    for (const t of this.touched) {
      this.g[t] = Infinity;
      this.from[t] = -1;
      this.dir[t] = -1;
      this.closed[t] = 0;
    }
    this.touched = [];
    const heap = new MinHeap();
    const h = (node: number) => {
      const c = node % this.n;
      const p = this.center(c);
      let best = Infinity;
      for (const r of rects) {
        const dx = Math.max(r.minX - p.x, 0, p.x - r.maxX) / this.pitch;
        const dy = Math.max(r.minY - p.y, 0, p.y - r.maxY) / this.pitch;
        const d = Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
        if (d < best) best = d;
      }
      return best;
    };
    for (const s of sources) {
      if (this.g[s] === 0) continue;
      this.g[s] = 0;
      this.touched.push(s);
      heap.push(h(s), s);
    }
    let expansions = 0;
    while (heap.size > 0) {
      const node = heap.pop();
      if (this.closed[node]) continue;
      this.closed[node] = 1;
      if (targets.has(node)) return this.trace(node);
      if (++expansions > this.maxExpansions) return null;
      const layer = node >= this.n ? 1 : 0;
      const c = node - layer * this.n;
      const i = c % this.nx;
      const j = (c - i) / this.nx;
      const g0 = this.g[node]!;
      const d0 = this.dir[node]!;
      for (let d = 0; d < 8; d++) {
        const [dx, dy, cost] = DIRS[d]!;
        const ni = i + dx;
        const nj = j + dy;
        if (ni < 0 || nj < 0 || ni >= this.nx || nj >= this.ny) continue;
        const nc = nj * this.nx + ni;
        if (!this.passable(layer, nc, net)) continue;
        // Diagonals may not cut a corner past a blocked cell.
        if (dx !== 0 && dy !== 0 && (!this.passable(layer, j * this.nx + ni, net) || !this.passable(layer, nj * this.nx + i, net))) continue;
        let step = cost;
        if (d0 >= 0 && d0 < 8 && d0 !== d) {
          const turn = Math.min((d - d0 + 8) % 8, (d0 - d + 8) % 8);
          step += turn === 1 ? 0.3 : turn === 2 ? 1.2 : 3;
        }
        // Preferred directions: horizontal on top, vertical on the bottom.
        if (layer === 0 ? dx === 0 : dy === 0) step += 0.15;
        this.relax(layer * this.n + nc, node, g0 + step, d, heap, h);
      }
      if (this.allowVias) {
        const other = 1 - layer;
        const v = this.viaMap[c]!;
        if ((v === FREE || v === net) && this.passable(other, c, net)) this.relax(other * this.n + c, node, g0 + this.viaCost, DIR_VIA, heap, h);
      }
    }
    return null;
  }

  private relax(next: number, node: number, g: number, d: number, heap: MinHeap, h: (n: number) => number) {
    if (this.closed[next] || g >= this.g[next]!) return;
    if (this.g[next] === Infinity) this.touched.push(next);
    this.g[next] = g;
    this.from[next] = node;
    this.dir[next] = d;
    heap.push(g + h(next), next);
  }

  private trace(end: number): number[] {
    const path: number[] = [];
    for (let n = end; n !== -1; n = this.from[n]!) path.push(n);
    return path.reverse();
  }

  // ---- path → copper ----------------------------------------------------------

  /** Turns a path into tracks and vias, checks them exactly, and makes them obstacles for other nets. */
  private commit(
    path: number[],
    net: string,
    k: number,
    sources: { node: number; item: { pad?: Pt } }[],
    targets: Map<number, { group: number; item: { pad?: Pt } }>,
    added: Added,
  ): { group: number; items: { shape: Shape; layers: CopperLayer[] }[] } | null {
    const target = targets.get(path[path.length - 1]!)!;
    const source = sources.find((s) => s.node === path[0])!;
    // Split into runs per layer; vias where the layer changes.
    const runs: { layer: number; points: Pt[] }[] = [];
    const vias: Pt[] = [];
    for (const node of path) {
      const layer = node >= this.n ? 1 : 0;
      const p = this.center(node - layer * this.n);
      const run = runs[runs.length - 1];
      if (!run || run.layer !== layer) {
        if (run) vias.push(p);
        runs.push({ layer, points: [p] });
      } else run.points.push(p);
    }
    for (const run of runs) run.points = simplify(run.points);
    const w = this.width;
    // Tidy ends: run on into the pad centres when that stays clear.
    const first = runs[0]!;
    const last = runs[runs.length - 1]!;
    const extend = (pad: Pt | undefined, run: { layer: number; points: Pt[] }, atStart: boolean) => {
      if (!pad) return;
      const end = atStart ? run.points[0]! : run.points[run.points.length - 1]!;
      if (end.x === pad.x && end.y === pad.y) return;
      if (this.clear(segmentShape(pad, end, w), [LAYERS[run.layer]!], k, false)) {
        if (atStart) run.points.unshift({ ...pad });
        else run.points.push({ ...pad });
        run.points = simplify(run.points);
      }
    };
    extend(source.item.pad, first, true);
    extend(target.item.pad, last, false);
    // Exact check of everything before anything is kept.
    const segments: { a: Pt; b: Pt; layer: CopperLayer }[] = [];
    for (const run of runs) for (let i = 0; i + 1 < run.points.length; i++) segments.push({ a: run.points[i]!, b: run.points[i + 1]!, layer: LAYERS[run.layer]! });
    for (const s of segments) if (!this.clear(segmentShape(s.a, s.b, w), [s.layer], k, false)) return null;
    for (const v of vias) if (!this.clear(circleShape(v, this.viaDiameter), LAYERS, k, true)) return null;
    const items: { shape: Shape; layers: CopperLayer[] }[] = [];
    for (const s of segments) {
      const shape = segmentShape(s.a, s.b, w);
      added.tracks.push({ id: newId('trk'), layer: s.layer, start: { ...s.a }, end: { ...s.b }, width: w, net });
      added.length += dist(s.a, s.b);
      this.addObstacle(shape, [s.layer], k);
      items.push({ shape, layers: [s.layer] });
    }
    for (const v of vias) {
      const shape = circleShape(v, this.viaDiameter);
      added.vias.push({ id: newId('via'), position: { ...v }, diameter: this.viaDiameter, drill: this.rules.viaDrill, net });
      this.addObstacle(shape, LAYERS, k);
      this.drills.push({ center: v, diameter: this.rules.viaDrill });
      this.markViaDrill(v);
      items.push({ shape, layers: LAYERS });
    }
    return { group: target.group, items };
  }

  /** A new via's drill keeps other vias at hole clearance. */
  private markViaDrill(p: Pt) {
    const reach = this.rules.viaDrill + this.rules.holeClearance;
    this.cellsIn({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, reach, (c, q) => {
      if (dist(p, q) - this.rules.viaDrill < this.rules.holeClearance) this.viaMap[c] = BLOCKED;
    });
  }
}

/** Drops points in the middle of straight runs. */
function simplify(points: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    if (out.length > 0 && out[out.length - 1]!.x === p.x && out[out.length - 1]!.y === p.y) continue;
    while (out.length >= 2) {
      const a = out[out.length - 2]!;
      const b = out[out.length - 1]!;
      const cross = (b.x - a.x) * (p.y - b.y) - (b.y - a.y) * (p.x - b.x);
      const forward = (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) > 0;
      if (cross === 0 && forward) out.pop();
      else break;
    }
    out.push(p);
  }
  return out;
}

class MinHeap {
  private keys: number[] = [];
  private values: number[] = [];
  get size() {
    return this.keys.length;
  }
  push(key: number, value: number) {
    const k = this.keys;
    const v = this.values;
    k.push(key);
    v.push(value);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!;
      v[i] = v[p]!;
      i = p;
    }
    k[i] = key;
    v[i] = value;
  }
  pop(): number {
    const k = this.keys;
    const v = this.values;
    const top = v[0]!;
    const lastK = k.pop()!;
    const lastV = v.pop()!;
    if (k.length > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= k.length) break;
        const r = l + 1;
        const m = r < k.length && k[r]! < k[l]! ? r : l;
        if (k[m]! >= lastK) break;
        k[i] = k[m]!;
        v[i] = v[m]!;
        i = m;
      }
      k[i] = lastK;
      v[i] = lastV;
    }
    return top;
  }
}
