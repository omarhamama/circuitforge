import {
  parseSexpr,
  sChild as child,
  sChildren as children,
  sHead as head,
  sIsList as isList,
  sNum as num,
  sStr as str,
  StoredSymbolSchema,
  type ProjectLibrary,
  type SNode,
  type StoredSymbol,
} from '@circuitforge/core-model';
import { ComponentLibrary } from './catalog';
import type { ComponentDefinition, PinDefinition, SymbolPrimitive } from './types';

/**
 * Parts imported from KiCad symbol libraries (.kicad_sym) the user brings.
 *
 * A symbol becomes a part with its pins and drawing, and no simulation
 * model: it is placed, wired, listed in the BOM and put on the board (pin
 * numbers are pad numbers, as in KiCad), and analog simulation leaves it out
 * with a warning. Files are external input: the reader is bounded and every
 * converted symbol is validated against the document schema.
 *
 * KiCad draws symbols in millimetres with +y up; CircuitForge uses 10 units
 * per 2.54 mm grid step with +y down.
 */

export const IMPORTED_MODEL_SOURCE = 'None: an imported part has no simulation model';

const UNIT = 0.254;
const u = (mm: number) => Math.round((mm / UNIT) * 100) / 100 || 0;
const uy = (mm: number) => Math.round((-mm / UNIT) * 100) / 100 || 0;
const r2 = (x: number) => Math.round(x * 100) / 100 || 0;

export interface SymbolConversion {
  symbols: StoredSymbol[];
  skipped: { name: string; reason: string }[];
}

export interface SymbolConversionOptions {
  /** Provenance stored with every converted part (by default it names the file and says its own license applies). */
  source?: string;
  /** At most this many symbols are converted (default 1000). */
  maxSymbols?: number;
  /** Largest file read, in bytes (default 4 MB). */
  maxBytes?: number;
}

/** Converts every symbol of a .kicad_sym file that can be represented. */
export function convertKicadSymbolLibrary(text: string, fileLabel: string, options: SymbolConversionOptions = {}): SymbolConversion {
  return convertKicadSymbolFiles([{ text, label: fileLabel }], options);
}

/**
 * Converts the symbols of several .kicad_sym files together, so a symbol can
 * extend one in another file: KiCad 10 keeps a library as a folder with one
 * file per symbol.
 */
export function convertKicadSymbolFiles(files: { text: string; label: string }[], options: SymbolConversionOptions = {}): SymbolConversion {
  const out: SymbolConversion = { symbols: [], skipped: [] };
  const entries: { node: SNode[]; label: string }[] = [];
  for (const file of files) {
    let root: SNode;
    try {
      root = parseSexpr(file.text, options.maxBytes);
    } catch (err) {
      out.skipped.push({ name: file.label, reason: `unreadable: ${(err as Error).message}` });
      continue;
    }
    if (!isList(root) || head(root) !== 'kicad_symbol_lib') {
      out.skipped.push({ name: file.label, reason: 'not a KiCad symbol library' });
      continue;
    }
    for (const node of children(root, 'symbol')) entries.push({ node, label: file.label });
  }
  const byName = new Map(entries.map((e) => [str(e.node[1]), e.node] as const));
  const max = options.maxSymbols ?? 1000;
  for (const { node, label } of entries.slice(0, max)) {
    const name = str(node[1]);
    try {
      const result = convertSymbol(node, byName, options.source ?? `Imported from ${label.slice(0, 200)} (KiCad symbol library): pins and drawing as in the file, no simulation model. The file's own license applies.`);
      if (typeof result === 'string') out.skipped.push({ name, reason: result });
      else out.symbols.push(result);
    } catch (err) {
      out.skipped.push({ name, reason: `unsupported: ${(err as Error).message}` });
    }
  }
  if (entries.length > max) out.skipped.push({ name: `${entries.length - max} more symbols`, reason: `at most ${max} symbols at a time` });
  return out;
}

function property(s: SNode[], key: string): SNode[] | undefined {
  return children(s, 'property').find((p) => str(p[1]) === key);
}

/** KiCad's unit letters: 1 → A, 26 → Z, 27 → AA. */
function unitLetter(n: number): string {
  let s = '';
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + ((k - 1) % 26)) + s;
  return s;
}

const MAX_UNITS = 64;
/** Space between units laid side by side: two grid steps, and offsets stay on the grid. */
const UNIT_GAP = 20;

function convertSymbol(s: SNode[], byName: Map<string, SNode[]>, source: string): StoredSymbol | string {
  const name = str(s[1]);
  // A derived symbol takes its parent's drawing and pins, with its own properties (parents can be derived too).
  const chain = [s];
  for (let parent = str(child(s, 'extends')?.[1]); parent; parent = str(child(chain[chain.length - 1]!, 'extends')?.[1])) {
    const next = byName.get(parent);
    if (!next) return `extends "${parent}", which isn't in the file`;
    if (chain.includes(next) || chain.length > 8) return `extends "${parent}" in a loop`;
    chain.push(next);
  }
  const body = chain[chain.length - 1]!;
  const prop = (key: string) => chain.map((c) => property(c, key)).find(Boolean);
  const flag = (key: string) => chain.map((c) => child(c, key)).find(Boolean);
  if (chain.some((c) => c.some((x) => head(x) === 'power'))) return 'power symbol: use CircuitForge’s ground and power ports';

  const bodyName = str(body[1]);
  const unitOf = (x: SNode[]) => /_(\d+)_(\d+)$/.exec(str(x[1]).slice(bodyName.length));
  // Style 1 is the normal drawing, 2 the De Morgan alternative and 0 both; unit 0 is shared by all units.
  const drawn = children(body, 'symbol').filter((x) => ['0', '1'].includes(unitOf(x)?.[2] ?? '1'));
  const unitNumbers = [...new Set(drawn.map((x) => Number(unitOf(x)?.[1] ?? 0)).filter((n) => n > 0))].sort((a, b) => a - b);
  if (unitNumbers.length > MAX_UNITS) return `${unitNumbers.length} units (at most ${MAX_UNITS})`;
  const shared = drawn.filter((x) => Number(unitOf(x)?.[1] ?? 0) === 0);

  // Several units (gates of one package) are laid side by side as one part, labelled A, B, … like KiCad's U1A, U1B.
  const primitives: SymbolPrimitive[] = [];
  const pins: PinDefinition[] = [];
  const seen = new Set<string>();
  let right: number | null = null;
  const units = unitNumbers.length > 0 ? unitNumbers : [0];
  for (const [index, n] of units.entries()) {
    const parts = n === 0 ? shared : [...shared, ...drawn.filter((x) => Number(unitOf(x)?.[1]) === n)];
    const unitPrimitives: SymbolPrimitive[] = [];
    const unitPins: PinDefinition[] = [];
    for (const part of parts) {
      // Pins shared by all units are drawn once, with the first unit.
      const sharedPart = n !== 0 && Number(unitOf(part)?.[1] ?? 0) === 0;
      for (const g of part) {
        if (!isList(g)) continue;
        if (head(g) === 'pin') {
          if (sharedPart && index > 0) continue;
          const converted = convertPin(g);
          if (typeof converted === 'string') return converted;
          for (const pin of converted) {
            if (seen.has(pin.number)) continue; // stacked pins share a number: one connection point
            seen.add(pin.number);
            unitPins.push(pin);
          }
        } else {
          const p = convertGraphic(g);
          if (p) unitPrimitives.push(...p);
        }
      }
    }
    if (unitPins.length === 0 && unitPrimitives.length === 0) continue;
    const b = primitiveBounds(unitPrimitives, unitPins);
    const dx: number = right === null ? 0 : Math.ceil((right + UNIT_GAP - b.minX) / 10) * 10;
    right = b.maxX + dx;
    pins.push(...unitPins.map((p) => ({ ...p, position: { x: r2(p.position.x + dx), y: p.position.y } })));
    primitives.push(...unitPrimitives.map((p) => shift(p, dx)));
    if (units.length > 1) {
      const unitName = str(child(drawn.find((x) => Number(unitOf(x)?.[1]) === n) ?? [], 'unit_name')?.[1]).replace(/[{}~]/g, '').slice(0, 30);
      primitives.push({ type: 'text', x: r2((b.minX + b.maxX) / 2 + dx), y: r2(b.maxY + 7), text: unitName ? `${unitLetter(n)} ${unitName}` : unitLetter(n), size: 5, align: 'center' });
    }
  }
  if (pins.length === 0) return 'no pins';
  // Pin names are drawn inside the body next to each pin (KiCad's "pin_names" offset), unless the symbol hides them.
  const pinNames = child(body, 'pin_names');
  if (!pinNames?.some((x) => x === 'hide' || (isList(x) && head(x) === 'hide' && str(x[1]) !== 'no'))) {
    const offset = u(Number(str(child(pinNames ?? [], 'offset')?.[1])) || 0.508);
    for (const pin of pins) {
      if (!pin.name) continue;
      const d = { right: [1, 0], left: [-1, 0], up: [0, -1], down: [0, 1] }[pin.toward];
      const x = pin.position.x + d[0]! * (pin.length + offset);
      const y = pin.position.y + d[1]! * (pin.length + offset + (d[1] ? 3 : 0));
      primitives.push({ type: 'text', x, y, text: pin.name, size: 5, align: pin.toward === 'right' ? 'left' : pin.toward === 'left' ? 'right' : 'center' });
    }
  }

  const refProp = prop('Reference');
  const valProp = prop('Value');
  const at = (p: SNode[] | undefined, fallback: { x: number; y: number }) => {
    const a = p ? child(p, 'at') : undefined;
    return a ? { x: u(num(a[1])), y: uy(num(a[2])) } : fallback;
  };
  const prefix = str(refProp?.[2]).replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 4) || 'U';
  const description = str((prop('Description') ?? prop('ki_description'))?.[2]).slice(0, 400);
  const keywords = str(prop('ki_keywords')?.[2])
    .split(/\s+/)
    .filter((k) => k && k.length < 40)
    .slice(0, 24);
  // A symbol that isn't put on the board (a logo, a drawing aid) names no footprint.
  const onBoard = str(flag('on_board')?.[1]) !== 'no';
  const footprint = onBoard ? str(prop('Footprint')?.[2]).slice(0, 200) || null : null;
  const filters = onBoard
    ? str(prop('ki_fp_filters')?.[2])
        .split(/\s+/)
        .filter((f) => f && f.length <= 80)
        .slice(0, 16)
    : [];
  const datasheet = str(prop('Datasheet')?.[2]);
  const bounds = primitiveBounds(primitives, pins);

  const draft = {
    name: name.slice(0, 120),
    description,
    keywords,
    referencePrefix: prefix,
    pins,
    primitives,
    referencePosition: at(refProp, { x: bounds.maxX + 4, y: bounds.minY }),
    valuePosition: at(valProp, { x: bounds.maxX + 4, y: bounds.minY + 10 }),
    footprint,
    ...(filters.length > 0 ? { footprintFilters: filters } : {}),
    datasheet: /^https?:\/\/\S+$/.test(datasheet) && datasheet.length <= 500 ? datasheet : null,
    source: source.slice(0, 1000),
  };
  const id = `imported:${slug(name)}:${hash8(JSON.stringify(draft))}`;
  const parsed = StoredSymbolSchema.safeParse({ id, ...draft });
  if (!parsed.success) return `doesn't fit CircuitForge's limits (${parsed.error.issues[0]?.path.join('.')}: ${parsed.error.issues[0]?.message})`;
  return parsed.data;
}

function shift(p: SymbolPrimitive, dx: number): SymbolPrimitive {
  if (dx === 0) return p;
  switch (p.type) {
    case 'rect':
    case 'text':
      return { ...p, x: r2(p.x + dx) };
    case 'circle':
    case 'arc':
      return { ...p, cx: r2(p.cx + dx) };
    case 'polyline':
      return { ...p, points: p.points.map(([x, y]) => [r2(x + dx), y] as [number, number]) };
  }
}

const ELECTRICAL: Record<string, PinDefinition['electrical']> = {
  input: 'input',
  output: 'output',
  bidirectional: 'bidirectional',
  tri_state: 'bidirectional',
  passive: 'passive',
  free: 'passive',
  unspecified: 'passive',
  no_connect: 'passive',
  power_in: 'power_in',
  power_out: 'power_out',
  open_collector: 'output',
  open_emitter: 'output',
};

/**
 * Pin numbers are pad numbers. KiCad 10 lets one pin stand for several pads
 * ("[2,5,8]", "[1-4]"): that becomes one pin per pad at the same point, which
 * joins them into one net like a stack of pins.
 */
function pinNumbers(raw: string): string[] | null {
  const list = /^\[(.+)\]$/.exec(raw);
  const numbers: string[] = [];
  for (const part of list ? list[1]!.split(',').map((x) => x.trim()) : [raw]) {
    const range = /^(\d+)-(\d+)$/.exec(part);
    if (list && range && Number(range[2]) >= Number(range[1]) && Number(range[2]) - Number(range[1]) < 256) {
      for (let n = Number(range[1]); n <= Number(range[2]); n++) numbers.push(String(n));
    } else if (/^[A-Za-z0-9_+\-.]{1,16}$/.test(part)) numbers.push(part);
    else return null;
  }
  return numbers.length > 0 && numbers.length <= 256 ? numbers : null;
}

function convertPin(g: SNode[]): PinDefinition[] | string {
  const electrical = ELECTRICAL[str(g[1])] ?? 'passive';
  const at = child(g, 'at');
  if (!at) return 'a pin without a position';
  const raw = str(child(g, 'number')?.[1]).trim();
  const numbers = pinNumbers(raw);
  if (!numbers) return `pin number "${raw.slice(0, 40)}" can't be used`;
  const rawName = str(child(g, 'name')?.[1]).trim();
  const angle = ((Math.round(num(at[3] ?? '0')) % 360) + 360) % 360;
  const toward: PinDefinition['toward'] | undefined = ({ 0: 'right', 90: 'up', 180: 'left', 270: 'down' } as const)[angle as 0 | 90 | 180 | 270];
  if (!toward) return `a pin at ${angle}°`;
  const name = rawName === '~' ? '' : rawName.replace(/[{}~]/g, '').slice(0, 40);
  return numbers.map((number, i) => ({
    number,
    // The name is drawn once; the other pads of the pin are hidden under it.
    name: i === 0 ? name : '',
    position: { x: u(num(at[1])), y: uy(num(at[2])) },
    toward,
    length: u(num(child(g, 'length')?.[1] ?? '2.54')),
    electrical,
    showName: i === 0 && rawName !== '' && rawName !== '~',
  }));
}

function fillOf(g: SNode[]): 'none' | 'stroke' | 'body' {
  const t = str(child(child(g, 'fill') ?? [], 'type')?.[1]);
  return t === 'background' ? 'body' : t === 'outline' ? 'stroke' : 'none';
}

function convertGraphic(g: SNode[]): SymbolPrimitive[] | null {
  const point = (n: SNode[] | undefined) => {
    if (!n) throw new Error('missing point');
    return [u(num(n[1])), uy(num(n[2]))] as [number, number];
  };
  switch (head(g)) {
    case 'rectangle': {
      const [x1, y1] = point(child(g, 'start'));
      const [x2, y2] = point(child(g, 'end'));
      return [{ type: 'rect', x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), fill: fillOf(g) }];
    }
    case 'polyline': {
      const pts = (child(g, 'pts') ?? []).filter((x): x is SNode[] => head(x) === 'xy').map((x) => point(x));
      return pts.length >= 2 ? [{ type: 'polyline', points: pts.slice(0, 1000), fill: fillOf(g) }] : null;
    }
    case 'bezier': {
      // Cubic curve through its four control points, drawn as a polyline.
      const pts = (child(g, 'pts') ?? []).filter((x): x is SNode[] => head(x) === 'xy').map((x) => point(x));
      if (pts.length !== 4) return null;
      const [a, b, c, d] = pts as [[number, number], [number, number], [number, number], [number, number]];
      const at = (t: number, i: 0 | 1) => (1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t ** 2 * c[i] + t ** 3 * d[i];
      const points = Array.from({ length: 13 }, (_, k) => [r2(at(k / 12, 0)), r2(at(k / 12, 1))] as [number, number]);
      return [{ type: 'polyline', points, fill: fillOf(g) }];
    }
    case 'circle': {
      const [cx, cy] = point(child(g, 'center'));
      return [{ type: 'circle', cx, cy, r: u(num(child(g, 'radius')?.[1])), fill: fillOf(g) }];
    }
    case 'arc': {
      const s = point(child(g, 'start'));
      const m = point(child(g, 'mid'));
      const e = point(child(g, 'end'));
      return [arcThrough(s, m, e)];
    }
    case 'text': {
      const at = child(g, 'at');
      const font = child(child(child(g, 'effects') ?? [], 'font') ?? [], 'size');
      const t = str(g[1]).replace(/[{}~]/g, '').slice(0, 120);
      if (!at || !t.trim()) return null;
      return [{ type: 'text', x: u(num(at[1])), y: uy(num(at[2])), text: t, size: Math.max(4, Math.min(40, u(num(font?.[1] ?? '1.27')))) }];
    }
    default:
      return null;
  }
}

/** Our arcs: angles clockwise from +x on screen (y down), drawn clockwise from start to end. */
function arcThrough(s: [number, number], m: [number, number], e: [number, number]): SymbolPrimitive {
  const [ax, ay] = s;
  const [bx, by] = m;
  const [cx, cy] = e;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) return { type: 'polyline', points: [s, e] };
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const vy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - vy);
  const ang = (x: number, y: number) => (Math.atan2(y - vy, x - ux) * 180) / Math.PI;
  const a0 = ang(ax, ay);
  const am = ang(bx, by);
  const a1 = ang(cx, cy);
  const cw = (x: number) => (((x - a0) % 360) + 360) % 360;
  const clockwise = cw(am) < cw(a1);
  const round = (x: number) => Math.round(x * 100) / 100 || 0;
  return clockwise
    ? { type: 'arc', cx: round(ux), cy: round(vy), r: round(r), start: round(a0), end: round(a1) }
    : { type: 'arc', cx: round(ux), cy: round(vy), r: round(r), start: round(a1), end: round(a0) };
}

function primitiveBounds(primitives: SymbolPrimitive[], pins: PinDefinition[]) {
  // A pin runs from its connection point toward the body.
  const xs: number[] = pins.flatMap((p) => [p.position.x, p.position.x + (p.toward === 'right' ? p.length : p.toward === 'left' ? -p.length : 0)]);
  const ys: number[] = pins.flatMap((p) => [p.position.y, p.position.y + (p.toward === 'down' ? p.length : p.toward === 'up' ? -p.length : 0)]);
  for (const p of primitives) {
    if (p.type === 'rect') xs.push(p.x, p.x + p.w), ys.push(p.y, p.y + p.h);
    else if (p.type === 'polyline') for (const [x, y] of p.points) xs.push(x), ys.push(y);
    else if (p.type === 'circle' || p.type === 'arc') xs.push(p.cx - p.r, p.cx + p.r), ys.push(p.cy - p.r, p.cy + p.r);
  }
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

const slug = (name: string) => name.replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'part';

/** FNV-1a, 32 bits: a short, stable id for the converted content. */
function hash8(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** The part an imported symbol stands for. */
export function importedPartDefinition(sym: StoredSymbol): ComponentDefinition {
  return {
    id: sym.id,
    name: sym.name,
    category: 'imported',
    description: sym.description || `Imported part with ${sym.pins.length} pins (no simulation model)`,
    keywords: sym.keywords,
    kind: 'device',
    referencePrefix: sym.referencePrefix,
    symbol: { primitives: sym.primitives, referencePosition: sym.referencePosition, valuePosition: sym.valuePosition, hideValue: true },
    pins: sym.pins,
    parameters: [],
    primaryParameter: null,
    simulation: null,
    // Pin numbers are pad numbers (KiCad's convention); without a footprint named, one is picked in the properties.
    footprint: {
      ...(sym.footprint ? { default: sym.footprint, alternatives: [] } : { default: '', alternatives: [], optional: true }),
      ...(sym.footprintFilters?.length ? { filters: sym.footprintFilters } : {}),
    },
    metadata: { symbolSource: sym.source, modelSource: IMPORTED_MODEL_SOURCE, ...(sym.datasheet ? { datasheetUrl: sym.datasheet } : {}) },
  };
}

const extended = new WeakMap<ProjectLibrary, ComponentLibrary>();

/**
 * The component library plus a project's imported parts, for code that
 * handles one document (server routes, tests). The browser registers the
 * open project's parts into the shared library instead.
 */
export function libraryWithProjectParts(base: ComponentLibrary, project: ProjectLibrary | undefined): ComponentLibrary {
  if (!project || project.symbols.length === 0) return base;
  let lib = extended.get(project);
  if (!lib) {
    lib = new ComponentLibrary([...base.all().filter((d) => d.category !== 'imported'), ...project.symbols.map(importedPartDefinition)]);
    extended.set(project, lib);
  }
  return lib;
}
