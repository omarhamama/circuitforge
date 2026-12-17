import { describe, expect, it } from 'vitest';
import type { FootprintDef, PadDef } from '../footprint-types';
import { ANALOG_IC_FOOTPRINTS, DIP_8, TO_220_3_VERTICAL } from './analog-ics';
import { FOOTPRINT_SOURCE, getFootprint } from './index';

const MM = 1_000_000;
const COURTYARD_MARGIN = 0.25 * MM;

const pad = (f: FootprintDef, n: string): PadDef => {
  const p = f.pads.find((q) => q.number === n);
  if (!p) throw new Error(`${f.name}: pad ${n} missing`);
  return p;
};

/** Gap between two pads' copper, treating every pad as its bounding box (exact for rect, conservative otherwise). */
function boxGap(a: PadDef, b: PadDef): number {
  const dx = Math.abs(a.at.x - b.at.x) - (a.size.w + b.size.w) / 2;
  const dy = Math.abs(a.at.y - b.at.y) - (a.size.h + b.size.h) / 2;
  return Math.max(dx, dy);
}

describe('analog IC footprints', () => {
  it('are registered in the footprint library', () => {
    for (const f of ANALOG_IC_FOOTPRINTS) expect(getFootprint(f.name)).toBe(f);
    expect(ANALOG_IC_FOOTPRINTS.map((f) => f.name)).toEqual(['DIP-8_W7.62mm', 'TO-220-3_Vertical']);
  });

  it.each(ANALOG_IC_FOOTPRINTS.map((f) => [f.name, f] as const))('%s: provenance, integer nm, courtyard around the pads and body', (_, f) => {
    expect(f.source).toBe(FOOTPRINT_SOURCE);
    expect(f.description).toMatch(/origin/i);
    for (const p of f.pads) {
      for (const v of [p.at.x, p.at.y, p.size.w, p.size.h, p.drill ?? 0]) expect(Number.isInteger(v)).toBe(true);
      expect(p.kind).toBe('tht');
      // Annular ring ≥ 0.15 mm.
      expect((Math.min(p.size.w, p.size.h) - p.drill!) / 2).toBeGreaterThanOrEqual(0.15 * MM);
      const c = f.courtyard;
      expect(p.at.x - p.size.w / 2 - COURTYARD_MARGIN).toBeGreaterThanOrEqual(c.x - 1);
      expect(p.at.x + p.size.w / 2 + COURTYARD_MARGIN).toBeLessThanOrEqual(c.x + c.w + 1);
      expect(p.at.y - p.size.h / 2 - COURTYARD_MARGIN).toBeGreaterThanOrEqual(c.y - 1);
      expect(p.at.y + p.size.h / 2 + COURTYARD_MARGIN).toBeLessThanOrEqual(c.y + c.h + 1);
    }
    for (const b of f.body) {
      if (b.kind !== 'box') continue;
      expect(b.center.x - b.size.w / 2).toBeGreaterThanOrEqual(f.courtyard.x);
      expect(b.center.x + b.size.w / 2).toBeLessThanOrEqual(f.courtyard.x + f.courtyard.w);
      expect(b.center.y - b.size.h / 2).toBeGreaterThanOrEqual(f.courtyard.y);
      expect(b.center.y + b.size.h / 2).toBeLessThanOrEqual(f.courtyard.y + f.courtyard.h);
    }
    // Copper clearance between pads ≥ 0.15 mm.
    for (let i = 0; i < f.pads.length; i++) for (let j = i + 1; j < f.pads.length; j++) expect(boxGap(f.pads[i]!, f.pads[j]!)).toBeGreaterThanOrEqual(0.15 * MM);
    // Pad 1 square, the others round.
    expect(pad(f, '1').shape).toBe('rect');
    expect(f.pads.filter((p) => p.number !== '1').every((p) => p.shape === 'circle' || p.shape === 'oval')).toBe(true);
    expect(f.silk.length).toBeGreaterThan(0);
    expect(f.fab.length).toBeGreaterThan(0);
  });
});

describe('DIP-8', () => {
  const f = DIP_8;

  it('has 8 pads numbered 1–8 counter-clockwise from the top-left', () => {
    expect(f.pads.map((p) => p.number)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    const p1 = pad(f, '1');
    expect(p1.at.x).toBe(-Math.round(3.81 * MM));
    expect(p1.at.y).toBe(Math.min(...f.pads.map((p) => p.at.y)));
    // Left row 1–4 going down, right row 5–8 going up; 8 is opposite 1, 5 opposite 4.
    for (let i = 1; i < 4; i++) {
      expect(pad(f, String(i + 1)).at.x).toBe(p1.at.x);
      expect(pad(f, String(i + 1)).at.y - pad(f, String(i)).at.y).toBe(Math.round(2.54 * MM));
    }
    for (let i = 5; i < 8; i++) {
      expect(pad(f, String(i + 1)).at.x).toBe(-p1.at.x);
      expect(pad(f, String(i)).at.y - pad(f, String(i + 1)).at.y).toBe(Math.round(2.54 * MM));
    }
    expect(pad(f, '8').at.y).toBe(p1.at.y);
    expect(pad(f, '5').at.y).toBe(pad(f, '4').at.y);
  });

  it('uses 7.62 mm row spacing, 1.6 mm pads and 0.8 mm drills, centred on the origin', () => {
    expect(pad(f, '8').at.x - pad(f, '1').at.x).toBe(Math.round(7.62 * MM));
    expect(f.pads.every((p) => p.size.w === 1.6 * MM && p.size.h === 1.6 * MM && p.drill === 0.8 * MM)).toBe(true);
    const xs = f.pads.map((p) => p.at.x);
    const ys = f.pads.map((p) => p.at.y);
    expect(Math.min(...xs) + Math.max(...xs)).toBe(0);
    expect(Math.min(...ys) + Math.max(...ys)).toBe(0);
  });

  it('has the JEDEC MS-001 body (6.35 × 9.27 mm) and a pin-1 notch on silk', () => {
    const body = f.body[0]!;
    expect(body.kind).toBe('box');
    if (body.kind === 'box') expect(body.size).toEqual({ w: 6.35 * MM, h: Math.round(9.27 * MM) });
    const notch = f.silk.find((g) => g.kind === 'arc');
    expect(notch?.kind === 'arc' && notch.center.y < pad(f, '1').at.y).toBe(true);
  });
});

describe('TO-220-3 vertical', () => {
  const f = TO_220_3_VERTICAL;

  it('has three pads in a row at 2.54 mm, pad 2 at the origin', () => {
    expect(f.pads.map((p) => p.number)).toEqual(['1', '2', '3']);
    expect(pad(f, '2').at).toEqual({ x: 0, y: 0 });
    expect(pad(f, '1').at).toEqual({ x: -Math.round(2.54 * MM), y: 0 });
    expect(pad(f, '3').at).toEqual({ x: Math.round(2.54 * MM), y: 0 });
    expect(f.pads.every((p) => p.drill === 1.2 * MM)).toBe(true);
  });

  it('has a 10.16 mm wide, 4.5 mm thick body with the tab at the back and a top below 20 mm', () => {
    const boxes = f.body.filter((b): b is Extract<typeof b, { kind: 'box' }> => b.kind === 'box');
    const plastic = boxes[0]!;
    const tab = boxes[1]!;
    expect(plastic.size.w).toBe(Math.round(10.16 * MM));
    expect(tab.size.w).toBe(Math.round(10.16 * MM));
    // Front of the plastic to the back of the tab: 4.5 mm; the tab is behind the leads (-y).
    const front = plastic.center.y + plastic.size.h / 2;
    const back = tab.center.y - tab.size.h / 2;
    expect(front - back).toBe(4.5 * MM);
    expect(tab.center.y).toBeLessThan(0);
    expect(tab.z + tab.height).toBeGreaterThan(plastic.z + plastic.height);
    expect(tab.z + tab.height).toBeLessThan(20 * MM);
  });

  it('draws the tab line on silk and fab between the pads and the back edge', () => {
    for (const layer of [f.silk, f.fab]) {
      const tabLine = layer.find((g) => g.kind === 'line' && g.a.y === g.b.y && g.a.y < -pad(f, '1').size.h / 2 && g.a.y > -3 * MM);
      expect(tabLine).toBeDefined();
    }
  });
});
