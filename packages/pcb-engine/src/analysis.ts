import { polygonArea, pointInPolygon, shapeGap, shapeToOutlineGap, dist, gapLocation, shapeCenter, boxesOverlap, polygonDistance, type Pt } from './geometry';
import { sharesLayer, type BoardModel, type CopperItem } from './board';

/**
 * Copper connectivity, ratsnest and design-rule checks — all on exact
 * geometry from the board model.
 */

// ---------------------------------------------------------------------------
// Connectivity

export interface CopperIslands {
  /** Island index per copper item key. */
  islandOf: Map<string, number>;
  islands: CopperItem[][];
}

export function copperIslands(model: BoardModel): CopperIslands {
  const parent = model.copper.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const index = new Map(model.copper.map((c, i) => [c.key, i]));
  const join = (i: number, j: number) => {
    const a = find(i);
    const b = find(j);
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  };
  // Pads of one footprint with the same number are connected inside the part (a tactile switch's twin legs).
  const twin = new Map<string, number>();
  model.copper.forEach((item, i) => {
    if (item.kind !== 'pad') return;
    const pad = item.key.replace(/#\d+$/, '');
    if (pad.endsWith('|')) return; // unnumbered (mechanical) pads
    const first = twin.get(pad);
    if (first === undefined) twin.set(pad, i);
    else join(first, i);
  });
  model.copper.forEach((item, i) => {
    for (const other of model.hash.query(item.box)) {
      const j = index.get(other.key)!;
      if (j <= i || !sharesLayer(item, other) || !boxesOverlap(item.box, other.box)) continue;
      if (shapeGap(item.shape, other.shape) <= 1e-3) join(i, j);
    }
  });
  const groups = new Map<number, CopperItem[]>();
  model.copper.forEach((item, i) => {
    const root = find(i);
    const list = groups.get(root) ?? [];
    list.push(item);
    groups.set(root, list);
  });
  const islands = [...groups.values()];
  const islandOf = new Map<string, number>();
  islands.forEach((items, n) => items.forEach((item) => islandOf.set(item.key, n)));
  return { islandOf, islands };
}

// ---------------------------------------------------------------------------
// Ratsnest

export interface Ratline {
  net: string;
  a: Pt;
  b: Pt;
}

/** Minimum spanning tree between the copper islands of each net (unrouted connections). */
export function computeRatsnest(model: BoardModel, islands = copperIslands(model)): Ratline[] {
  const out: Ratline[] = [];
  for (const [net, padKeys] of model.netPads) {
    if (padKeys.length < 2) continue;
    const groups = new Map<number, Pt[]>();
    for (const key of padKeys) {
      const island = islands.islandOf.get(key);
      if (island === undefined) continue;
      if (!groups.has(island)) {
        // Anchor points: this net's pads plus track ends and vias in the island.
        const anchors: Pt[] = [];
        for (const item of islands.islands[island]!) {
          if (item.kind === 'pad' && item.net === net) anchors.push(shapeCenter(item.shape));
          else if (item.kind === 'track' || item.kind === 'via') anchors.push(...item.shape.poly);
        }
        groups.set(island, anchors);
      }
    }
    const nodes = [...groups.values()];
    if (nodes.length < 2) continue;
    // Prim's algorithm on islands.
    const inTree = new Set<number>([0]);
    while (inTree.size < nodes.length) {
      let best: { d: number; a: Pt; b: Pt; j: number } | null = null;
      for (const i of inTree) {
        for (let j = 0; j < nodes.length; j++) {
          if (inTree.has(j)) continue;
          for (const a of nodes[i]!) {
            for (const b of nodes[j]!) {
              const d = dist(a, b);
              if (!best || d < best.d) best = { d, a, b, j };
            }
          }
        }
      }
      inTree.add(best!.j);
      out.push({ net, a: best!.a, b: best!.b });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// DRC

export type DrcSeverity = 'error' | 'warning';

export interface DrcViolation {
  id: string;
  severity: DrcSeverity;
  code: string;
  /** English text (also what the assistant sees). */
  message: string;
  /**
   * Values the message interpolates (distances already formatted, "0.15 mm"),
   * so the interface can show it in another language: `variant` picks the
   * phrasing when one code has several, `count` the plural form.
   */
  params?: Record<string, string | number>;
  position: Pt;
  items: string[];
}

const fmt = (nm: number) => `${(nm / 1e6).toFixed(3).replace(/\.?0+$/, '')} mm`;

function violation(severity: DrcSeverity, code: string, message: string, position: Pt, items: string[], params?: Record<string, string | number>): DrcViolation {
  return { id: `${code}:${items.join(',')}:${message}`, severity, code, message, ...(params ? { params } : {}), position, items };
}

function label(model: BoardModel, item: CopperItem): string {
  if (item.kind === 'pad') {
    const pad = model.pads.find((p) => p.key === item.key);
    return `pad ${pad?.reference}.${pad?.number}`;
  }
  return `${item.kind}${item.net ? ` (${item.net})` : ''}`;
}

/**
 * How `label` describes an item, for translated messages: its shape (pad,
 * track, via, hole; "trackNoNet" etc. without a net) and the values, with
 * names prefixed by `side` ("a" → aPad, aNet).
 */
function labelParams(model: BoardModel, item: CopperItem, side: string): { shape: string; params: Record<string, string> } {
  if (item.kind === 'pad') {
    const pad = model.pads.find((p) => p.key === item.key);
    return { shape: 'pad', params: { [`${side}Pad`]: `${pad?.reference}.${pad?.number}`, [`${side}Net`]: item.net } };
  }
  return { shape: item.net ? item.kind : `${item.kind}NoNet`, params: { [`${side}Net`]: item.net } };
}

/** Params for a message about two items: variant `${prefix}.<shape a>.<shape b>`. */
function pairParams(model: BoardModel, prefix: string, a: CopperItem, b: CopperItem, extra: Record<string, string | number> = {}) {
  const la = labelParams(model, a, 'a');
  const lb = labelParams(model, b, 'b');
  return { ...la.params, ...lb.params, ...extra, variant: `${prefix}.${la.shape}.${lb.shape}` };
}

/** Params for a message about one item: variant `<shape>`. */
function itemParams(model: BoardModel, item: CopperItem, extra: Record<string, string | number> = {}) {
  const l = labelParams(model, item, 'a');
  return { ...l.params, ...extra, variant: l.shape };
}

export function runDrc(model: BoardModel, islands = copperIslands(model), ratsnest = computeRatsnest(model, islands)): DrcViolation[] {
  const out: DrcViolation[] = [];
  const { rules, board } = model.pcb;
  const outline = board.outline;

  if (outline.length < 3 || Math.abs(polygonArea(outline)) < 1) {
    out.push(violation('error', 'BOARD_OUTLINE', 'The board outline is not a valid closed shape', outline[0] ?? { x: 0, y: 0 }, []));
    return out;
  }

  for (const fp of model.missingFootprints) {
    out.push(
      violation('error', 'MISSING_FOOTPRINT', `${fp.reference}: footprint "${fp.footprint}" is not in the library`, fp.position, [`footprint:${fp.id}`], {
        ref: fp.reference,
        footprint: fp.footprint,
      }),
    );
  }

  // Footprints: outside the board, overlapping courtyards.
  for (const f of model.footprints) {
    if (!f.def) continue;
    const padsOut = model.pads.filter((p) => p.footprintId === f.fp.id && !p.shape.poly.every((pt) => pointInPolygon(pt, outline)));
    if (padsOut.length > 0) out.push(violation('error', 'OUTSIDE_BOARD', `${f.fp.reference} is not entirely on the board`, f.fp.position, [`footprint:${f.fp.id}`], { ref: f.fp.reference }));
  }
  for (let i = 0; i < model.footprints.length; i++) {
    for (let j = i + 1; j < model.footprints.length; j++) {
      const a = model.footprints[i]!;
      const b = model.footprints[j]!;
      if (!a.def || !b.def || a.layer !== b.layer || !boxesOverlap(a.courtyardBox, b.courtyardBox)) continue;
      if (polygonDistance(a.courtyard, b.courtyard) === 0) {
        out.push(
          violation('warning', 'COURTYARD_OVERLAP', `${a.fp.reference} and ${b.fp.reference} courtyards overlap`, a.fp.position, [`footprint:${a.fp.id}`, `footprint:${b.fp.id}`], {
            a: a.fp.reference,
            b: b.fp.reference,
          }),
        );
      }
    }
  }

  // Track and via sizes.
  for (const t of model.pcb.tracks) {
    if (t.width < rules.minTrackWidth) {
      out.push(
        violation('error', 'TRACK_WIDTH', `Track width ${fmt(t.width)} is below the minimum ${fmt(rules.minTrackWidth)}`, t.start, [`track:${t.id}`], {
          width: fmt(t.width),
          min: fmt(rules.minTrackWidth),
        }),
      );
    }
  }
  for (const v of model.pcb.vias) {
    if (v.diameter < rules.minViaDiameter) {
      out.push(violation('error', 'VIA_DIAMETER', `Via diameter ${fmt(v.diameter)} is below ${fmt(rules.minViaDiameter)}`, v.position, [`via:${v.id}`], { diameter: fmt(v.diameter), min: fmt(rules.minViaDiameter) }));
    }
    if (v.drill < rules.minViaDrill) {
      out.push(violation('error', 'VIA_DRILL', `Via drill ${fmt(v.drill)} is below ${fmt(rules.minViaDrill)}`, v.position, [`via:${v.id}`], { drill: fmt(v.drill), min: fmt(rules.minViaDrill) }));
    }
    const ring = (v.diameter - v.drill) / 2;
    if (ring < rules.minAnnularRing) {
      out.push(violation('error', 'ANNULAR_RING', `Via annular ring ${fmt(ring)} is below ${fmt(rules.minAnnularRing)}`, v.position, [`via:${v.id}`], { ring: fmt(ring), min: fmt(rules.minAnnularRing) }));
    }
  }

  // Copper clearance and shorts between different nets on a shared layer.
  const index = new Map(model.copper.map((c, i) => [c.key, i]));
  model.copper.forEach((a, i) => {
    const near = model.hash.query({ minX: a.box.minX - rules.clearance, minY: a.box.minY - rules.clearance, maxX: a.box.maxX + rules.clearance, maxY: a.box.maxY + rules.clearance });
    for (const b of near) {
      const j = index.get(b.key)!;
      if (j <= i || !sharesLayer(a, b)) continue;
      if (a.kind === 'pad' && b.kind === 'pad' && a.footprintId === b.footprintId) continue; // designed together
      if (a.net === b.net) continue; // same net, or both unassigned (floating copper doesn't conflict)
      if (!boxesOverlap(a.box, b.box, rules.clearance)) continue;
      const gap = shapeGap(a.shape, b.shape);
      if (gap >= rules.clearance - 1) continue;
      const where = gapLocation(a.shape, b.shape);
      if (gap <= 0) {
        if (a.net === '' || b.net === '') {
          // Unassigned copper touching a net is not a short, but it is dangling copper; report as clearance.
          out.push(violation('error', 'CLEARANCE', `${label(model, a)} and ${label(model, b)} touch, but one of them has no net`, where, [a.key, b.key], pairParams(model, 'touch', a, b)));
        } else {
          out.push(violation('error', 'SHORT', `Short circuit: ${label(model, a)} (${a.net}) touches ${label(model, b)} (${b.net})`, where, [a.key, b.key], pairParams(model, 'items', a, b)));
        }
      } else {
        out.push(
          violation('error', 'CLEARANCE', `Clearance ${fmt(gap)} between ${label(model, a)} and ${label(model, b)} is below ${fmt(rules.clearance)}`, where, [a.key, b.key], pairParams(model, 'gap', a, b, { gap: fmt(gap), min: fmt(rules.clearance) })),
        );
      }
    }
  });

  // Islands that join pads of different nets (shorts through tracks of the "right" net).
  for (const island of islands.islands) {
    const nets = new Set(island.filter((c) => c.kind === 'pad' && c.net).map((c) => c.net));
    if (nets.size > 1) {
      const first = island.find((c) => c.kind === 'pad')!;
      const already = out.some((v) => v.code === 'SHORT' && island.some((c) => v.items.includes(c.key)));
      if (!already) {
        out.push(violation('error', 'SHORT', `Copper connects nets ${[...nets].join(', ')}`, shapeCenter(first.shape), island.map((c) => c.key), { variant: 'nets', nets: [...nets].join(', '), count: nets.size }));
      }
    }
  }

  // Drill-to-drill clearance (holes of one footprint are the part's own geometry, as for its pads).
  const footprintOf = (key: string) => (key.startsWith('pad:') ? key.slice(4, key.indexOf('|')) : null);
  for (let i = 0; i < model.drills.length; i++) {
    for (let j = i + 1; j < model.drills.length; j++) {
      const a = model.drills[i]!;
      const b = model.drills[j]!;
      const fa = footprintOf(a.key);
      if (fa !== null && fa === footprintOf(b.key)) continue;
      const gap = dist(a.center, b.center) - a.diameter / 2 - b.diameter / 2;
      if (gap < rules.holeClearance) {
        out.push(
          violation('error', 'HOLE_CLEARANCE', `Holes are ${fmt(Math.max(0, gap))} apart (minimum ${fmt(rules.holeClearance)})`, { x: (a.center.x + b.center.x) / 2, y: (a.center.y + b.center.y) / 2 }, [a.key, b.key], {
            gap: fmt(Math.max(0, gap)),
            min: fmt(rules.holeClearance),
          }),
        );
      }
    }
  }

  // Copper to board edge.
  for (const item of model.copper) {
    const inside = item.shape.poly.every((p) => pointInPolygon(p, outline));
    const gap = shapeToOutlineGap(item.shape, outline);
    if (!inside) {
      out.push(violation('error', 'COPPER_OUTSIDE', `${label(model, item)} extends outside the board`, shapeCenter(item.shape), [item.key], itemParams(model, item)));
    } else if (gap < rules.edgeClearance) {
      out.push(
        violation('error', 'EDGE_CLEARANCE', `${label(model, item)} is ${fmt(Math.max(0, gap))} from the board edge (minimum ${fmt(rules.edgeClearance)})`, shapeCenter(item.shape), [item.key], itemParams(model, item, { gap: fmt(Math.max(0, gap)), min: fmt(rules.edgeClearance) })),
      );
    }
  }
  for (const d of model.drills) {
    if (!pointInPolygon(d.center, outline)) out.push(violation('error', 'COPPER_OUTSIDE', 'A drilled hole is outside the board', d.center, [d.key], { variant: 'drill' }));
  }

  // Unrouted connections.
  const unrouted = new Map<string, number>();
  for (const r of ratsnest) unrouted.set(r.net, (unrouted.get(r.net) ?? 0) + 1);
  for (const [net, count] of unrouted) {
    const first = ratsnest.find((r) => r.net === net)!;
    out.push(violation('error', 'UNROUTED', `Net ${net}: ${count} unrouted connection${count === 1 ? '' : 's'}`, first.a, [`net:${net}`], { net, count }));
  }

  // Dangling track ends: an end touching nothing else on its layer.
  for (const t of model.pcb.tracks) {
    const item = model.byKey.get(`track:${t.id}`)!;
    for (const end of [t.start, t.end]) {
      const probe = { poly: [end], r: t.width / 2 };
      const touching = [...model.hash.query({ minX: end.x - t.width, minY: end.y - t.width, maxX: end.x + t.width, maxY: end.y + t.width })].some(
        (o) => o.key !== item.key && o.layers.includes(t.layer) && shapeGap(probe, o.shape) <= 1e-3,
      );
      if (!touching) out.push(violation('warning', 'DANGLING_TRACK', `Track end is not connected (${t.net || 'no net'})`, end, [item.key], t.net ? { net: t.net } : { variant: 'noNet' }));
    }
  }

  // Silkscreen over exposed pads (other footprints' silk and board text).
  for (const s of model.silk) {
    const layer = s.layer === 'F.SilkS' ? 'F.Cu' : 'B.Cu';
    for (const pad of model.pads) {
      if (pad.footprintId === s.footprintId || !pad.layers.includes(layer)) continue;
      if (shapeGap(s.shape, pad.shape) < model.pcb.rules.silkClearance) {
        out.push(violation('warning', 'SILK_OVER_PAD', `Silkscreen overlaps pad ${pad.reference}.${pad.number}`, pad.center, [pad.key], { pad: `${pad.reference}.${pad.number}` }));
        break;
      }
    }
  }

  return dedupe(out).sort((a, b) => (a.severity === b.severity ? a.code.localeCompare(b.code) : a.severity === 'error' ? -1 : 1));
}

function dedupe(list: DrcViolation[]): DrcViolation[] {
  const seen = new Set<string>();
  return list.filter((v) => (seen.has(v.id) ? false : (seen.add(v.id), true)));
}
