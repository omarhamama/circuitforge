/**
 * Surface-mount footprint generators: two-terminal chips, SOD-123, SOT-23,
 * SOT-23-5, SOIC and VSSOP. All dimensions in mm (converted by `finalize`).
 * Every footprint's origin is the package body centre.
 */
import type { BodyPrimitive, FootprintDef, FpGraphic } from '../footprint-types';
import {
  COLOR,
  DOT_R,
  FAB_W,
  SILK_CLEARANCE,
  SILK_OFFSET,
  SILK_W,
  box3d,
  chamferedOutline,
  dualRowPositions,
  finalize,
  line,
  polyline,
  rectOutline,
  silkDot,
  smdPad,
} from './build';

// ---------------------------------------------------------------------------
// Two-terminal chip parts (R / C / L / LED)

interface ChipSpec {
  name: string;
  family: 'R' | 'C' | 'L' | 'LED';
  imperial: string;
  metric: string;
  /** Body length (x) × width (y) × height. */
  body: { l: number; w: number; h: number };
  /** Land: width (x) × height (y), centred at x = ±x. */
  pad: { w: number; h: number; x: number };
  /** Length of each metallised termination. */
  term: number;
}

const FAMILY_TEXT: Record<ChipSpec['family'], { noun: string; keywords: string[]; color: string }> = {
  R: { noun: 'Chip resistor', keywords: ['resistor', 'r'], color: COLOR.chipResistor },
  C: { noun: 'Multilayer ceramic chip capacitor', keywords: ['capacitor', 'c', 'mlcc'], color: COLOR.mlcc },
  L: { noun: 'Chip inductor', keywords: ['inductor', 'l', 'ferrite'], color: COLOR.ferrite },
  LED: { noun: 'Chip LED', keywords: ['led', 'diode', 'polarized'], color: COLOR.ledPackage },
};

/**
 * Two-terminal chip. Pad 1 at -x, pad 2 at +x, origin at body centre. For the
 * LED variant pad 1 is the cathode and is marked by a silk bracket.
 */
function chip(s: ChipSpec): FootprintDef {
  const { l, w, h } = s.body;
  const fam = FAMILY_TEXT[s.family];
  const pads = [smdPad('1', -s.pad.x, 0, s.pad.w, s.pad.h), smdPad('2', s.pad.x, 0, s.pad.w, s.pad.h)];
  const polarized = s.family === 'LED';

  let fab: FpGraphic[];
  let silk: FpGraphic[];
  if (polarized) {
    // Cathode corner chamfered plus a cathode line on fab.
    fab = chamferedOutline(-l / 2, -w / 2, l / 2, w / 2, w * 0.3, FAB_W);
    const kx = -l / 2 + l * 0.2;
    fab.push(line(kx, -w / 2, kx, w / 2, FAB_W));
    // Silk bracket "[" closing the cathode (pad 1) side, running above and below the pads.
    const padOuter = s.pad.x + s.pad.w / 2;
    const barX = -(padOuter + SILK_CLEARANCE + SILK_W / 2 + 0.05);
    const lineY = Math.max(w / 2 + SILK_OFFSET, s.pad.h / 2 + SILK_CLEARANCE + SILK_W / 2 + 0.05);
    silk = polyline([[l / 2, -lineY], [barX, -lineY], [barX, lineY], [l / 2, lineY]], SILK_W);
  } else {
    fab = rectOutline(-l / 2, -w / 2, l / 2, w / 2, FAB_W);
    // Body outline + offset; `finalize` clips it to the short lines between the pads.
    const sx = l / 2 + SILK_OFFSET;
    const sy = w / 2 + SILK_OFFSET;
    silk = rectOutline(-sx, -sy, sx, sy, SILK_W);
  }

  const t = s.term;
  const body: BodyPrimitive[] = [
    box3d(-(l - t) / 2, 0, t, w, 0, polarized ? h * 0.6 : h, COLOR.tin),
    box3d((l - t) / 2, 0, t, w, 0, polarized ? h * 0.6 : h, COLOR.tin),
  ];
  if (polarized) {
    body.push(box3d(0, 0, l - 2 * t, w, 0, h * 0.6, fam.color));
    body.push(box3d(0, 0, l - 2 * t, w * 0.8, h * 0.6, h * 0.4, COLOR.ledLens));
  } else {
    body.push(box3d(0, 0, l - 2 * t, w, 0, h, fam.color));
  }

  const polarity = polarized ? ' Pad 1 = cathode (marked by the silk bracket and the fab chamfer), pad 2 = anode.' : '';
  return finalize({
    name: s.name,
    description:
      `${fam.noun}, ${s.imperial} (${s.metric} metric), ${l} × ${w} mm body; nominal-density reflow land pattern ` +
      `(pads ${s.pad.w} × ${s.pad.h} mm at x = ±${s.pad.x} mm). Pad 1 at -x, pad 2 at +x.${polarity} Origin at the body centre.`,
    keywords: [...fam.keywords, 'smd', 'chip', s.imperial, s.metric],
    pads,
    silk,
    fab,
    body,
    symmetricCourtyard: true,
  });
}

const CHIP_0603 = { body: { l: 1.6, w: 0.8 }, pad: { w: 0.8, h: 0.95, x: 0.825 }, term: 0.3 };
const CHIP_0805 = { body: { l: 2.0, w: 1.25 }, pad: { w: 1.025, h: 1.4, x: 0.9125 }, term: 0.4 };
const CHIP_1210 = { body: { l: 3.2, w: 2.5 }, pad: { w: 1.2, h: 2.7, x: 1.475 }, term: 0.5 };

export const R_0603 = chip({
  name: 'R_0603_1608Metric',
  family: 'R',
  imperial: '0603',
  metric: '1608',
  body: { ...CHIP_0603.body, h: 0.45 },
  pad: CHIP_0603.pad,
  term: CHIP_0603.term,
});

export const R_0805 = chip({
  name: 'R_0805_2012Metric',
  family: 'R',
  imperial: '0805',
  metric: '2012',
  body: { ...CHIP_0805.body, h: 0.5 },
  pad: CHIP_0805.pad,
  term: CHIP_0805.term,
});

export const C_0603 = chip({
  name: 'C_0603_1608Metric',
  family: 'C',
  imperial: '0603',
  metric: '1608',
  body: { ...CHIP_0603.body, h: 0.8 },
  pad: CHIP_0603.pad,
  term: CHIP_0603.term,
});

export const C_0805 = chip({
  name: 'C_0805_2012Metric',
  family: 'C',
  imperial: '0805',
  metric: '2012',
  body: { ...CHIP_0805.body, h: 1.0 },
  pad: CHIP_0805.pad,
  term: CHIP_0805.term,
});

export const L_1210 = chip({
  name: 'L_1210_3225Metric',
  family: 'L',
  imperial: '1210',
  metric: '3225',
  body: { ...CHIP_1210.body, h: 1.8 },
  pad: CHIP_1210.pad,
  term: CHIP_1210.term,
});

export const LED_0805 = chip({
  name: 'LED_0805_2012Metric',
  family: 'LED',
  imperial: '0805',
  metric: '2012',
  body: { ...CHIP_0805.body, h: 0.8 },
  pad: CHIP_0805.pad,
  term: CHIP_0805.term,
});

// ---------------------------------------------------------------------------
// SOD-123

function sod123(): FootprintDef {
  const L = 2.7; // body length (x)
  const W = 1.6; // body width (y)
  const H = 1.15;
  const pad = { w: 0.9, h: 1.2, x: 1.65 };
  const leadTip = 1.85; // overall length 3.7 mm
  const pads = [smdPad('1', -pad.x, 0, pad.w, pad.h), smdPad('2', pad.x, 0, pad.w, pad.h)];

  const fab: FpGraphic[] = [
    ...rectOutline(-L / 2, -W / 2, L / 2, W / 2, FAB_W),
    // Cathode band and a small diode symbol (bar on the cathode side).
    line(-0.9, -W / 2, -0.9, W / 2, FAB_W),
    line(-0.35, -0.4, -0.35, 0.4, FAB_W),
    ...polyline([[-0.35, 0], [0.35, -0.4], [0.35, 0.4]], FAB_W, true),
  ];

  const padOuter = pad.x + pad.w / 2;
  const barX = -(padOuter + SILK_CLEARANCE + SILK_W / 2 + 0.05);
  const lineY = Math.max(W / 2 + SILK_OFFSET, pad.h / 2 + SILK_CLEARANCE + SILK_W / 2 + 0.05);
  const silk = polyline([[pad.x, -lineY], [barX, -lineY], [barX, lineY], [pad.x, lineY]], SILK_W);

  const body: BodyPrimitive[] = [
    box3d(0, 0, L, W, 0, H, COLOR.epoxy),
    box3d(-L / 2 + 0.25, 0, 0.4, W, H, 0.02, COLOR.bandLight),
    box3d(-(L / 2 + leadTip) / 2, 0, leadTip - L / 2, 0.6, 0, 0.15, COLOR.tin),
    box3d((L / 2 + leadTip) / 2, 0, leadTip - L / 2, 0.6, 0, 0.15, COLOR.tin),
  ];

  return finalize({
    name: 'D_SOD-123',
    description:
      'SOD-123 diode, 2.7 × 1.6 mm body (3.7 mm over leads); pads 0.9 × 1.2 mm at x = ±1.65 mm. ' +
      'Pad 1 = cathode at -x (silk bracket and fab band), pad 2 = anode at +x. Origin at the body centre.',
    keywords: ['diode', 'd', 'sod-123', 'sod123', 'smd', 'polarized'],
    pads,
    silk,
    fab,
    body,
    symmetricCourtyard: true,
  });
}

export const D_SOD123 = sod123();

// ---------------------------------------------------------------------------
// Gull-wing packages (SOT-23, SOT-23-5, SOIC, VSSOP)

interface GullWingSpec {
  name: string;
  description: string;
  keywords: string[];
  pins: { number: string; x: number; y: number }[];
  pad: { w: number; h: number };
  /** Body width (x) × length (y) × height, sitting `z` above the board. */
  body: { w: number; l: number; h: number; z: number };
  /** Lead toe position (|x|), lead width (y) and thickness. */
  lead: { tip: number; w: number; t: number };
  /** Pin-1 marker: filled dot above pad 1, or the top silk line extended over pad 1. */
  pin1: 'dot' | 'line';
}

function gullWing(s: GullWingSpec): FootprintDef {
  const pin1 = s.pins.find((p) => p.number === '1');
  if (!pin1 || pin1.x >= 0) throw new Error(`${s.name}: pin 1 must be on the left row`);
  const pads = s.pins.map((p) => smdPad(p.number, p.x, p.y, s.pad.w, s.pad.h));
  const bw = s.body.w / 2;
  const bl = s.body.l / 2;

  const fab = chamferedOutline(-bw, -bl, bw, bl, Math.min(1, 0.25 * Math.min(s.body.w, s.body.l)), FAB_W);

  // Body outline + offset; `finalize` removes the parts that run along the pad rows.
  const sx = bw + SILK_OFFSET;
  const sy = bl + SILK_OFFSET;
  const silk = rectOutline(-sx, -sy, sx, sy, SILK_W);
  const padOuterX = pin1.x - s.pad.w / 2;
  if (s.pin1 === 'line') silk.push(line(padOuterX, -sy, -sx, -sy, SILK_W));
  else silk.push(silkDot(padOuterX + DOT_R, pin1.y - s.pad.h / 2 - SILK_CLEARANCE - DOT_R - 0.05));

  const body: BodyPrimitive[] = [box3d(0, 0, s.body.w, s.body.l, s.body.z, s.body.h, COLOR.epoxy)];
  const leadLen = s.lead.tip - bw;
  for (const p of s.pins) {
    const sign = p.x < 0 ? -1 : 1;
    body.push(box3d(sign * (bw + leadLen / 2), p.y, leadLen, s.lead.w, 0, s.lead.t, COLOR.tin));
  }

  return finalize({
    name: s.name,
    description: s.description,
    keywords: s.keywords,
    pads,
    silk,
    fab,
    body,
    symmetricCourtyard: true,
  });
}

export const SOT_23 = gullWing({
  name: 'SOT-23',
  description:
    'SOT-23 (TO-236AB) 3-lead package, 2.9 × 1.3 mm body with its long axis vertical (y). ' +
    'Pads 1.325 × 0.6 mm; rows at x = ±1.1375 mm. Pad 1 top-left (x -1.1375, y -0.95), pad 2 bottom-left (x -1.1375, y +0.95), ' +
    'pad 3 centred on the right row (x +1.1375, y 0): counter-clockwise from pin 1 viewed from the top. ' +
    'Pin 1 is marked by the top silk line extending over pad 1. Typical BJT pinout 1 = B, 2 = E, 3 = C (device-specific). ' +
    'Origin at the body centre.',
  keywords: ['sot-23', 'sot23', 'to-236', 'transistor', 'smd'],
  pins: [
    { number: '1', x: -1.1375, y: -0.95 },
    { number: '2', x: -1.1375, y: 0.95 },
    { number: '3', x: 1.1375, y: 0 },
  ],
  pad: { w: 1.325, h: 0.6 },
  body: { w: 1.3, l: 2.9, h: 0.95, z: 0.05 },
  lead: { tip: 1.2, w: 0.4, t: 0.15 },
  pin1: 'line',
});

export const SOT_23_5 = gullWing({
  name: 'SOT-23-5',
  description:
    'SOT-23-5 (SC-74A / MO-178) 5-lead package, 2.9 × 1.6 mm body with its long axis vertical (y), 0.95 mm pitch. ' +
    'Pads 1.325 × 0.6 mm; rows at x = ±1.1375 mm. Left row top-to-bottom: pads 1, 2, 3 (y -0.95, 0, +0.95); ' +
    'right row bottom-to-top: pads 4 (y +0.95), 5 (y -0.95) — counter-clockwise from pin 1 (top-left) viewed from the top. ' +
    'Pin 1 is marked by the top silk line extending over pad 1. Origin at the body centre.',
  keywords: ['sot-23-5', 'sot23-5', 'sc-74a', 'smd', 'ic'],
  pins: [
    { number: '1', x: -1.1375, y: -0.95 },
    { number: '2', x: -1.1375, y: 0 },
    { number: '3', x: -1.1375, y: 0.95 },
    { number: '4', x: 1.1375, y: 0.95 },
    { number: '5', x: 1.1375, y: -0.95 },
  ],
  pad: { w: 1.325, h: 0.6 },
  body: { w: 1.6, l: 2.9, h: 1.0, z: 0.05 },
  lead: { tip: 1.4, w: 0.4, t: 0.15 },
  pin1: 'line',
});

function soic(pins: number, bodyLength: number): FootprintDef {
  const k = pins / 2;
  return gullWing({
    name: `SOIC-${pins}_3.9x${bodyLength}mm_P1.27mm`,
    description:
      `SOIC-${pins} (JEDEC MS-012), 3.9 × ${bodyLength} mm body, 1.27 mm pitch, 6.0 mm over leads. ` +
      `Pads 1.95 × 0.6 mm; rows at x = ±2.7 mm. Pin 1 top-left; numbering counter-clockwise viewed from the top ` +
      `(1–${k} down the left row, ${k + 1}–${pins} up the right row); pin-1 dot on silk. Origin at the body centre.`,
    keywords: ['soic', `soic-${pins}`, 'so', 'smd', 'ic', '1.27mm'],
    pins: dualRowPositions(pins, 1.27, 2.7),
    pad: { w: 1.95, h: 0.6 },
    body: { w: 3.9, l: bodyLength, h: 1.45, z: 0.1 },
    lead: { tip: 3.0, w: 0.42, t: 0.25 },
    pin1: 'dot',
  });
}

export const SOIC_8 = soic(8, 4.9);
export const SOIC_14 = soic(14, 8.7);
export const SOIC_16 = soic(16, 9.9);

export const VSSOP_8 = gullWing({
  name: 'VSSOP-8_2.3x2mm_P0.5mm',
  description:
    'VSSOP-8 (US8 / DCU style), 2.3 mm body width × 2.0 mm body length, 0.5 mm pitch, 3.1 mm over leads. ' +
    'Pads 0.85 × 0.3 mm; rows at x = ±1.55 mm. Pin 1 top-left; numbering counter-clockwise viewed from the top ' +
    '(1–4 down the left row, 5–8 up the right row); pin-1 dot on silk. Origin at the body centre.',
  keywords: ['vssop', 'vssop-8', 'us8', 'msop', 'smd', 'ic', '0.5mm'],
  pins: dualRowPositions(8, 0.5, 1.55),
  pad: { w: 0.85, h: 0.3 },
  body: { w: 2.3, l: 2.0, h: 0.8, z: 0.05 },
  lead: { tip: 1.55, w: 0.22, t: 0.13 },
  pin1: 'dot',
});

export const SMD_FOOTPRINTS: FootprintDef[] = [
  R_0603,
  R_0805,
  C_0603,
  C_0805,
  L_1210,
  LED_0805,
  D_SOD123,
  SOT_23,
  SOT_23_5,
  SOIC_8,
  SOIC_14,
  SOIC_16,
  VSSOP_8,
];
