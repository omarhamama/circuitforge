import { describe, expect, it } from 'vitest';
import type { FootprintDef, FpGraphic, FpPoint, PadDef } from '../footprint-types';
import { FOOTPRINTS, FOOTPRINT_NAMES, FOOTPRINT_SOURCE, getFootprint } from './index';

const MM = 1_000_000;

/** Design rule from the spec is ≥ 0.15 mm (the required minimum is 0.1 mm). */
const SILK_TO_COPPER_MIN = 0.15 * MM;
/** Allowance for sampling curved silk (≤ 2.5 µm with the step below) and nm rounding. */
const SAMPLE_TOL = 5_000;
const SAMPLE_STEP = 5_000; // 5 µm along arcs/circles
const COURTYARD_MARGIN = 0.25 * MM;

/** Footprints whose pads deliberately repeat numbers: the sorted pad numbers. */
const TWIN_PADS: Record<string, string[]> = { SW_Tactile_6x6mm_THT: ['1', '1', '2', '2'] };

const EXPECTED_PAD_COUNTS: Record<string, number> = {
  R_0603_1608Metric: 2,
  R_0805_2012Metric: 2,
  C_0603_1608Metric: 2,
  C_0805_2012Metric: 2,
  L_1210_3225Metric: 2,
  LED_0805_2012Metric: 2,
  'D_SOD-123': 2,
  'SOT-23': 3,
  'SOT-23-5': 5,
  'SOIC-8_3.9x4.9mm_P1.27mm': 8,
  'SOIC-14_3.9x8.7mm_P1.27mm': 14,
  'SOIC-16_3.9x9.9mm_P1.27mm': 16,
  'VSSOP-8_2.3x2mm_P0.5mm': 8,
  'DIP-14_W7.62mm': 14,
  'DIP-16_W7.62mm': 16,
  'R_Axial_DIN0207_P10.16mm': 2,
  'D_DO-35_SOD27_P7.62mm_Horizontal': 2,
  'C_Disc_D5.0mm_W2.5mm_P5.00mm': 2,
  'CP_Radial_D5.0mm_P2.00mm': 2,
  'LED_D5.0mm': 2,
  'TO-92_Inline': 3,
  Potentiometer_Bourns_3386P_Vertical: 3,
  'SW_Slide_SPDT_P2.54mm': 3,
  'PinHeader_1x02_P2.54mm_Vertical': 2,
  'PinHeader_1x03_P2.54mm_Vertical': 3,
  'PinHeader_1x04_P2.54mm_Vertical': 4,
  'TerminalBlock_1x02_P5.08mm': 2,
  // Analog ICs (footprints/analog-ics.ts)
  'DIP-8_W7.62mm': 8,
  'TO-220-3_Vertical': 3,
  // Discrete devices (footprints/devices.ts)
  'D_DO-41_SOD81_P10.16mm_Horizontal': 2,
  SW_Tactile_6x6mm_THT: 4,
  'Display_7Segment_0.56in_P2.54mm_W15.24mm': 10,
  Arduino_UNO_R3: 32,
};

const CHIP_NAMES = [
  'R_0603_1608Metric',
  'R_0805_2012Metric',
  'C_0603_1608Metric',
  'C_0805_2012Metric',
  'L_1210_3225Metric',
  'LED_0805_2012Metric',
  'D_SOD-123',
];
const DUAL_ROW_NAMES = [
  'SOIC-8_3.9x4.9mm_P1.27mm',
  'SOIC-14_3.9x8.7mm_P1.27mm',
  'SOIC-16_3.9x9.9mm_P1.27mm',
  'VSSOP-8_2.3x2mm_P0.5mm',
  'DIP-14_W7.62mm',
  'DIP-16_W7.62mm',
];

// ---------------------------------------------------------------------------
// Independent exact geometry (nm). A pad is modelled as its "core" polygon
// (a possibly degenerate rectangle) dilated by a radius r:
//   rect: r = 0; roundrect: r = roundness·min(w,h); circle: r = w/2; oval: r = min(w,h)/2.

interface PadGeom {
  core: FpPoint[];
  r: number;
}

/** Rotate counter-clockwise on screen (y down): (1, 0) by 90° → (0, -1). */
function rotate(p: FpPoint, deg: number): FpPoint {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return { x: p.x * c + p.y * s, y: -p.x * s + p.y * c };
}

function cornerRadius(p: PadDef): number {
  switch (p.shape) {
    case 'rect':
      return 0;
    case 'roundrect':
      return (p.roundness ?? 0) * Math.min(p.size.w, p.size.h);
    case 'circle':
      return p.size.w / 2;
    case 'oval':
      return Math.min(p.size.w, p.size.h) / 2;
  }
}

function padGeom(p: PadDef): PadGeom {
  const r = cornerRadius(p);
  const hx = p.size.w / 2 - r;
  const hy = p.size.h / 2 - r;
  const local = [
    { x: -hx, y: -hy },
    { x: hx, y: -hy },
    { x: hx, y: hy },
    { x: -hx, y: hy },
  ];
  return { core: local.map((v) => { const q = rotate(v, p.rotation); return { x: q.x + p.at.x, y: q.y + p.at.y }; }), r };
}

function padBounds(p: PadDef): { x1: number; y1: number; x2: number; y2: number } {
  const g = padGeom(p);
  const xs = g.core.map((v) => v.x);
  const ys = g.core.map((v) => v.y);
  return { x1: Math.min(...xs) - g.r, y1: Math.min(...ys) - g.r, x2: Math.max(...xs) + g.r, y2: Math.max(...ys) + g.r };
}

const cross = (o: FpPoint, a: FpPoint, b: FpPoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

function pointSegDist(p: FpPoint, a: FpPoint, b: FpPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function onSegment(p: FpPoint, a: FpPoint, b: FpPoint): boolean {
  return Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y);
}

function segmentsIntersect(a: FpPoint, b: FpPoint, c: FpPoint, d: FpPoint): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  if (d1 === 0 && onSegment(a, c, d)) return true;
  if (d2 === 0 && onSegment(b, c, d)) return true;
  if (d3 === 0 && onSegment(c, a, b)) return true;
  if (d4 === 0 && onSegment(d, a, b)) return true;
  return false;
}

function segSegDist(a: FpPoint, b: FpPoint, c: FpPoint, d: FpPoint): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegDist(a, c, d), pointSegDist(b, c, d), pointSegDist(c, a, b), pointSegDist(d, a, b));
}

function edges(poly: FpPoint[]): [FpPoint, FpPoint][] {
  return poly.map((v, i) => [v, poly[(i + 1) % poly.length] as FpPoint]);
}

/** Even-odd point-in-polygon (boundary counts as inside for convex cores via the distance checks). */
function pointInPolygon(p: FpPoint, poly: FpPoint[]): boolean {
  let inside = false;
  for (const [a, b] of edges(poly)) {
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function pointCoreDist(p: FpPoint, core: FpPoint[]): number {
  if (pointInPolygon(p, core)) return 0;
  return Math.min(...edges(core).map(([a, b]) => pointSegDist(p, a, b)));
}

function segCoreDist(a: FpPoint, b: FpPoint, core: FpPoint[]): number {
  if (pointInPolygon(a, core)) return 0;
  return Math.min(...edges(core).map(([c, d]) => segSegDist(a, b, c, d)));
}

function coreCoreDist(p: FpPoint[], q: FpPoint[]): number {
  if (p.some((v) => pointInPolygon(v, q)) || q.some((v) => pointInPolygon(v, p))) return 0;
  let best = Infinity;
  for (const [a, b] of edges(p)) for (const [c, d] of edges(q)) best = Math.min(best, segSegDist(a, b, c, d));
  return best;
}

/** Copper-to-copper gap between two pads (negative / zero = overlap or touch). */
function padGap(a: PadDef, b: PadDef): number {
  const ga = padGeom(a);
  const gb = padGeom(b);
  return coreCoreDist(ga.core, gb.core) - ga.r - gb.r;
}

function arcPoints(center: FpPoint, radius: number, start: number, end: number): FpPoint[] {
  let sweep = end - start;
  while (sweep <= 0) sweep += 360;
  if (sweep > 360) sweep = 360;
  const steps = Math.max(8, Math.ceil(((sweep * Math.PI) / 180) * radius / SAMPLE_STEP));
  const out: FpPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = ((start + (sweep * i) / steps) * Math.PI) / 180;
    out.push({ x: center.x + radius * Math.cos(t), y: center.y - radius * Math.sin(t) });
  }
  return out;
}

/** Gap between the edge of a silk graphic and a pad's copper; `sampled` tells whether curves were sampled. */
function silkPadGap(g: FpGraphic, pad: PadDef): { gap: number; sampled: boolean } {
  const pg = padGeom(pad);
  switch (g.kind) {
    case 'line':
      return { gap: segCoreDist(g.a, g.b, pg.core) - pg.r - g.width / 2, sampled: false };
    case 'circle': {
      if (g.fill) return { gap: pointCoreDist(g.center, pg.core) - pg.r - g.radius - g.width / 2, sampled: false };
      const pts = arcPoints(g.center, g.radius, 0, 360);
      return { gap: Math.min(...pts.map((p) => pointCoreDist(p, pg.core))) - pg.r - g.width / 2, sampled: true };
    }
    case 'arc': {
      const pts = arcPoints(g.center, g.radius, g.start, g.end);
      return { gap: Math.min(...pts.map((p) => pointCoreDist(p, pg.core))) - pg.r - g.width / 2, sampled: true };
    }
    case 'poly': {
      let gap = Math.min(...edges(g.points).map(([a, b]) => segCoreDist(a, b, pg.core))) - pg.r - g.width / 2;
      if (g.fill && pg.core.some((v) => pointInPolygon(v, g.points))) gap = -1;
      return { gap, sampled: false };
    }
  }
}

function graphicPoints(g: FpGraphic): { points: FpPoint[]; pad: number } {
  switch (g.kind) {
    case 'line':
      return { points: [g.a, g.b], pad: g.width / 2 };
    case 'circle':
      return { points: arcPoints(g.center, g.radius, 0, 360), pad: g.width / 2 };
    case 'arc':
      return { points: arcPoints(g.center, g.radius, g.start, g.end), pad: g.width / 2 };
    case 'poly':
      return { points: g.points, pad: g.width / 2 };
  }
}

function insideCourtyard(fp: FootprintDef, x: number, y: number, margin = 0, tol = 0): boolean {
  const c = fp.courtyard;
  return x - margin >= c.x - tol && x + margin <= c.x + c.w + tol && y - margin >= c.y - tol && y + margin <= c.y + c.h + tol;
}

function pad(fp: FootprintDef, n: string): PadDef {
  const p = fp.pads.find((q) => q.number === n);
  if (!p) throw new Error(`${fp.name}: pad ${n} missing`);
  return p;
}

function fp(name: string): FootprintDef {
  const f = getFootprint(name);
  if (!f) throw new Error(`footprint ${name} missing`);
  return f;
}

/** Screen angle (deg) of a pad around the footprint origin, counter-clockwise with y down. */
const screenAngle = (p: PadDef) => (Math.atan2(-p.at.y, p.at.x) * 180) / Math.PI;

/** True when pads 1..n are visited counter-clockwise (on screen, viewed from the top). */
function isCounterClockwise(f: FootprintDef): boolean {
  const n = f.pads.length;
  let prev = screenAngle(pad(f, '1'));
  let total = 0;
  for (let i = 2; i <= n; i++) {
    const a = screenAngle(pad(f, String(i)));
    let d = a - prev;
    while (d <= 0) d += 360;
    if (d >= 180) return false; // a step larger than half a turn is not a CCW neighbour
    total += d;
    prev = a;
  }
  return total < 360;
}

// ---------------------------------------------------------------------------

describe('footprint registry', () => {
  it('contains every required footprint exactly once', () => {
    for (const name of Object.keys(EXPECTED_PAD_COUNTS)) expect(FOOTPRINT_NAMES, name).toContain(name);
    expect(new Set(FOOTPRINT_NAMES).size).toBe(FOOTPRINT_NAMES.length);
    expect(FOOTPRINTS.map((f) => f.name)).toEqual(FOOTPRINT_NAMES);
  });

  it('looks footprints up by name', () => {
    expect(getFootprint('SOIC-14_3.9x8.7mm_P1.27mm')?.pads).toHaveLength(14);
    expect(getFootprint('NOPE')).toBeUndefined();
  });
});

describe.each(FOOTPRINTS.map((f) => [f.name, f] as const))('%s', (name, f) => {
  it('has the expected pad count and unique pad numbers', () => {
    expect(f.pads.length).toBe(EXPECTED_PAD_COUNTS[name]);
    const numbers = f.pads.map((p) => p.number);
    expect(numbers.every((n) => n.length > 0)).toBe(true);
    // A tactile switch's two legs per terminal share a number on purpose (internally connected).
    if (TWIN_PADS[name]) expect([...numbers].sort()).toEqual(TWIN_PADS[name]);
    else expect(new Set(numbers).size).toBe(numbers.length);
  });

  it('uses finite integer nanometres for every length', () => {
    const NON_LENGTH = new Set(['rotation', 'roundness', 'start', 'end']);
    const walk = (v: unknown, key: string, path: string): void => {
      if (typeof v === 'number') {
        expect(Number.isFinite(v), path).toBe(true);
        if (!NON_LENGTH.has(key)) expect(Number.isInteger(v), path).toBe(true);
      } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, key, `${path}[${i}]`));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k, `${path}.${k}`);
    };
    walk({ pads: f.pads, silk: f.silk, fab: f.fab, courtyard: f.courtyard, body: f.body, referenceAt: f.referenceAt }, '', name);
  });

  it('has well-formed pads', () => {
    for (const p of f.pads) {
      expect(p.size.w, p.number).toBeGreaterThan(0);
      expect(p.size.h, p.number).toBeGreaterThan(0);
      if (p.shape === 'circle') expect(p.size.w).toBe(p.size.h);
      if (p.shape === 'roundrect') {
        expect(p.roundness).toBeGreaterThan(0);
        expect(p.roundness).toBeLessThanOrEqual(0.5);
      }
      if (p.kind === 'smd') expect(p.drill).toBeUndefined();
    }
  });

  it('has drills smaller than the pads with ≥ 0.15 mm annular ring (THT)', () => {
    for (const p of f.pads.filter((q) => q.kind === 'tht')) {
      expect(p.drill, p.number).toBeDefined();
      const d = p.drill ?? 0;
      const minSide = Math.min(p.size.w, p.size.h);
      expect(d).toBeGreaterThan(0);
      expect(d).toBeLessThan(minSide);
      expect((minSide - d) / 2).toBeGreaterThanOrEqual(0.15 * MM);
    }
  });

  it('has no overlapping pads (copper gap ≥ 0.15 mm)', () => {
    for (let i = 0; i < f.pads.length; i++) {
      for (let j = i + 1; j < f.pads.length; j++) {
        const a = f.pads[i] as PadDef;
        const b = f.pads[j] as PadDef;
        const gap = padGap(a, b);
        expect(gap, `pads ${a.number}/${b.number}`).toBeGreaterThan(0);
        expect(gap, `pads ${a.number}/${b.number}`).toBeGreaterThanOrEqual(0.15 * MM);
      }
    }
  });

  it('keeps silk ≥ 0.15 mm from pad copper', () => {
    expect(f.silk.length).toBeGreaterThan(0);
    for (const g of f.silk) {
      for (const p of f.pads) {
        const { gap, sampled } = silkPadGap(g, p);
        const min = SILK_TO_COPPER_MIN - (sampled ? SAMPLE_TOL : 1);
        expect(gap, `${g.kind} vs pad ${p.number}`).toBeGreaterThanOrEqual(min);
      }
    }
  });

  it('uses 0.12 mm silk and 0.1 mm fab strokes', () => {
    for (const g of f.silk) expect(g.width).toBe(0.12 * MM);
    expect(f.fab.length).toBeGreaterThan(0);
    for (const g of f.fab) expect(g.width).toBe(0.1 * MM);
  });

  it('has a courtyard enclosing pads and body with a 0.25 mm margin', () => {
    const c = f.courtyard;
    expect(c.w).toBeGreaterThan(0);
    expect(c.h).toBeGreaterThan(0);
    for (const p of f.pads) {
      const b = padBounds(p);
      expect(insideCourtyard(f, b.x1, b.y1, COURTYARD_MARGIN, 1), `pad ${p.number}`).toBe(true);
      expect(insideCourtyard(f, b.x2, b.y2, COURTYARD_MARGIN, 1), `pad ${p.number}`).toBe(true);
    }
    for (const g of f.fab) {
      const { points } = graphicPoints(g);
      for (const q of points) expect(insideCourtyard(f, q.x, q.y, COURTYARD_MARGIN, 1), `fab ${g.kind}`).toBe(true);
    }
    for (const b of f.body) {
      const ex = b.kind === 'box' ? b.size.w / 2 : b.kind === 'axial' ? b.length / 2 : b.radius;
      const ey = b.kind === 'box' ? b.size.h / 2 : b.radius;
      expect(insideCourtyard(f, b.center.x - ex, b.center.y - ey, COURTYARD_MARGIN, 1), `body ${b.kind}`).toBe(true);
      expect(insideCourtyard(f, b.center.x + ex, b.center.y + ey, COURTYARD_MARGIN, 1), `body ${b.kind}`).toBe(true);
    }
  });

  it('keeps silk inside the courtyard', () => {
    for (const g of f.silk) {
      const { points, pad: half } = graphicPoints(g);
      for (const q of points) expect(insideCourtyard(f, q.x, q.y, half, SAMPLE_TOL), `silk ${g.kind}`).toBe(true);
    }
  });

  it('places the reference just above the courtyard', () => {
    const c = f.courtyard;
    expect(f.referenceAt.y).toBeLessThan(c.y);
    expect(c.y - f.referenceAt.y).toBeLessThanOrEqual(1.5 * MM);
    expect(f.referenceAt.x).toBeGreaterThanOrEqual(c.x);
    expect(f.referenceAt.x).toBeLessThanOrEqual(c.x + c.w);
  });

  it('has a plausible 3D body', () => {
    expect(f.body.length).toBeGreaterThan(0);
    for (const b of f.body) {
      expect(b.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(b.z).toBeGreaterThanOrEqual(0);
      if (b.kind === 'box') {
        expect(b.size.w).toBeGreaterThan(0);
        expect(b.size.h).toBeGreaterThan(0);
        expect(b.height).toBeGreaterThan(0);
      } else if (b.kind === 'cylinder') {
        expect(b.radius).toBeGreaterThan(0);
        expect(b.height).toBeGreaterThan(0);
      } else {
        expect(b.radius).toBeGreaterThan(0);
        expect(b.length).toBeGreaterThan(0);
        expect(b.z).toBeGreaterThanOrEqual(b.radius);
      }
    }
    const top = Math.max(...f.body.map((b) => (b.kind === 'axial' ? b.z + b.radius : b.z + b.height)));
    expect(top).toBeGreaterThan(0.3 * MM);
    expect(top).toBeLessThan(20 * MM);
  });

  it('has metadata and provenance', () => {
    expect(f.description.length).toBeGreaterThan(40);
    expect(f.description).toMatch(/origin/i);
    expect(f.keywords.length).toBeGreaterThan(0);
    expect(f.source).toBe('CircuitForge generated footprint (nominal dimensions; verify against the part datasheet before fabrication)');
    expect(f.source).toBe(FOOTPRINT_SOURCE);
  });
});

describe('pin-1 and numbering conventions', () => {
  it('chip parts: pad 1 at -x, pad 2 at +x, symmetric about the origin', () => {
    for (const name of CHIP_NAMES) {
      const f = fp(name);
      const p1 = pad(f, '1');
      const p2 = pad(f, '2');
      expect(p1.at.x, name).toBeLessThan(0);
      expect(p2.at.x, name).toBe(-p1.at.x);
      expect(p1.at.y, name).toBe(0);
      expect(p2.at.y, name).toBe(0);
      expect(p1.kind).toBe('smd');
    }
  });

  it('chip land patterns match the nominal dimensions', () => {
    const expectLand = (name: string, w: number, h: number, x: number) => {
      const p1 = pad(fp(name), '1');
      expect(p1.size, name).toEqual({ w: Math.round(w * MM), h: Math.round(h * MM) });
      expect(p1.at.x, name).toBe(-Math.round(x * MM));
      expect(p1.shape, name).toBe('roundrect');
      expect(p1.roundness, name).toBe(0.25);
    };
    for (const n of ['R_0603_1608Metric', 'C_0603_1608Metric']) expectLand(n, 0.8, 0.95, 0.825);
    for (const n of ['R_0805_2012Metric', 'C_0805_2012Metric', 'LED_0805_2012Metric']) expectLand(n, 1.025, 1.4, 0.9125);
    expectLand('L_1210_3225Metric', 1.2, 2.7, 1.475);
    expectLand('D_SOD-123', 0.9, 1.2, 1.65);
  });

  it('dual-row ICs: pin 1 top-left and counter-clockwise numbering', () => {
    for (const name of DUAL_ROW_NAMES) {
      const f = fp(name);
      const n = f.pads.length;
      const k = n / 2;
      const p1 = pad(f, '1');
      const minY = Math.min(...f.pads.map((p) => p.at.y));
      const minX = Math.min(...f.pads.map((p) => p.at.x));
      expect(p1.at.x, name).toBe(minX);
      expect(p1.at.x, name).toBeLessThan(0);
      expect(p1.at.y, name).toBe(minY);
      // Left row: pin i+1 directly below pin i.
      for (let i = 1; i < k; i++) {
        const a = pad(f, String(i));
        const b = pad(f, String(i + 1));
        expect(b.at.x, `${name} ${i + 1}`).toBe(a.at.x);
        expect(b.at.y, `${name} ${i + 1}`).toBeGreaterThan(a.at.y);
      }
      // Pin k+1 at the bottom of the right row, opposite pin k.
      const pk = pad(f, String(k));
      const pk1 = pad(f, String(k + 1));
      expect(pk1.at.x, name).toBe(-pk.at.x);
      expect(pk1.at.y, name).toBe(pk.at.y);
      // Right row goes bottom-to-top.
      for (let i = k + 1; i < n; i++) {
        const a = pad(f, String(i));
        const b = pad(f, String(i + 1));
        expect(b.at.x, `${name} ${i + 1}`).toBe(a.at.x);
        expect(b.at.y, `${name} ${i + 1}`).toBeLessThan(a.at.y);
      }
      expect(pad(f, String(n)).at.y, name).toBe(p1.at.y);
      expect(isCounterClockwise(f), name).toBe(true);
    }
  });

  it('SOIC / VSSOP land patterns: pitch, row positions and pad size', () => {
    const check = (name: string, pitch: number, rowX: number, w: number, h: number) => {
      const f = fp(name);
      const p1 = pad(f, '1');
      const p2 = pad(f, '2');
      expect(p2.at.y - p1.at.y, name).toBe(Math.round(pitch * MM));
      expect(p1.at.x, name).toBe(-Math.round(rowX * MM));
      expect(p1.size, name).toEqual({ w: Math.round(w * MM), h: Math.round(h * MM) });
      expect(f.pads.every((p) => p.kind === 'smd')).toBe(true);
    };
    for (const n of ['SOIC-8_3.9x4.9mm_P1.27mm', 'SOIC-14_3.9x8.7mm_P1.27mm', 'SOIC-16_3.9x9.9mm_P1.27mm']) check(n, 1.27, 2.7, 1.95, 0.6);
    check('VSSOP-8_2.3x2mm_P0.5mm', 0.5, 1.55, 0.85, 0.3);
  });

  it('SOIC / VSSOP: pin-1 dot on silk near pad 1', () => {
    for (const name of DUAL_ROW_NAMES.filter((n) => !n.startsWith('DIP'))) {
      const f = fp(name);
      const p1 = pad(f, '1');
      const dots = f.silk.filter((g) => g.kind === 'circle' && g.fill);
      expect(dots, name).toHaveLength(1);
      const dot = dots[0];
      if (dot?.kind !== 'circle') throw new Error('unreachable');
      expect(dot.center.x, name).toBeLessThan(0);
      expect(dot.center.y, name).toBeLessThan(p1.at.y);
      expect(Math.hypot(dot.center.x - p1.at.x, dot.center.y - p1.at.y), name).toBeLessThan(1.5 * MM);
    }
  });

  it('DIP: THT, 7.62 mm rows, 2.54 mm pitch, square pad 1', () => {
    for (const name of ['DIP-14_W7.62mm', 'DIP-16_W7.62mm']) {
      const f = fp(name);
      const p1 = pad(f, '1');
      const p2 = pad(f, '2');
      const last = pad(f, String(f.pads.length));
      expect(last.at.x - p1.at.x, name).toBe(Math.round(7.62 * MM));
      expect(p2.at.y - p1.at.y, name).toBe(Math.round(2.54 * MM));
      expect(p1.shape).toBe('rect');
      expect(f.pads.filter((p) => p.number !== '1').every((p) => p.shape === 'circle' || p.shape === 'oval')).toBe(true);
      expect(f.pads.every((p) => p.kind === 'tht' && p.drill === 0.8 * MM && p.size.w === 1.6 * MM)).toBe(true);
      // Origin at the package centre.
      const xs = f.pads.map((p) => p.at.x);
      const ys = f.pads.map((p) => p.at.y);
      expect(Math.min(...xs) + Math.max(...xs)).toBe(0);
      expect(Math.min(...ys) + Math.max(...ys)).toBe(0);
    }
  });

  it('SOT-23: pads 1 and 2 on the left 1.9 mm apart, pad 3 centred opposite', () => {
    const f = fp('SOT-23');
    const [p1, p2, p3] = ['1', '2', '3'].map((n) => pad(f, n)) as [PadDef, PadDef, PadDef];
    expect(p1.at.x).toBe(-Math.round(1.1375 * MM));
    expect(p2.at.x).toBe(p1.at.x);
    expect(p2.at.y - p1.at.y).toBe(Math.round(1.9 * MM));
    expect(p3.at.x).toBe(-p1.at.x);
    expect(p3.at.y).toBe((p1.at.y + p2.at.y) / 2);
    expect(p1.size).toEqual({ w: Math.round(1.325 * MM), h: Math.round(0.6 * MM) });
    expect(isCounterClockwise(f)).toBe(true);
  });

  it('SOT-23-5: 1-2-3 down the left row, 4-5 up the right row, 0.95 mm pitch', () => {
    const f = fp('SOT-23-5');
    const p = (n: string) => pad(f, n).at;
    const pitch = Math.round(0.95 * MM);
    expect(p('1').x).toBeLessThan(0);
    expect(p('2').x).toBe(p('1').x);
    expect(p('3').x).toBe(p('1').x);
    expect(p('2').y - p('1').y).toBe(pitch);
    expect(p('3').y - p('2').y).toBe(pitch);
    expect(p('4').x).toBe(-p('1').x);
    expect(p('5').x).toBe(-p('1').x);
    expect(p('4').y).toBe(p('3').y);
    expect(p('5').y).toBe(p('1').y);
    expect(isCounterClockwise(f)).toBe(true);
  });

  it('SOT-23 / SOT-23-5: pin 1 marked by a silk line over pad 1', () => {
    for (const name of ['SOT-23', 'SOT-23-5']) {
      const f = fp(name);
      const p1 = pad(f, '1');
      const outer = p1.at.x - p1.size.w / 2;
      const mark = f.silk.some((g) => g.kind === 'line' && Math.min(g.a.x, g.b.x) <= outer && g.a.y === g.b.y && g.a.y < p1.at.y);
      expect(mark, name).toBe(true);
    }
  });

  it('polarised parts: pad 1 at -x and marked', () => {
    // Cathode = pad 1 for diodes and LEDs; + = pad 1 for the electrolytic.
    for (const name of ['LED_0805_2012Metric', 'D_SOD-123', 'D_DO-35_SOD27_P7.62mm_Horizontal', 'LED_D5.0mm', 'CP_Radial_D5.0mm_P2.00mm']) {
      const f = fp(name);
      const p1 = pad(f, '1');
      expect(p1.at.x, name).toBeLessThan(0);
      expect(pad(f, '2').at.x, name).toBeGreaterThan(0);
      expect(f.description, name).toMatch(/pad 1 = (cathode|\+)/i);
    }
    // SMD cathode bar: a vertical silk line left of pad 1's outer edge.
    for (const name of ['LED_0805_2012Metric', 'D_SOD-123']) {
      const f = fp(name);
      const p1 = pad(f, '1');
      const outer = p1.at.x - p1.size.w / 2;
      expect(f.silk.some((g) => g.kind === 'line' && g.a.x === g.b.x && g.a.x < outer), name).toBe(true);
    }
    // DO-35 band: vertical silk strokes inside the body on the pad-1 half.
    const dd = fp('D_DO-35_SOD27_P7.62mm_Horizontal');
    expect(dd.silk.filter((g) => g.kind === 'line' && g.a.x === g.b.x && g.a.x < 0 && g.a.x > pad(dd, '1').at.x / 2).length).toBeGreaterThanOrEqual(2);
    // LED 5 mm flat: vertical silk line on the cathode side.
    const led = fp('LED_D5.0mm');
    expect(led.silk.some((g) => g.kind === 'line' && g.a.x === g.b.x && g.a.x < pad(led, '1').at.x)).toBe(true);
    // Electrolytic "+": a horizontal and a vertical silk line crossing at a point with x < 0.
    const cp = fp('CP_Radial_D5.0mm_P2.00mm');
    const lines = cp.silk.filter((g): g is Extract<FpGraphic, { kind: 'line' }> => g.kind === 'line');
    const plus = lines.some(
      (h) =>
        h.a.y === h.b.y &&
        lines.some((v) => v.a.x === v.b.x && v.a.x === (h.a.x + h.b.x) / 2 && (v.a.y + v.b.y) / 2 === h.a.y && v.a.x < 0),
    );
    expect(plus).toBe(true);
  });

  it('THT pad 1 is square on polarised / multi-pin parts', () => {
    for (const name of [
      'DIP-14_W7.62mm',
      'DIP-16_W7.62mm',
      'D_DO-35_SOD27_P7.62mm_Horizontal',
      'CP_Radial_D5.0mm_P2.00mm',
      'LED_D5.0mm',
      'TO-92_Inline',
      'Potentiometer_Bourns_3386P_Vertical',
      'SW_Slide_SPDT_P2.54mm',
      'PinHeader_1x02_P2.54mm_Vertical',
      'PinHeader_1x03_P2.54mm_Vertical',
      'PinHeader_1x04_P2.54mm_Vertical',
      'TerminalBlock_1x02_P5.08mm',
    ]) {
      const f = fp(name);
      expect(pad(f, '1').shape, name).toBe('rect');
      expect(f.pads.filter((p) => p.number !== '1').every((p) => p.shape !== 'rect'), name).toBe(true);
    }
  });

  it('THT pitches and drills match the nominal values', () => {
    const dist = (f: FootprintDef, a: string, b: string) => Math.hypot(pad(f, b).at.x - pad(f, a).at.x, pad(f, b).at.y - pad(f, a).at.y);
    const near = (v: number, mmv: number) => expect(Math.abs(v - mmv * MM)).toBeLessThanOrEqual(1);
    near(dist(fp('R_Axial_DIN0207_P10.16mm'), '1', '2'), 10.16);
    near(dist(fp('D_DO-35_SOD27_P7.62mm_Horizontal'), '1', '2'), 7.62);
    near(dist(fp('C_Disc_D5.0mm_W2.5mm_P5.00mm'), '1', '2'), 5.0);
    near(dist(fp('CP_Radial_D5.0mm_P2.00mm'), '1', '2'), 2.0);
    near(dist(fp('LED_D5.0mm'), '1', '2'), 2.54);
    near(dist(fp('TO-92_Inline'), '1', '2'), 1.27);
    near(dist(fp('TO-92_Inline'), '2', '3'), 1.27);
    near(dist(fp('SW_Slide_SPDT_P2.54mm'), '1', '2'), 2.54);
    near(dist(fp('SW_Slide_SPDT_P2.54mm'), '2', '3'), 2.54);
    near(dist(fp('TerminalBlock_1x02_P5.08mm'), '1', '2'), 5.08);
    const pot = fp('Potentiometer_Bourns_3386P_Vertical');
    near(dist(pot, '1', '3'), 5.08);
    expect(pad(pot, '1').at.y).toBe(pad(pot, '3').at.y);
    expect(pad(pot, '2').at.x).toBe((pad(pot, '1').at.x + pad(pot, '3').at.x) / 2);
    near(Math.abs(pad(pot, '2').at.y - pad(pot, '1').at.y), 2.54);
    for (const n of [2, 3, 4]) {
      const h = fp(`PinHeader_1x0${n}_P2.54mm_Vertical`);
      for (let i = 1; i < n; i++) {
        expect(pad(h, String(i + 1)).at.x).toBe(pad(h, String(i)).at.x);
        near(pad(h, String(i + 1)).at.y - pad(h, String(i)).at.y, 2.54);
      }
      expect(h.pads.every((p) => p.drill === 1.0 * MM && p.size.w === 1.7 * MM && p.size.h === 1.7 * MM)).toBe(true);
      // Centre origin.
      expect(pad(h, '1').at.y + pad(h, String(n)).at.y).toBe(0);
    }
    const drills: Record<string, number> = {
      'R_Axial_DIN0207_P10.16mm': 0.8,
      'D_DO-35_SOD27_P7.62mm_Horizontal': 0.8,
      'TO-92_Inline': 0.75,
      Potentiometer_Bourns_3386P_Vertical: 1.0,
      'SW_Slide_SPDT_P2.54mm': 1.0,
      'TerminalBlock_1x02_P5.08mm': 1.3,
    };
    for (const [name, d] of Object.entries(drills)) expect(fp(name).pads.every((p) => p.drill === Math.round(d * MM)), name).toBe(true);
  });
});
