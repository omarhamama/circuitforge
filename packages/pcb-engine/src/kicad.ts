/**
 * KiCad footprint (.kicad_mod) → FootprintDef.
 *
 * Used by scripts/import-kicad-footprints.ts to convert the official KiCad
 * footprint library (CC-BY-SA 4.0 with the KiCad libraries exception; the
 * converted data stays under that license) and, later, footprints users
 * import themselves. Files are external input: the reader is a plain
 * S-expression tokenizer with size and depth limits, nothing is evaluated.
 *
 * KiCad and CircuitForge share the axes (mm → nm, +y down, angles counter-
 * clockwise on screen). What doesn't map one to one is approximated in the
 * safe direction and listed in `notes` (and in the footprint's source):
 * custom and trapezoid pads become their bounding rectangle, chamfers are
 * ignored (both only ever add copper, so clearance checks stay conservative),
 * slot drills become a round drill of the slot's length. Footprints whose
 * copper can't be represented (pads on the back layer only, offset drills)
 * are skipped with a reason rather than converted wrong. 3D model references
 * are kept as written, with KiCad's transform (see models3d.ts).
 */
import { parseSexpr, sChild as child, sChildren as children, sHead as head, sIsList as isList, sNum as num, sStr as str, type SNode } from '@circuitforge/core-model';
import type { BodyPrimitive, FootprintDef, FootprintModel, FpGraphic, FpPoint, PadDef, PadShape } from './footprint-types';

export { parseSexpr, type SNode } from '@circuitforge/core-model';

const nm = (v: number) => Math.round(v * 1e6) || 0;
const pt = (n: SNode[] | undefined): FpPoint => {
  if (!n) throw new Error('missing point');
  return { x: nm(num(n[1])), y: nm(num(n[2])) };
};

export interface KicadConversion {
  def: FootprintDef | null;
  /** Why the footprint wasn't converted. */
  skipped?: string;
  /** Approximations made. */
  notes: string[];
}

export interface KicadSource {
  /** KiCad library name ("Resistor_SMD"); the footprint becomes "Resistor_SMD:R_0805_2012Metric". */
  library: string;
  /** Library release the file came from ("10.0.7"). */
  version: string;
  /** Provenance to record instead of the KiCad library's (a file the user imported). */
  source?: string;
}

/** Converts one .kicad_mod file. */
export function convertKicadFootprint(text: string, src: KicadSource): KicadConversion {
  const notes = new Set<string>();
  let root: SNode;
  try {
    root = parseSexpr(text);
  } catch (err) {
    return { def: null, skipped: `unreadable: ${(err as Error).message}`, notes: [] };
  }
  if (!isList(root) || (head(root) !== 'footprint' && head(root) !== 'module')) return { def: null, skipped: 'not a footprint', notes: [] };
  try {
    return convert(root, src, notes);
  } catch (err) {
    return { def: null, skipped: `unsupported: ${(err as Error).message}`, notes: [...notes] };
  }
}

function convert(root: SNode[], src: KicadSource, notes: Set<string>): KicadConversion {
  const name = str(root[1]);
  if (!/^[A-Za-z0-9_.+\-,()\[\] ]{1,120}$/.test(name)) return { def: null, skipped: 'unusual name', notes: [] };
  const attr = child(root, 'attr');
  const description = str(child(root, 'descr')?.[1]).slice(0, 400);
  const tags = str(child(root, 'tags')?.[1])
    .split(/[\s,]+/)
    .map((t) => t.toLowerCase())
    .filter((t) => t.length > 0 && t.length < 40)
    .slice(0, 20);

  // Pads.
  const pads: PadDef[] = [];
  for (const p of children(root, 'pad')) {
    const pad = convertPad(p, notes);
    if (pad === 'back') return { def: null, skipped: 'copper pads on the back layer only', notes: [...notes] };
    if (pad === 'offset') return { def: null, skipped: 'a drill offset from its pad', notes: [...notes] };
    if (pad) pads.push(pad);
  }
  if (pads.length === 0) return { def: null, skipped: 'no pads', notes: [...notes] };

  // Graphics by layer.
  const silk: FpGraphic[] = [];
  const fab: FpGraphic[] = [];
  const court: FpGraphic[] = [];
  for (const g of root) {
    if (!isList(g)) continue;
    const kind = head(g);
    if (!kind || !kind.startsWith('fp_') || kind === 'fp_text' || kind === 'fp_text_box') continue;
    const layer = str(child(g, 'layer')?.[1]);
    const target = layer === 'F.SilkS' ? silk : layer === 'F.Fab' ? fab : layer === 'F.CrtYd' ? court : null;
    if (!target) continue;
    const converted = convertGraphic(g, notes);
    if (converted) target.push(...converted);
  }

  const padBox = boxOf(pads.flatMap((p) => padCorners(p)));
  const fabBox = fab.length ? boxOf(fab.flatMap(graphicPoints)) : null;
  const courtBox = court.length ? boxOf(court.flatMap(graphicPoints)) : null;
  let courtyard: FootprintDef['courtyard'];
  if (courtBox) courtyard = rect(courtBox);
  else {
    notes.add('no courtyard in the source: derived from the pads and body + 0.25 mm');
    const b = union(padBox, fabBox);
    const m = 250_000;
    courtyard = rect({ minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m });
  }

  // A plain box over the body outline, for the 3D view.
  const through = attr ? attr.includes('through_hole') : pads.some((p) => p.kind === 'tht');
  const bodyBox = fabBox ?? shrink(courtBox ?? padBox, 250_000);
  const body: BodyPrimitive[] =
    bodyBox.maxX > bodyBox.minX && bodyBox.maxY > bodyBox.minY
      ? [
          {
            kind: 'box',
            center: { x: Math.round((bodyBox.minX + bodyBox.maxX) / 2), y: Math.round((bodyBox.minY + bodyBox.maxY) / 2) },
            size: { w: bodyBox.maxX - bodyBox.minX, h: bodyBox.maxY - bodyBox.minY },
            z: 0,
            height: through ? 4_000_000 : 1_000_000,
            color: '#3a3a3c',
          },
        ]
      : [];

  // KiCad 3D models, kept as written (the viewer draws them when the KiCad 3D library is installed).
  const models = children(root, 'model')
    .map(convertModel)
    .filter((m): m is FootprintModel => m !== null);
  const shown = models.filter((m) => !m.hidden);

  const reference = children(root, 'property').find((p) => str(p[1]) === 'Reference') ?? children(root, 'fp_text').find((t) => str(t[1]) === 'reference');
  const refAt = reference ? child(reference, 'at') : undefined;
  const referenceAt = refAt ? pt(refAt) : { x: 0, y: courtyard.y - 1_000_000 };

  const noteList = [...notes];
  return {
    def: {
      name: `${src.library}:${name}`,
      description,
      keywords: [...new Set([...tags, src.library.toLowerCase()])],
      pads,
      silk,
      fab,
      courtyard,
      body,
      ...(models.length ? { models } : {}),
      referenceAt,
      source:
        (src.source ?? `KiCad footprint library ${src.version} (${src.library}), CC-BY-SA 4.0 with the KiCad libraries exception; converted by CircuitForge.`) +
        ' ' +
        (shown.length
          ? `3D: KiCad's model ${shown.map((m) => m.path.split('/').pop()).join(', ')} when the KiCad 3D library is installed, else an approximate box over the body outline.`
          : '3D body: an approximate box over the body outline.') +
        `${noteList.length ? ` Approximations: ${noteList.join('; ')}.` : ''}`,
    },
    notes: noteList,
  };
}

function convertPad(p: SNode[], notes: Set<string>): PadDef | 'back' | 'offset' | null {
  const number = str(p[1]);
  const type = str(p[2]);
  const shape = str(p[3]);
  const layers = (child(p, 'layers') ?? []).slice(1).map(str);
  const at = child(p, 'at');
  const size = child(p, 'size');
  if (!at || !size) throw new Error('pad without position or size');
  const hasFront = layers.some((l) => l === 'F.Cu' || l === '*.Cu');
  const hasBack = layers.some((l) => l === 'B.Cu' || l === '*.Cu');
  let kind: PadDef['kind'];
  if (type === 'np_thru_hole') kind = 'npth';
  else if (type === 'thru_hole') kind = 'tht';
  else if (type === 'smd' || type === 'connect') {
    if (!hasFront && hasBack) return 'back';
    if (!hasFront) return null; // no copper (paste-only apertures)
    kind = 'smd';
  } else throw new Error(`pad type ${type}`);
  let w = nm(num(size[1]));
  let h = nm(num(size[2] ?? size[1]));
  let center = { x: nm(num(at[1])), y: nm(num(at[2])) };
  const rotation = at[3] !== undefined ? num(at[3]) : 0;
  let padShape: PadShape;
  let roundness: number | undefined;
  switch (shape) {
    case 'rect':
    case 'circle':
    case 'oval':
      padShape = shape;
      break;
    case 'roundrect': {
      padShape = 'roundrect';
      const r = Number(str(child(p, 'roundrect_rratio')?.[1]));
      roundness = Number.isFinite(r) && r > 0 ? Math.min(0.5, r) : 0.25;
      break;
    }
    case 'trapezoid':
      padShape = 'rect';
      notes.add('trapezoid pads shown as their bounding rectangle');
      break;
    case 'custom': {
      // Anchor plus primitive shapes: the bounding rectangle of all of them, in pad-local coordinates.
      padShape = 'rect';
      notes.add('custom-shaped pads shown as their bounding rectangle');
      const pts: FpPoint[] = [
        { x: -w / 2, y: -h / 2 },
        { x: w / 2, y: h / 2 },
      ];
      for (const prim of (child(p, 'primitives') ?? []).slice(1)) {
        if (!isList(prim)) continue;
        const width = strokeWidth(prim);
        for (const g of convertGraphic(prim, notes, true) ?? []) {
          for (const q of graphicPoints(g)) pts.push({ x: q.x - width / 2, y: q.y - width / 2 }, { x: q.x + width / 2, y: q.y + width / 2 });
        }
      }
      const b = boxOf(pts);
      // Re-centre on the box; the box is in the pad's own (unrotated) frame.
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      const a = (-rotation * Math.PI) / 180;
      center = { x: Math.round(center.x + cx * Math.cos(a) - cy * Math.sin(a)), y: Math.round(center.y + cx * Math.sin(a) + cy * Math.cos(a)) };
      w = b.maxX - b.minX;
      h = b.maxY - b.minY;
      break;
    }
    default:
      throw new Error(`pad shape ${shape}`);
  }
  if (child(p, 'chamfer_ratio') || child(p, 'chamfer')) notes.add('chamfered pad corners ignored');
  let drill: number | undefined;
  const d = child(p, 'drill');
  if (d && kind !== 'smd') {
    if (child(d, 'offset')) {
      const off = child(d, 'offset')!;
      if (num(off[1]) !== 0 || num(off[2]) !== 0) return 'offset';
    }
    const values = d.slice(1).filter((v): v is string => typeof v === 'string' && v !== 'oval');
    if (d.includes('oval')) {
      notes.add('slot drills shown as a round drill of the slot length');
      drill = nm(Math.max(num(values[0]), num(values[1] ?? values[0])));
    } else drill = nm(num(values[0]));
  }
  if ((kind === 'tht' || kind === 'npth') && !drill) throw new Error('through-hole pad without a drill');
  if (padShape === 'circle') h = w;
  if (w <= 0 || h <= 0) throw new Error('pad without size');
  return { number, kind, shape: padShape, at: center, size: { w, h }, rotation: normalizeAngle(rotation), ...(roundness ? { roundness } : {}), ...(drill ? { drill } : {}) };
}

/**
 * One `(model "path" (offset (xyz …)) (scale (xyz …)) (rotate (xyz …)))`.
 * Legacy files give the offset as `(at (xyz …))` in inches. Values outside
 * what a footprint could mean are rejected rather than clamped.
 */
function convertModel(m: SNode[]): FootprintModel | null {
  const path = str(m[1]);
  if (!path || path.length > 300) return null;
  const xyz = (name: string, fallback: [number, number, number]): [number, number, number] | null => {
    const node = child(m, name);
    if (!node) return fallback;
    const v = child(node, 'xyz');
    if (!v) return null;
    const out = [Number(str(v[1])), Number(str(v[2])), Number(str(v[3]))];
    return out.every(Number.isFinite) ? (out as [number, number, number]) : null;
  };
  let offset = xyz('offset', [0, 0, 0]);
  if (!child(m, 'offset') && child(m, 'at')) offset = xyz('at', [0, 0, 0])?.map((v) => v * 25.4) as [number, number, number] | null;
  const scale = xyz('scale', [1, 1, 1]);
  const rotate = xyz('rotate', [0, 0, 0]);
  if (!offset || !scale || !rotate) return null;
  if (offset.some((v) => Math.abs(v) > 1000) || scale.some((v) => v === 0 || Math.abs(v) > 100) || rotate.some((v) => Math.abs(v) > 3600)) return null;
  // `hide` is bare in older files, `(hide yes)` in newer ones.
  const hide = child(m, 'hide');
  const hidden = m.includes('hide') || (hide !== undefined && str(hide[1]) !== 'no');
  const opacityNode = child(m, 'opacity');
  const opacity = opacityNode ? Number(str(opacityNode[1])) : 1;
  return { path, offset, scale, rotate, ...(hidden ? { hidden } : {}), ...(Number.isFinite(opacity) && opacity >= 0 && opacity < 1 ? { opacity } : {}) };
}

function strokeWidth(g: SNode[]): number {
  const stroke = child(g, 'stroke');
  const w = stroke ? child(stroke, 'width') : child(g, 'width');
  return w ? nm(num(w[1])) : 0;
}

function filled(g: SNode[]): boolean {
  const f = str(child(g, 'fill')?.[1]);
  return f === 'solid' || f === 'yes';
}

/** fp_line / fp_rect / fp_circle / fp_arc / fp_poly / fp_curve (or the gr_* pad primitives) → FpGraphic. */
function convertGraphic(g: SNode[], notes: Set<string>, primitive = false): FpGraphic[] | null {
  const kind = head(g)!.replace(/^(fp|gr)_/, '');
  const width = strokeWidth(g);
  switch (kind) {
    case 'line':
      return [{ kind: 'line', a: pt(child(g, 'start')), b: pt(child(g, 'end')), width }];
    case 'rect': {
      const a = pt(child(g, 'start'));
      const b = pt(child(g, 'end'));
      return [{ kind: 'poly', points: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], width, fill: filled(g) }];
    }
    case 'circle': {
      const c = pt(child(g, 'center'));
      const e = pt(child(g, 'end'));
      return [{ kind: 'circle', center: c, radius: Math.round(Math.hypot(e.x - c.x, e.y - c.y)), width, fill: filled(g) }];
    }
    case 'arc': {
      const mid = child(g, 'mid');
      if (mid) return [arcThrough(pt(child(g, 'start')), pt(mid), pt(child(g, 'end')), width)];
      // Legacy: (start = centre) (end = start point) (angle = sweep, clockwise on screen).
      const c = pt(child(g, 'start'));
      const s = pt(child(g, 'end'));
      const sweep = num(child(g, 'angle')?.[1]);
      const r = Math.round(Math.hypot(s.x - c.x, s.y - c.y));
      const a0 = angleOf(c, s);
      const a1 = a0 - sweep;
      return [{ kind: 'arc', center: c, radius: r, start: normalizeAngle(Math.min(a0, a1)), end: normalizeAngle(Math.max(a0, a1)), width }];
    }
    case 'poly': {
      const pts = child(g, 'pts');
      const points = (pts ?? []).filter((x): x is SNode[] => head(x) === 'xy').map((x) => pt(x));
      if ((pts ?? []).some((x) => head(x) === 'arc')) notes.add('arcs inside polygons drawn as straight segments');
      if (points.length < 2) return null;
      return [{ kind: 'poly', points, width, fill: primitive ? true : filled(g) }];
    }
    case 'curve': {
      const pts = (child(g, 'pts') ?? []).filter((x): x is SNode[] => head(x) === 'xy').map((x) => pt(x));
      if (pts.length !== 4) return null;
      const out: FpGraphic[] = [];
      let prev = pts[0]!;
      for (let k = 1; k <= 12; k++) {
        const t = k / 12;
        const u = 1 - t;
        const p = {
          x: Math.round(u * u * u * pts[0]!.x + 3 * u * u * t * pts[1]!.x + 3 * u * t * t * pts[2]!.x + t * t * t * pts[3]!.x),
          y: Math.round(u * u * u * pts[0]!.y + 3 * u * u * t * pts[1]!.y + 3 * u * t * t * pts[2]!.y + t * t * t * pts[3]!.y),
        };
        out.push({ kind: 'line', a: prev, b: p, width });
        prev = p;
      }
      return out;
    }
    default:
      return null;
  }
}

/** Angle of `p` around `c`, counter-clockwise on screen (y down), in degrees. */
function angleOf(c: FpPoint, p: FpPoint): number {
  return (Math.atan2(-(p.y - c.y), p.x - c.x) * 180) / Math.PI;
}

function normalizeAngle(a: number): number {
  const r = ((a % 360) + 360) % 360;
  return Math.round(r * 1e6) / 1e6;
}

/** The arc through three points, as centre/radius and a counter-clockwise start→end sweep. */
function arcThrough(s: FpPoint, m: FpPoint, e: FpPoint, width: number): FpGraphic {
  const ax = s.x;
  const ay = s.y;
  const bx = m.x;
  const by = m.y;
  const cx = e.x;
  const cy = e.y;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-6) return { kind: 'line', a: s, b: e, width };
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const center = { x: Math.round(ux) || 0, y: Math.round(uy) || 0 };
  const radius = Math.round(Math.hypot(ax - ux, ay - uy));
  const a0 = angleOf(center, s);
  const am = angleOf(center, m);
  const a1 = angleOf(center, e);
  // Counter-clockwise from a0 passes through am before a1?
  const ccw = (x: number) => (((x - a0) % 360) + 360) % 360;
  const counterClockwise = ccw(am) < ccw(a1);
  return counterClockwise
    ? { kind: 'arc', center, radius, start: normalizeAngle(a0), end: normalizeAngle(a1), width }
    : { kind: 'arc', center, radius, start: normalizeAngle(a1), end: normalizeAngle(a0), width };
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function boxOf(points: FpPoint[]): Box {
  let b: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of points) b = { minX: Math.min(b.minX, p.x), minY: Math.min(b.minY, p.y), maxX: Math.max(b.maxX, p.x), maxY: Math.max(b.maxY, p.y) };
  return b.minX === Infinity ? { minX: 0, minY: 0, maxX: 0, maxY: 0 } : b;
}

const union = (a: Box, b: Box | null): Box => (b ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : a);
const shrink = (b: Box, m: number): Box => ({ minX: b.minX + m, minY: b.minY + m, maxX: b.maxX - m, maxY: b.maxY - m });
const rect = (b: Box) => ({ x: b.minX, y: b.minY, w: b.maxX - b.minX, h: b.maxY - b.minY });

function padCorners(p: PadDef): FpPoint[] {
  const a = (-p.rotation * Math.PI) / 180;
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => {
    const x = (sx! * p.size.w) / 2;
    const y = (sy! * p.size.h) / 2;
    return { x: Math.round(p.at.x + x * Math.cos(a) - y * Math.sin(a)), y: Math.round(p.at.y + x * Math.sin(a) + y * Math.cos(a)) };
  });
}

function graphicPoints(g: FpGraphic): FpPoint[] {
  switch (g.kind) {
    case 'line':
      return [g.a, g.b];
    case 'poly':
      return g.points;
    case 'circle':
    case 'arc':
      return [
        { x: g.center.x - g.radius, y: g.center.y - g.radius },
        { x: g.center.x + g.radius, y: g.center.y + g.radius },
      ];
  }
}
