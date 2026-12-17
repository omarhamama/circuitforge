import { describe, expect, it } from 'vitest';
import { convertKicadFootprint, parseSexpr } from '../kicad';

const src = { library: 'Test_Lib', version: '10.0.7' };

/** Hand-written samples in the KiCad 10 footprint format. */
const SMD = `(footprint "R_Test_2Pad"
  (version 20260206) (generator "hand")
  (layer "F.Cu")
  (descr "Two-pad test part") (tags "resistor test")
  (property "Reference" "REF**" (at 0 -1.65 0) (layer "F.SilkS"))
  (attr smd)
  (fp_line (start -0.2 -0.7) (end 0.2 -0.7) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_rect (start -1.7 -1) (end 1.7 1) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd"))
  (fp_rect (start -1 -0.6) (end 1 0.6) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_arc (start 1 0) (mid 0 -1) (end -1 0) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
  (fp_text user "\${REFERENCE}" (at 0 0 0) (layer "F.Fab"))
  (pad "1" smd roundrect (at -0.9 0) (size 1 1.4) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (pad "2" smd roundrect (at 0.9 0 90) (size 1 1.4) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (pad "" smd rect (at 0 0) (size 0.5 0.5) (layers "F.Paste"))
)`;

const THT = `(footprint "Slot_Test"
  (layer "F.Cu") (attr through_hole)
  (pad "1" thru_hole oval (at 0 0) (size 2 3) (drill oval 1 2) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at 2.54 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask"))
  (pad "" np_thru_hole circle (at 5 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask"))
)`;

describe('KiCad footprint conversion', () => {
  it('reads an SMD part: names, pads in nanometres, courtyard, silk, fab and a body box', () => {
    const { def, notes } = convertKicadFootprint(SMD, src);
    expect(def).not.toBeNull();
    expect(def!.name).toBe('Test_Lib:R_Test_2Pad');
    expect(def!.description).toBe('Two-pad test part');
    expect(def!.keywords).toEqual(['resistor', 'test', 'test_lib']);
    // The paste-only aperture has no copper: it isn't a pad.
    expect(def!.pads).toEqual([
      { number: '1', kind: 'smd', shape: 'roundrect', at: { x: -900_000, y: 0 }, size: { w: 1_000_000, h: 1_400_000 }, rotation: 0, roundness: 0.25 },
      { number: '2', kind: 'smd', shape: 'roundrect', at: { x: 900_000, y: 0 }, size: { w: 1_000_000, h: 1_400_000 }, rotation: 90, roundness: 0.25 },
    ]);
    expect(def!.courtyard).toEqual({ x: -1_700_000, y: -1_000_000, w: 3_400_000, h: 2_000_000 });
    expect(def!.silk).toEqual([{ kind: 'line', a: { x: -200_000, y: -700_000 }, b: { x: 200_000, y: -700_000 }, width: 120_000 }]);
    expect(def!.referenceAt).toEqual({ x: 0, y: -1_650_000 });
    // Box over the fab outline (the rectangle and the arc on F.Fab).
    expect(def!.body).toEqual([{ kind: 'box', center: { x: 0, y: 0 }, size: { w: 2_000_000, h: 2_000_000 }, z: 0, height: 1_000_000, color: '#3a3a3c' }]);
    expect(def!.source).toMatch(/KiCad footprint library 10\.0\.7 \(Test_Lib\), CC-BY-SA 4\.0 with the KiCad libraries exception/);
    expect(notes).toEqual([]);
  });

  it('turns a three-point arc into centre, radius and a counter-clockwise sweep', () => {
    const arc = convertKicadFootprint(SMD, src).def!.fab.find((g) => g.kind === 'arc')!;
    // From (1, 0) through (0, -1) — the top on screen — to (-1, 0): 0° to 180° counter-clockwise.
    expect(arc).toEqual({ kind: 'arc', center: { x: 0, y: 0 }, radius: 1_000_000, start: 0, end: 180, width: 100_000 });
    const cw = convertKicadFootprint(SMD.replace('(mid 0 -1)', '(mid 0 1)'), src).def!.fab.find((g) => g.kind === 'arc')!;
    // Through the bottom instead: 180° to 360° counter-clockwise.
    expect(cw).toMatchObject({ start: 180, end: 0 });
  });

  it('through-hole: slot drills become a round drill of the slot length, mounting holes stay unplated', () => {
    const { def, notes } = convertKicadFootprint(THT, src);
    expect(def!.pads.map((p) => [p.number, p.kind, p.shape, p.drill])).toEqual([
      ['1', 'tht', 'oval', 2_000_000],
      ['2', 'tht', 'circle', 1_000_000],
      ['', 'npth', 'circle', 3_200_000],
    ]);
    expect(notes.sort()).toEqual(['no courtyard in the source: derived from the pads and body + 0.25 mm', 'slot drills shown as a round drill of the slot length']);
    expect(def!.body[0]).toMatchObject({ kind: 'box', height: 4_000_000 });
    expect(def!.source).toMatch(/Approximations: .*slot drills/);
  });

  it('custom pads become their bounding rectangle (never smaller than the copper)', () => {
    const custom = `(footprint "Custom_Test" (layer "F.Cu") (attr smd)
      (pad "1" smd custom (at 1 0) (size 0.5 0.5) (layers "F.Cu")
        (primitives (gr_poly (pts (xy -0.25 -0.25) (xy 1.75 -0.25) (xy 1.75 0.25) (xy -0.25 0.25)) (width 0) (fill yes)))))`;
    const { def, notes } = convertKicadFootprint(custom, src);
    expect(def!.pads[0]).toMatchObject({ shape: 'rect', at: { x: 1_750_000, y: 0 }, size: { w: 2_000_000, h: 500_000 } });
    expect(notes).toContain('custom-shaped pads shown as their bounding rectangle');
  });

  it('skips what it cannot represent, with the reason', () => {
    const back = `(footprint "Back_Test" (layer "F.Cu") (pad "1" smd rect (at 0 0) (size 1 1) (layers "B.Cu")))`;
    expect(convertKicadFootprint(back, src)).toMatchObject({ def: null, skipped: 'copper pads on the back layer only' });
    const offset = `(footprint "Offset_Test" (layer "F.Cu") (pad "1" thru_hole circle (at 0 0) (size 2 2) (drill 1 (offset 0.3 0)) (layers "*.Cu")))`;
    expect(convertKicadFootprint(offset, src)).toMatchObject({ def: null, skipped: 'a drill offset from its pad' });
    expect(convertKicadFootprint(`(footprint "Logo" (layer "F.Cu") (fp_line (start 0 0) (end 1 1) (layer "F.SilkS")))`, src)).toMatchObject({ def: null, skipped: 'no pads' });
    expect(convertKicadFootprint('(footprint "x" (pad', src).skipped).toMatch(/^unreadable/);
    expect(convertKicadFootprint('(symbol "x")', src).skipped).toBe('not a footprint');
  });

  it('keeps 3D model references as written, with their transform', () => {
    const part = (models: string) => `(footprint "Model_Test" (layer "F.Cu") (attr smd) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")) ${models})`;
    const { def } = convertKicadFootprint(
      part(`(model "\${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step" (offset (xyz 0.5 -1 0)) (scale (xyz 1 1 1)) (rotate (xyz -90 0 90)))
            (model "\${KICAD10_3DMODEL_DIR}/Extra.3dshapes/Lid.step" (hide yes) (opacity 0.4))`),
      src,
    );
    expect(def!.models).toEqual([
      { path: '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step', offset: [0.5, -1, 0], scale: [1, 1, 1], rotate: [-90, 0, 90] },
      { path: '${KICAD10_3DMODEL_DIR}/Extra.3dshapes/Lid.step', offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0], hidden: true, opacity: 0.4 },
    ]);
    // The box stays as the fallback; the source names the model.
    expect(def!.body).toHaveLength(1);
    expect(def!.source).toMatch(/3D: KiCad's model SOIC-8_3\.9x4\.9mm_P1\.27mm\.step when the KiCad 3D library is installed, else an approximate box/);
    // Legacy files: offset as (at …) in inches, bare `hide`.
    const legacy = convertKicadFootprint(part(`(model Old.3dshapes/X.wrl (at (xyz 0.1 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)) hide)`), src).def!.models![0]!;
    expect(legacy.offset[0]).toBeCloseTo(2.54, 12);
    expect(legacy.hidden).toBe(true);
    // Values no footprint could mean are dropped, not clamped.
    for (const bad of ['(offset (xyz 1e9 0 0))', '(scale (xyz 0 1 1))', '(rotate (xyz x 0 0))', '(offset (xy 1 2))']) {
      expect(convertKicadFootprint(part(`(model "\${KICAD10_3DMODEL_DIR}/A.3dshapes/B.step" ${bad})`), src).def!.models, bad).toBeUndefined();
    }
    expect(convertKicadFootprint(part(''), src).def!.models).toBeUndefined();
    expect(convertKicadFootprint(part(''), src).def!.source).toMatch(/3D body: an approximate box over the body outline/);
  });

  it('the reader rejects oversized or deeply nested input', () => {
    expect(() => parseSexpr('('.repeat(65) + ')'.repeat(65))).toThrow(/too deep/);
    expect(() => parseSexpr('(a "unterminated)')).toThrow(/unterminated/);
    expect(parseSexpr('(a "b \\"c\\"" (d 1.5))')).toEqual(['a', 'b "c"', ['d', '1.5']]);
  });
});
