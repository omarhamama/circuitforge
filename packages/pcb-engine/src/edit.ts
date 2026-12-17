import { produce } from 'immer';
import {
  createPcbDocument,
  newId,
  rectangleOutline,
  type CopperLayer,
  type DesignRules,
  type PcbDocument,
  type PcbFootprint,
  type ProjectDocument,
} from '@circuitforge/core-model';
import type { ComponentLibrary } from '@circuitforge/component-library';
import { naturalCompare, type Connectivity } from '@circuitforge/schematic-engine';
import { copperIslands } from './analysis';
import { buildBoardModel } from './board';
import { add, rotate, shapeGap, sub, type Pt } from './geometry';
import { buildPcbNetlist, type FootprintResolver } from './nets';

// ---------------------------------------------------------------------------
// Schematic → PCB synchronization

export interface SyncReport {
  added: string[];
  removed: string[];
  updated: string[];
  missing: { reference: string; footprint: string }[];
  /** Added parts that didn't fit on the board and were put beside it. */
  outside: string[];
  /** Tracks/vias whose net was re-derived from the pads they touch. */
  renamedCopper: number;
  /** The board's new size (nm) when it grew to fit new parts (set by the caller that grew it). */
  grown?: { width: number; height: number };
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const overlaps = (a: Box, b: Box, gap: number) => a.minX < b.maxX + gap && b.minX < a.maxX + gap && a.minY < b.maxY + gap && b.minY < a.maxY + gap;

/**
 * Origin for a new footprint with courtyard `c` (top-left x/y, size w/h,
 * relative to the origin): the first free grid spot inside the board,
 * scanning rows from the top-left, keeping `gap` to every occupied box and
 * `margin` to the edge. Null when nothing fits.
 */
function freeSpot(board: Box, occupied: Box[], c: { x: number; y: number; w: number; h: number }, grid: number, margin: number, gap: number): Pt | null {
  const step = Math.max(grid, Math.ceil(Math.max(board.maxX - board.minX, board.maxY - board.minY) / 400 / grid) * grid);
  const x0 = Math.ceil((board.minX + margin - c.x) / step) * step;
  const y0 = Math.ceil((board.minY + margin - c.y) / step) * step;
  for (let oy = y0; oy + c.y + c.h <= board.maxY - margin; oy += step) {
    for (let ox = x0; ox + c.x + c.w <= board.maxX - margin; ox += step) {
      const box = { minX: ox + c.x, minY: oy + c.y, maxX: ox + c.x + c.w, maxY: oy + c.y + c.h };
      if (!occupied.some((o) => overlaps(box, o, gap))) return { x: ox, y: oy };
    }
  }
  return null;
}

const MM = 1_000_000;

function snap(v: number, grid: number) {
  return Math.round(v / grid) * grid;
}

function outlineBox(outline: Pt[]) {
  return {
    minX: Math.min(...outline.map((p) => p.x)),
    minY: Math.min(...outline.map((p) => p.y)),
    maxX: Math.max(...outline.map((p) => p.x)),
    maxY: Math.max(...outline.map((p) => p.y)),
  };
}

/**
 * Brings the board in line with the schematic: one footprint per part that
 * has one (added, removed, footprint or reference updated) and copper nets
 * re-derived from connected pads. New parts go into free space on the
 * board (never overlapping a placed part or hole); what doesn't fit is put
 * beside the board and listed in `report.outside`.
 */
export function syncPcbFromSchematic(doc: ProjectDocument, connectivity: Connectivity, library: ComponentLibrary, resolve: FootprintResolver): { pcb: PcbDocument; report: SyncReport } {
  const base = doc.pcb ?? createPcbDocument();
  const netlist = buildPcbNetlist(doc, connectivity, library, resolve, base.settings.logicSupplyNet);
  const report: SyncReport = { added: [], removed: [], updated: [], missing: netlist.missing.map((m) => ({ reference: m.reference, footprint: m.footprint })), outside: [], renamedCopper: 0 };

  // Space already taken on the board: kept parts' courtyards and mounting holes.
  const kept = { ...base, footprints: base.footprints.filter((f) => netlist.planned.has(f.componentId)), tracks: [], vias: [], texts: [] };
  const occupied: Box[] = [
    ...buildBoardModel(kept, resolve, () => '').footprints.map((f) => f.courtyardBox),
    ...base.holes.map((h) => {
      const r = Math.max(h.drill, h.padDiameter) / 2;
      return { minX: h.position.x - r, minY: h.position.y - r, maxX: h.position.x + r, maxY: h.position.y + r };
    }),
  ];
  let pcb = produce(base, (d) => {
    d.footprints = d.footprints.filter((f) => {
      const keep = netlist.planned.has(f.componentId);
      if (!keep) report.removed.push(f.reference);
      return keep;
    });
    for (const f of d.footprints) {
      const plan = netlist.planned.get(f.componentId)!;
      if (f.reference !== plan.reference || f.footprint !== plan.footprint) {
        report.updated.push(plan.reference);
        f.reference = plan.reference;
        f.footprint = plan.footprint;
      }
    }
    const existing = new Set(d.footprints.map((f) => f.componentId));
    const fresh = [...netlist.planned.values()].filter((p) => !existing.has(p.componentId)).sort((a, b) => naturalCompare(a.reference, b.reference));
    const box = outlineBox(d.board.outline);
    const grid = d.settings.grid;
    const margin = 3 * MM;
    const gap = 1.5 * MM;
    // Parts that don't fit go in a column to the right of the board.
    let outX = box.maxX + 5 * MM;
    let outY = box.minY;
    let columnWidth = 0;
    for (const plan of fresh) {
      const c = resolve(plan.footprint)!.courtyard;
      let position = freeSpot(box, occupied, c, grid, margin, gap);
      if (!position) {
        if (outY > box.minY && outY + c.h > box.maxY) {
          outX += columnWidth + gap;
          outY = box.minY;
          columnWidth = 0;
        }
        position = { x: snap(outX - c.x, grid), y: snap(outY - c.y, grid) };
        outY += c.h + gap;
        columnWidth = Math.max(columnWidth, c.w);
        report.outside.push(plan.reference);
      }
      occupied.push({ minX: position.x + c.x, minY: position.y + c.y, maxX: position.x + c.x + c.w, maxY: position.y + c.y + c.h });
      d.footprints.push({
        id: newId('fp'),
        componentId: plan.componentId,
        reference: plan.reference,
        footprint: plan.footprint,
        position,
        rotation: 0,
        side: 'front',
        locked: false,
      });
      report.added.push(plan.reference);
    }
  });

  // Copper takes the net of the pads it touches (when unambiguous).
  const model = buildBoardModel(pcb, resolve, netlist.padNet);
  const islands = copperIslands(model);
  const netOf = new Map<string, string>();
  for (const island of islands.islands) {
    const nets = new Set(island.filter((c) => c.kind === 'pad' && c.net).map((c) => c.net));
    if (nets.size !== 1) continue;
    const net = [...nets][0]!;
    for (const item of island) if ((item.kind === 'track' || item.kind === 'via') && item.net !== net) netOf.set(item.key, net);
  }
  if (netOf.size > 0) {
    pcb = produce(pcb, (d) => {
      for (const t of d.tracks) {
        const net = netOf.get(`track:${t.id}`);
        if (net !== undefined) t.net = net;
      }
      for (const v of d.vias) {
        const net = netOf.get(`via:${v.id}`);
        if (net !== undefined) v.net = net;
      }
    });
    report.renamedCopper = netOf.size;
  }
  return { pcb, report };
}

// ---------------------------------------------------------------------------
// Editing

export interface PcbSelection {
  footprints: string[];
  tracks: string[];
  vias: string[];
  texts: string[];
  holes: string[];
}

export type PcbSelectionKind = keyof PcbSelection;

export const emptyPcbSelection = (): PcbSelection => ({ footprints: [], tracks: [], vias: [], texts: [], holes: [] });

export function pcbSelectionIsEmpty(sel: PcbSelection): boolean {
  return Object.values(sel).every((l: string[]) => l.length === 0);
}

function withPcb(doc: ProjectDocument, recipe: (pcb: PcbDocument) => void): ProjectDocument {
  if (!doc.pcb) return doc;
  return produce(doc, (d) => {
    recipe(d.pcb as PcbDocument);
  });
}

/**
 * Size for a new board that the schematic's parts fit on: at least 50 × 40 mm,
 * wide and tall enough for the largest footprint with the placement margin,
 * and about twice the parts' courtyard area (4:5), in whole 5 mm.
 */
export function boardSizeFor(doc: ProjectDocument, connectivity: Connectivity, library: ComponentLibrary, resolve: FootprintResolver): { width: number; height: number } {
  const netlist = buildPcbNetlist(doc, connectivity, library, resolve, createPcbDocument().settings.logicSupplyNet);
  const margin = 3 * MM;
  const gap = 1.5 * MM;
  let width = 50 * MM;
  let height = 40 * MM;
  let area = 0;
  for (const plan of netlist.planned.values()) {
    const c = resolve(plan.footprint)?.courtyard;
    if (!c) continue;
    width = Math.max(width, c.w + 2 * margin);
    height = Math.max(height, c.h + 2 * margin);
    area += (c.w + gap) * (c.h + gap);
  }
  const side = Math.sqrt((2 * area) / (4 / 5));
  const up = (v: number) => Math.ceil(v / (5 * MM)) * 5 * MM;
  return { width: up(Math.max(width, side)), height: up(Math.max(height, (side * 4) / 5)) };
}

/**
 * A rectangular board made at least `width` × `height`, growing right and
 * down from its top-left corner so placed parts stay where they are. Null
 * when the outline isn't an axis-aligned rectangle or is already that big.
 */
export function growBoard(doc: ProjectDocument, width: number, height: number): ProjectDocument | null {
  const outline = doc.pcb?.board.outline;
  if (!outline || outline.length !== 4) return null;
  const xs = [...new Set(outline.map((p) => p.x))];
  const ys = [...new Set(outline.map((p) => p.y))];
  if (xs.length !== 2 || ys.length !== 2) return null;
  const [x1, x2] = [Math.min(...xs), Math.max(...xs)];
  const [y1, y2] = [Math.min(...ys), Math.max(...ys)];
  const w = Math.max(x2 - x1, width);
  const h = Math.max(y2 - y1, height);
  if (w === x2 - x1 && h === y2 - y1) return null;
  return produce(doc, (d) => {
    d.pcb!.board.outline = [
      { x: x1, y: y1 },
      { x: x1 + w, y: y1 },
      { x: x1 + w, y: y1 + h },
      { x: x1, y: y1 + h },
    ];
  });
}

/**
 * Brings the board in line with the schematic like syncPcbFromSchematic, and
 * when new parts don't fit on a rectangular board, grows it (right and down,
 * placed parts staying put) and tries again: to boardSizeFor's size, then with
 * room for the largest part left out beside the placed ones, below them, or
 * both. `grown` in the report is the new size; parts that still don't fit
 * stay beside the board.
 */
export function syncGrowingBoard(doc: ProjectDocument, connectivity: Connectivity, library: ComponentLibrary, resolve: FootprintResolver): { doc: ProjectDocument; pcb: PcbDocument; report: SyncReport } {
  const first = syncPcbFromSchematic(doc, connectivity, library, resolve);
  const outline = doc.pcb?.board.outline;
  if (first.report.outside.length === 0 || !outline) return { doc, ...first };
  const box = outlineBox(outline);
  const [w0, h0] = [box.maxX - box.minX, box.maxY - box.minY];
  const room = 3 * MM + 1.5 * MM; // placement margin and gap
  const left = first.report.outside.map((ref) => resolve(first.pcb.footprints.find((f) => f.reference === ref)!.footprint)!.courtyard);
  const extraW = Math.max(...left.map((c) => c.w)) + room;
  const extraH = Math.max(...left.map((c) => c.h)) + room;
  const minW = Math.max(...left.map((c) => c.w)) + 6 * MM;
  const minH = Math.max(...left.map((c) => c.h)) + 6 * MM;
  const up = (v: number) => Math.ceil(v / (5 * MM)) * 5 * MM;
  const size = boardSizeFor(doc, connectivity, library, resolve);
  const targets = [
    [size.width, size.height],
    [w0 + extraW, Math.max(h0, minH)],
    [Math.max(w0, minW), h0 + extraH],
    [w0 + extraW, h0 + extraH],
  ];
  for (const [w, h] of targets) {
    const grown = growBoard(doc, up(w!), up(h!));
    if (!grown) continue;
    const next = syncPcbFromSchematic(grown, connectivity, library, resolve);
    if (next.report.outside.length === 0) {
      const b = outlineBox(grown.pcb!.board.outline);
      return { doc: grown, pcb: next.pcb, report: { ...next.report, grown: { width: b.maxX - b.minX, height: b.maxY - b.minY } } };
    }
  }
  return { doc, ...first };
}

export function createBoard(doc: ProjectDocument, width = 50 * MM, height = 40 * MM): ProjectDocument {
  if (doc.pcb) return doc;
  return produce(doc, (d) => {
    d.pcb = createPcbDocument(width, height);
  });
}

export type PlacementTransform = { type: 'translate'; dx: number; dy: number } | { type: 'rotate'; center: Pt; degrees: number };

function transformPoint(p: Pt, t: PlacementTransform): Pt {
  if (t.type === 'translate') return { x: p.x + t.dx, y: p.y + t.dy };
  return add(rotate(sub(p, t.center), t.degrees), t.center);
}

/**
 * Moves or rotates the selection. Unselected track ends that sit on a moved
 * footprint's pad follow it, so routed connections stay connected.
 * Always computed from `base` (drags call it every frame with the total offset).
 */
export function transformPcbSelection(base: ProjectDocument, resolve: FootprintResolver, sel: PcbSelection, t: PlacementTransform): ProjectDocument {
  const pcb = base.pcb;
  if (!pcb || pcbSelectionIsEmpty(sel)) return base;
  if (t.type === 'translate' && t.dx === 0 && t.dy === 0) return base;
  const fps = new Set(sel.footprints);
  const moving = pcb.footprints.filter((f) => fps.has(f.id) && !f.locked);
  const movingIds = new Set(moving.map((f) => f.id));
  // Pads of moving footprints, before and after.
  const before = buildBoardModel({ ...pcb, footprints: moving, tracks: [], vias: [], holes: [], texts: [] }, resolve, () => '');
  const moved = moving.map((f) => placeFootprint(f, t));
  const after = buildBoardModel({ ...pcb, footprints: moved, tracks: [], vias: [], holes: [], texts: [] }, resolve, () => '');
  const padAfter = new Map(after.pads.map((p) => [p.key, p]));
  const follow = (end: Pt, layer: CopperLayer, width: number): Pt | null => {
    for (const pad of before.pads) {
      if (!pad.layers.includes(layer) || shapeGap({ poly: [end], r: width / 2 }, pad.shape) > 0) continue;
      const target = padAfter.get(pad.key);
      if (!target) continue;
      const rot = t.type === 'rotate' ? t.degrees : 0;
      return add(target.center, rotate(sub(end, pad.center), rot));
    }
    return null;
  };
  const tracks = new Set(sel.tracks);
  const vias = new Set(sel.vias);
  const texts = new Set(sel.texts);
  const holes = new Set(sel.holes);
  return withPcb(base, (d) => {
    d.footprints = d.footprints.map((f) => (movingIds.has(f.id) ? moved.find((m) => m.id === f.id)! : f));
    for (const tr of d.tracks) {
      if (tracks.has(tr.id)) {
        tr.start = transformPoint(tr.start, t);
        tr.end = transformPoint(tr.end, t);
        continue;
      }
      const s = follow(tr.start, tr.layer, tr.width);
      const e = follow(tr.end, tr.layer, tr.width);
      if (s) tr.start = s;
      if (e) tr.end = e;
    }
    for (const v of d.vias) if (vias.has(v.id)) v.position = transformPoint(v.position, t);
    for (const x of d.texts) {
      if (!texts.has(x.id)) continue;
      x.position = transformPoint(x.position, t);
      if (t.type === 'rotate') x.rotation = (((x.rotation + t.degrees) % 360) + 360) % 360;
    }
    for (const h of d.holes) if (holes.has(h.id)) h.position = transformPoint(h.position, t);
  });
}

function placeFootprint(f: PcbFootprint, t: PlacementTransform): PcbFootprint {
  if (t.type === 'translate') return { ...f, position: transformPoint(f.position, t) };
  return { ...f, position: transformPoint(f.position, t), rotation: (((f.rotation + t.degrees) % 360) + 360) % 360 };
}

export function flipFootprints(doc: ProjectDocument, ids: string[]): ProjectDocument {
  const set = new Set(ids);
  return withPcb(doc, (d) => {
    for (const f of d.footprints) if (set.has(f.id) && !f.locked) f.side = f.side === 'front' ? 'back' : 'front';
  });
}

export function updateFootprint(doc: ProjectDocument, id: string, patch: Partial<Pick<PcbFootprint, 'position' | 'rotation' | 'side' | 'locked'>>): ProjectDocument {
  return withPcb(doc, (d) => {
    const f = d.footprints.find((x) => x.id === id);
    if (f) Object.assign(f, patch);
  });
}

export function addTrackPath(doc: ProjectDocument, points: Pt[], layer: CopperLayer, width: number, net: string): { doc: ProjectDocument; ids: string[] } {
  const ids: string[] = [];
  const next = withPcb(doc, (d) => {
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      if (a.x === b.x && a.y === b.y) continue;
      const id = newId('trk');
      ids.push(id);
      d.tracks.push({ id, layer, start: { ...a }, end: { ...b }, width, net });
    }
  });
  return { doc: next, ids };
}

export function addVia(doc: ProjectDocument, position: Pt, net: string): { doc: ProjectDocument; id: string } {
  const id = newId('via');
  return {
    doc: withPcb(doc, (d) => {
      d.vias.push({ id, position: { ...position }, diameter: d.rules.viaDiameter, drill: d.rules.viaDrill, net });
    }),
    id,
  };
}

export function addBoardText(doc: ProjectDocument, text: string, position: Pt, layer: 'F.SilkS' | 'B.SilkS' = 'F.SilkS'): { doc: ProjectDocument; id: string } {
  const id = newId('btx');
  return {
    doc: withPcb(doc, (d) => {
      d.texts.push({ id, layer, text, position: { ...position }, size: MM, rotation: 0 });
    }),
    id,
  };
}

export function addMountingHole(doc: ProjectDocument, position: Pt, drill = 3.2 * MM): { doc: ProjectDocument; id: string } {
  const id = newId('mh');
  return {
    doc: withPcb(doc, (d) => {
      d.holes.push({ id, position: { ...position }, drill, plated: false, padDiameter: drill, net: '' });
    }),
    id,
  };
}

export function deletePcbSelection(doc: ProjectDocument, sel: PcbSelection): ProjectDocument {
  const s = {
    footprints: new Set(sel.footprints),
    tracks: new Set(sel.tracks),
    vias: new Set(sel.vias),
    texts: new Set(sel.texts),
    holes: new Set(sel.holes),
  };
  return withPcb(doc, (d) => {
    // Footprints belong to schematic parts: remove the part in the schematic instead.
    d.tracks = d.tracks.filter((t) => !s.tracks.has(t.id));
    d.vias = d.vias.filter((v) => !s.vias.has(v.id));
    d.texts = d.texts.filter((t) => !s.texts.has(t.id));
    d.holes = d.holes.filter((h) => !s.holes.has(h.id));
  });
}

export function setBoardSize(doc: ProjectDocument, width: number, height: number): ProjectDocument {
  return withPcb(doc, (d) => {
    const box = outlineBox(d.board.outline);
    d.board.outline = rectangleOutline(width, height, { x: box.minX, y: box.minY });
  });
}

export function updateRules(doc: ProjectDocument, patch: Partial<DesignRules>): ProjectDocument {
  return withPcb(doc, (d) => {
    Object.assign(d.rules, patch);
  });
}

export function updateTrackWidth(doc: ProjectDocument, ids: string[], width: number): ProjectDocument {
  const set = new Set(ids);
  return withPcb(doc, (d) => {
    for (const t of d.tracks) if (set.has(t.id)) t.width = width;
  });
}

// ---------------------------------------------------------------------------
// Routing helpers

/**
 * Two-segment 45° route from a to b: one horizontal/vertical leg and one
 * diagonal leg. `straightFirst` chooses which comes first.
 */
export function route45(a: Pt, b: Pt, straightFirst: boolean): Pt[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (adx === 0 || ady === 0 || adx === ady) return [a, b];
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const diag = Math.min(adx, ady);
  const corner = straightFirst
    ? adx > ady
      ? { x: a.x + sx * (adx - diag), y: a.y }
      : { x: a.x, y: a.y + sy * (ady - diag) }
    : { x: a.x + sx * diag, y: a.y + sy * diag };
  return [a, corner, b];
}
