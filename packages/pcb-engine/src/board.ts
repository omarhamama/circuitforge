import type { CopperLayer, PcbDocument, PcbFootprint } from '@circuitforge/core-model';
import type { FootprintDef, FpGraphic, PadDef } from './footprint-types';
import { BoxHash, circleShape, footprintTransform, padLocalShape, segmentShape, shapeBox, transformShape, type Box, type Pt, type Shape } from './geometry';
import type { FootprintResolver } from './nets';

/**
 * World-space view of a board: every pad, track, via and hole as a copper
 * shape with layers and net, plus placed footprint outlines and silkscreen.
 * Built once per document version and shared by rendering, DRC, ratsnest and
 * hit-testing.
 */

export type ItemKind = 'pad' | 'track' | 'via' | 'hole';

export interface CopperItem {
  /**
   * Unique key: "pad:<footprintId>|<number>" (a second pad with the same number — the twin legs of a
   * tactile switch — gets "#2", …), "track:<id>", "via:<id>", "hole:<id>".
   */
  key: string;
  kind: ItemKind;
  id: string;
  footprintId?: string;
  layers: CopperLayer[];
  shape: Shape;
  box: Box;
  net: string;
}

export interface PadInstance {
  key: string;
  footprintId: string;
  componentId: string;
  reference: string;
  number: string;
  net: string;
  def: PadDef;
  layers: CopperLayer[];
  shape: Shape;
  center: Pt;
  drill: number | null;
}

export interface DrillHole {
  key: string;
  center: Pt;
  diameter: number;
  plated: boolean;
}

export interface SilkSegment {
  footprintId: string | null;
  layer: 'F.SilkS' | 'B.SilkS';
  shape: Shape;
}

export interface PlacedFootprint {
  fp: PcbFootprint;
  def: FootprintDef | undefined;
  transform: (p: Pt) => Pt;
  /** Courtyard as a world polygon (4 corners). */
  courtyard: Pt[];
  courtyardBox: Box;
  layer: CopperLayer;
}

export interface BoardModel {
  pcb: PcbDocument;
  footprints: PlacedFootprint[];
  pads: PadInstance[];
  copper: CopperItem[];
  byKey: Map<string, CopperItem>;
  drills: DrillHole[];
  silk: SilkSegment[];
  hash: BoxHash<CopperItem>;
  /** Net → pad keys. */
  netPads: Map<string, string[]>;
  missingFootprints: PcbFootprint[];
}

export const HASH_CELL = 2_000_000; // 2 mm

export function sideLayer(side: PcbFootprint['side']): CopperLayer {
  return side === 'back' ? 'B.Cu' : 'F.Cu';
}

/** Silk artwork as world capsules (circles and arcs as polylines). */
export function graphicSegments(g: FpGraphic, t: (p: Pt) => Pt): Shape[] {
  const seg = (a: Pt, b: Pt, w: number) => segmentShape(t(a), t(b), w);
  switch (g.kind) {
    case 'line':
      return [seg(g.a, g.b, g.width)];
    case 'poly': {
      const out: Shape[] = [];
      for (let i = 0; i + 1 < g.points.length; i++) out.push(seg(g.points[i]!, g.points[i + 1]!, g.width));
      if (g.fill && g.points.length > 2) out.push(seg(g.points[g.points.length - 1]!, g.points[0]!, g.width));
      return out;
    }
    case 'circle':
    case 'arc': {
      const start = g.kind === 'arc' ? g.start : 0;
      let end = g.kind === 'arc' ? g.end : 360;
      while (end <= start) end += 360;
      const steps = Math.max(4, Math.ceil((end - start) / 15));
      const pts: Pt[] = [];
      for (let i = 0; i <= steps; i++) {
        const a = ((start + ((end - start) * i) / steps) * Math.PI) / 180;
        pts.push({ x: g.center.x + g.radius * Math.cos(a), y: g.center.y - g.radius * Math.sin(a) });
      }
      const out: Shape[] = [];
      for (let i = 0; i + 1 < pts.length; i++) out.push(seg(pts[i]!, pts[i + 1]!, g.width));
      return out;
    }
  }
}

export function buildBoardModel(pcb: PcbDocument, resolve: FootprintResolver, padNet: (componentId: string, pad: string) => string): BoardModel {
  const footprints: PlacedFootprint[] = [];
  const pads: PadInstance[] = [];
  const copper: CopperItem[] = [];
  const drills: DrillHole[] = [];
  const silk: SilkSegment[] = [];
  const missingFootprints: PcbFootprint[] = [];
  const addCopper = (item: Omit<CopperItem, 'box'>) => copper.push({ ...item, box: shapeBox(item.shape) });

  for (const fp of pcb.footprints) {
    const def = resolve(fp.footprint);
    const transform = footprintTransform(fp);
    const layer = sideLayer(fp.side);
    if (!def) {
      missingFootprints.push(fp);
      footprints.push({ fp, def, transform, courtyard: [], courtyardBox: { minX: fp.position.x, minY: fp.position.y, maxX: fp.position.x, maxY: fp.position.y }, layer });
      continue;
    }
    const c = def.courtyard;
    const courtyard = [
      { x: c.x, y: c.y },
      { x: c.x + c.w, y: c.y },
      { x: c.x + c.w, y: c.y + c.h },
      { x: c.x, y: c.y + c.h },
    ].map(transform);
    footprints.push({ fp, def, transform, courtyard, courtyardBox: shapeBox({ poly: courtyard, r: 0 }), layer });
    const seen = new Map<string, number>();
    for (const pad of def.pads) {
      const shape = transformShape(padLocalShape(pad), transform);
      const center = transform(pad.at);
      const n = (seen.get(pad.number) ?? 0) + 1;
      seen.set(pad.number, n);
      const key = `pad:${fp.id}|${pad.number}${n > 1 ? `#${n}` : ''}`;
      const net = pad.number ? padNet(fp.componentId, pad.number) : '';
      const layers: CopperLayer[] = pad.kind === 'smd' ? [layer] : pad.kind === 'tht' ? ['F.Cu', 'B.Cu'] : [];
      pads.push({ key, footprintId: fp.id, componentId: fp.componentId, reference: fp.reference, number: pad.number, net, def: pad, layers, shape, center, drill: pad.drill ?? null });
      if (layers.length > 0) addCopper({ key, kind: 'pad', id: key, footprintId: fp.id, layers, shape, net });
      if (pad.drill) drills.push({ key, center, diameter: pad.drill, plated: pad.kind === 'tht' });
    }
    const silkLayer = fp.side === 'back' ? 'B.SilkS' : 'F.SilkS';
    for (const g of def.silk) for (const shape of graphicSegments(g, transform)) silk.push({ footprintId: fp.id, layer: silkLayer, shape });
  }
  for (const t of pcb.tracks) addCopper({ key: `track:${t.id}`, kind: 'track', id: t.id, layers: [t.layer], shape: segmentShape(t.start, t.end, t.width), net: t.net });
  for (const v of pcb.vias) {
    addCopper({ key: `via:${v.id}`, kind: 'via', id: v.id, layers: ['F.Cu', 'B.Cu'], shape: circleShape(v.position, v.diameter), net: v.net });
    drills.push({ key: `via:${v.id}`, center: v.position, diameter: v.drill, plated: true });
  }
  for (const h of pcb.holes) {
    if (h.plated) addCopper({ key: `hole:${h.id}`, kind: 'hole', id: h.id, layers: ['F.Cu', 'B.Cu'], shape: circleShape(h.position, h.padDiameter), net: h.net });
    drills.push({ key: `hole:${h.id}`, center: h.position, diameter: h.drill, plated: h.plated });
  }
  for (const text of pcb.texts) {
    // Text is checked by its bounding box: width ≈ 0.6 × height per character.
    const w = text.text.length * text.size * 0.6;
    const a = { x: text.position.x, y: text.position.y };
    const b = { x: text.position.x + w, y: text.position.y };
    silk.push({ footprintId: null, layer: text.layer, shape: segmentShape(a, b, text.size) });
  }

  const hash = new BoxHash<CopperItem>(HASH_CELL);
  for (const item of copper) hash.insert(item.box, item);
  const netPads = new Map<string, string[]>();
  for (const p of pads) {
    if (!p.net || p.layers.length === 0) continue;
    const list = netPads.get(p.net) ?? [];
    list.push(p.key);
    netPads.set(p.net, list);
  }
  return { pcb, footprints, pads, copper, byKey: new Map(copper.map((c) => [c.key, c])), drills, silk, hash, netPads, missingFootprints };
}

export function sharesLayer(a: CopperItem, b: CopperItem): boolean {
  return a.layers.some((l) => b.layers.includes(l));
}

export type { Pt, Shape };
