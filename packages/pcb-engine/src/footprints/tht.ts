/**
 * Through-hole footprint generators. All dimensions in mm (converted by
 * `finalize`). Every footprint's origin is the package/body centre unless the
 * description says otherwise (TO-92: centre pad = centre of the round body).
 */
import type { BodyPrimitive, FootprintDef, FpGraphic, PadShape } from '../footprint-types';
import {
  COLOR,
  FAB_W,
  SILK_OFFSET,
  SILK_W,
  arc,
  axial3d,
  box3d,
  chamferedOutline,
  circle,
  cylinder3d,
  dualRowPositions,
  finalize,
  fmt,
  line,
  plusSign,
  polar,
  polyline,
  rectOutline,
  thtPad,
} from './build';

const DEG = 180 / Math.PI;

// ---------------------------------------------------------------------------
// DIP

function dip(pins: number, bodyLength: number): FootprintDef {
  const k = pins / 2;
  const pitch = 2.54;
  const rowX = 3.81;
  const pads = dualRowPositions(pins, pitch, rowX).map((p) =>
    thtPad(p.number, p.x, p.y, 1.6, 1.6, 0.8, p.number === '1' ? 'rect' : 'circle'),
  );
  const outerY = ((k - 1) / 2) * pitch;
  const bw = 6.35 / 2;
  const bl = bodyLength / 2;

  const fab = chamferedOutline(-bw, -bl, bw, bl, 1, FAB_W);

  // Silk outline between the pad rows, with the pin-1 end notch at the top.
  const sx = 2.65;
  const sy = Math.max(outerY + 1.33, bl + SILK_OFFSET);
  const notch = 1;
  const silk: FpGraphic[] = [
    ...polyline([[-notch, -sy], [-sx, -sy], [-sx, sy], [sx, sy], [sx, -sy], [notch, -sy]], SILK_W),
    arc(0, -sy, notch, 180, 360, SILK_W),
  ];

  const body: BodyPrimitive[] = [box3d(0, 0, 2 * bw, bodyLength, 0.5, 3.3, COLOR.epoxy)];
  for (const p of pads) body.push(box3d(p.at.x, p.at.y, 0.3, 0.5, 0, 2.2, COLOR.tin));

  return finalize({
    name: `DIP-${pins}_W7.62mm`,
    description:
      `DIP-${pins} through-hole package, 7.62 mm (300 mil) row spacing, 2.54 mm pitch, 6.35 × ${bodyLength} mm body. ` +
      `Pads 1.6 mm (pad 1 square), drill 0.8 mm. Pin 1 top-left at (x -3.81, y ${fmt(-outerY)} mm); numbering counter-clockwise ` +
      `viewed from the top (1–${k} down the left row, ${k + 1}–${pins} up the right row); notch at the pin-1 end. ` +
      'Origin at the package centre (not pad 1).',
    keywords: ['dip', `dip-${pins}`, 'pdip', 'dil', 'tht', 'ic', '300mil'],
    pads,
    silk,
    fab,
    body,
  });
}

export const DIP_14 = dip(14, 19.05);
export const DIP_16 = dip(16, 20.32);

// ---------------------------------------------------------------------------
// Axial parts

function leadWires(pitch: number, z: number): BodyPrimitive[] {
  return [
    axial3d(0, 0, 0.3, pitch, z, COLOR.tin),
    cylinder3d(-pitch / 2, 0, 0.3, 0, z, COLOR.tin),
    cylinder3d(pitch / 2, 0, 0.3, 0, z, COLOR.tin),
  ];
}

function axialResistor(): FootprintDef {
  const pitch = 10.16;
  const L = 6.3;
  const D = 2.5;
  const px = pitch / 2;
  const pads = [thtPad('1', -px, 0, 1.6, 1.6, 0.8, 'circle'), thtPad('2', px, 0, 1.6, 1.6, 0.8, 'circle')];
  const fab = [
    ...rectOutline(-L / 2, -D / 2, L / 2, D / 2, FAB_W),
    line(-px, 0, -L / 2, 0, FAB_W),
    line(L / 2, 0, px, 0, FAB_W),
  ];
  const sx = L / 2 + SILK_OFFSET;
  const sy = D / 2 + SILK_OFFSET;
  // Lead lines are clipped back from the pads by `finalize`.
  const silk = [...rectOutline(-sx, -sy, sx, sy, SILK_W), line(-px, 0, -sx, 0, SILK_W), line(sx, 0, px, 0, SILK_W)];
  const z = D / 2 + 0.1; // body lifted slightly off the board
  const body = [axial3d(0, 0, D / 2, L, z, COLOR.axialResistor), ...leadWires(pitch, z)];
  return finalize({
    name: 'R_Axial_DIN0207_P10.16mm',
    description:
      'Axial resistor, DIN 0207 body (6.3 mm long, Ø2.5 mm, 1/4 W), mounted horizontally; 10.16 mm (400 mil) lead pitch. ' +
      'Pads Ø1.6 mm, drill 0.8 mm; pad 1 at -x, pad 2 at +x. Origin at the body centre (midway between the pads).',
    keywords: ['resistor', 'r', 'axial', 'din0207', 'tht', '400mil'],
    pads,
    silk,
    fab,
    body,
  });
}

export const R_AXIAL_DIN0207 = axialResistor();

function do35(): FootprintDef {
  const pitch = 7.62;
  const L = 4.0;
  const D = 2.0;
  const px = pitch / 2;
  const pads = [thtPad('1', -px, 0, 1.6, 1.6, 0.8, 'rect'), thtPad('2', px, 0, 1.6, 1.6, 0.8, 'circle')];
  const bandX = [-1.52, -1.4, -1.28];
  const fab = [
    ...rectOutline(-L / 2, -D / 2, L / 2, D / 2, FAB_W),
    line(-px, 0, -L / 2, 0, FAB_W),
    line(L / 2, 0, px, 0, FAB_W),
    ...bandX.map((x) => line(x, -D / 2, x, D / 2, FAB_W)),
  ];
  const sx = L / 2 + SILK_OFFSET;
  const sy = D / 2 + SILK_OFFSET;
  const silk = [
    ...rectOutline(-sx, -sy, sx, sy, SILK_W),
    line(-px, 0, -sx, 0, SILK_W),
    line(sx, 0, px, 0, SILK_W),
    // Cathode band (three abutting strokes ≈ 0.36 mm wide).
    ...bandX.map((x) => line(x, -sy, x, sy, SILK_W)),
  ];
  const z = D / 2 + 0.1; // body lifted slightly off the board
  const body = [
    axial3d(0, 0, D / 2, L, z, COLOR.glass),
    axial3d(-1.4, 0, D / 2 + 0.01, 0.4, z, COLOR.band),
    ...leadWires(pitch, z),
  ];
  return finalize({
    name: 'D_DO-35_SOD27_P7.62mm_Horizontal',
    description:
      'DO-35 (SOD-27) glass axial diode (4.0 mm long, Ø2.0 mm), mounted horizontally; 7.62 mm (300 mil) lead pitch. ' +
      'Pads Ø1.6 mm, drill 0.8 mm. Pad 1 = cathode (square) at -x, next to the band drawn on silk and fab; pad 2 = anode at +x. ' +
      'Origin at the body centre (midway between the pads).',
    keywords: ['diode', 'd', 'do-35', 'sod27', 'axial', 'tht', 'polarized', '1n4148'],
    pads,
    silk,
    fab,
    body,
  });
}

export const D_DO35 = do35();

// ---------------------------------------------------------------------------
// Radial parts

function discCapacitor(): FootprintDef {
  const pitch = 5.0;
  const Dm = 5.0; // disc diameter (seen edge-on from the top: length in x)
  const W = 2.5; // disc thickness (y)
  const px = pitch / 2;
  const pads = [thtPad('1', -px, 0, 1.6, 1.6, 0.8, 'circle'), thtPad('2', px, 0, 1.6, 1.6, 0.8, 'circle')];
  const fab = rectOutline(-Dm / 2, -W / 2, Dm / 2, W / 2, FAB_W);
  const sx = Dm / 2 + SILK_OFFSET;
  const sy = W / 2 + SILK_OFFSET;
  const silk = rectOutline(-sx, -sy, sx, sy, SILK_W); // ends near the pads are clipped
  const body = [
    box3d(0, 0, Dm, W, 1.0, Dm, COLOR.ceramicDisc),
    cylinder3d(-px, 0, 0.3, 0, 1.0, COLOR.tin),
    cylinder3d(px, 0, 0.3, 0, 1.0, COLOR.tin),
  ];
  return finalize({
    name: 'C_Disc_D5.0mm_W2.5mm_P5.00mm',
    description:
      'Ceramic disc capacitor, Ø5.0 mm disc, 2.5 mm thick, standing; 5.00 mm lead pitch. Pads Ø1.6 mm, drill 0.8 mm; ' +
      'pad 1 at -x, pad 2 at +x. Origin at the body centre (midway between the pads).',
    keywords: ['capacitor', 'c', 'ceramic', 'disc', 'tht', '5mm'],
    pads,
    silk,
    fab,
    body,
  });
}

export const C_DISC_D5 = discCapacitor();

function radialElectrolytic(): FootprintDef {
  const pitch = 2.0;
  const R = 2.5;
  const px = pitch / 2;
  const pads = [thtPad('1', -px, 0, 1.6, 1.6, 0.8, 'rect'), thtPad('2', px, 0, 1.6, 1.6, 0.8, 'circle')];
  const fab = [circle(0, 0, R, FAB_W), ...plusSign(-1.2, -1.45, 0.3, FAB_W)];
  const silk = [circle(0, 0, R + SILK_OFFSET, SILK_W), ...plusSign(-2.25, -2.25, 0.25, SILK_W)];
  const body = [
    cylinder3d(0, 0, R, 0, 11, COLOR.electrolytic),
    cylinder3d(0, 0, R - 0.3, 11, 0.05, COLOR.electrolyticTop),
  ];
  return finalize({
    name: 'CP_Radial_D5.0mm_P2.00mm',
    description:
      'Radial electrolytic capacitor, Ø5.0 mm can (11 mm tall); 2.00 mm lead pitch. Pads Ø1.6 mm, drill 0.8 mm. ' +
      'Pad 1 = + (square) at -x, marked "+" on silk; pad 2 = - at +x. Origin at the can centre (midway between the pads).',
    keywords: ['capacitor', 'c', 'cp', 'electrolytic', 'polarized', 'radial', 'tht', '5mm'],
    pads,
    silk,
    fab,
    body,
  });
}

export const CP_RADIAL_D5 = radialElectrolytic();

function led5mm(): FootprintDef {
  const pitch = 2.54;
  const px = pitch / 2;
  const R = 2.5; // body
  const RF = 2.9; // flange
  const flatX = -2.5; // flat on the cathode side
  const pads = [thtPad('1', -px, 0, 1.8, 1.8, 0.9, 'rect'), thtPad('2', px, 0, 1.8, 1.8, 0.9, 'circle')];

  const flangeArc = (r: number, fx: number, width: number): FpGraphic[] => {
    const a = Math.acos(fx / r) * DEG; // angle of the upper end of the flat (deg)
    const top = polar(0, 0, r, a);
    return [arc(0, 0, r, -a, a, width), line(fx, top.y, fx, -top.y, width)];
  };
  const fab = [circle(0, 0, R, FAB_W), ...flangeArc(RF, flatX, FAB_W)];
  const silk = flangeArc(RF + SILK_OFFSET, flatX - SILK_OFFSET, SILK_W);
  const body = [
    cylinder3d(0, 0, RF, 0, 1.0, COLOR.ledLens),
    cylinder3d(0, 0, R, 1.0, 7.6, COLOR.ledLens),
  ];
  return finalize({
    name: 'LED_D5.0mm',
    description:
      '5 mm (T-1¾) round through-hole LED, Ø5.8 mm flange with a flat on the cathode side; 2.54 mm lead pitch. ' +
      'Pads 1.8 mm, drill 0.9 mm. Pad 1 = cathode (square) at -x, on the flat side; pad 2 = anode at +x. ' +
      'Origin at the lens centre (midway between the pads).',
    keywords: ['led', 'diode', '5mm', 't-1 3/4', 'tht', 'polarized'],
    pads,
    silk,
    fab,
    body,
    symmetricCourtyard: true,
  });
}

export const LED_D5 = led5mm();

// ---------------------------------------------------------------------------
// TO-92

function to92(): FootprintDef {
  const pitch = 1.27;
  const R = 2.4; // body radius (Ø4.8 mm)
  const flatY = 1.6; // flat face at +y (body depth 4.0 mm)
  const pad = (n: string, x: number, shape: PadShape) => thtPad(n, x, 0, 1.05, 1.5, 0.75, shape);
  const pads = [pad('1', -pitch, 'rect'), pad('2', 0, 'oval'), pad('3', pitch, 'oval')];

  const dShape = (r: number, fy: number, width: number): FpGraphic[] => {
    const a = Math.asin(fy / r) * DEG;
    const right = polar(0, 0, r, -a);
    return [arc(0, 0, r, -a, 180 + a, width), line(-right.x, fy, right.x, fy, width)];
  };
  const fab = dShape(R, flatY, FAB_W);
  const silk = dShape(R + SILK_OFFSET, flatY + SILK_OFFSET, SILK_W);

  const halfChord = Math.sqrt(R * R - flatY * flatY);
  const z = 1.0;
  const h = 4.6;
  const body: BodyPrimitive[] = [
    cylinder3d(0, -0.4, 2.0, z, h, COLOR.epoxy),
    box3d(0, 0.6, 2 * halfChord, 2.0, z, h, COLOR.epoxy),
    ...pads.map((p) => box3d(p.at.x, 0, 0.42, 0.42, 0, z, COLOR.tin)),
  ];
  return finalize({
    name: 'TO-92_Inline',
    description:
      'TO-92 through-hole package, three leads in line at 1.27 mm pitch (straight leads). Pads 1.05 × 1.5 mm ' +
      '(pad 1 square-cornered), drill 0.75 mm. Pads 1, 2, 3 left to right, round side of the body toward -y (up) and the ' +
      'flat face toward +y (down). Pinout is device-specific (e.g. 2N3904: 1 = E, 2 = B, 3 = C). ' +
      'Origin at pad 2 = centre of the round body.',
    keywords: ['to-92', 'to92', 'transistor', 'tht', 'inline'],
    pads,
    silk,
    fab,
    body,
  });
}

export const TO_92 = to92();

// ---------------------------------------------------------------------------
// Trimmer potentiometer

function bourns3386P(): FootprintDef {
  const S = 9.53;
  const half = S / 2;
  const pads = [
    thtPad('1', -2.54, 1.27, 1.8, 1.8, 1.0, 'rect'),
    thtPad('2', 0, -1.27, 1.8, 1.8, 1.0, 'circle'),
    thtPad('3', 2.54, 1.27, 1.8, 1.8, 1.0, 'circle'),
  ];
  const fab = [...rectOutline(-half, -half, half, half, FAB_W), circle(0, 0, 1.6, FAB_W), line(-1.2, 1.2, 1.2, -1.2, FAB_W)];
  const s = half + SILK_OFFSET;
  const silk = rectOutline(-s, -s, s, s, SILK_W);
  const body = [box3d(0, 0, S, S, 0, 4.83, COLOR.trimmer), cylinder3d(0, 0, 1.5, 4.83, 0.3, COLOR.brass)];
  return finalize({
    name: 'Potentiometer_Bourns_3386P_Vertical',
    description:
      'Trimmer potentiometer, Bourns 3386P style (9.53 mm square, top adjust). Pads 1.8 mm, drill 1.0 mm. ' +
      'Pads 1 (square) and 3 are the track ends on the lower row (y +1.27 mm), 5.08 mm apart at x = ∓2.54 mm; ' +
      'pad 2 is the wiper, centred and offset 2.54 mm toward -y (x 0, y -1.27 mm). Origin at the body centre.',
    keywords: ['potentiometer', 'trimmer', 'pot', 'rv', '3386', 'tht'],
    pads,
    silk,
    fab,
    body,
  });
}

export const POT_3386P = bourns3386P();

// ---------------------------------------------------------------------------
// Slide switch

function slideSwitch(): FootprintDef {
  const pitch = 2.54;
  const L = 8.6;
  const W = 3.6;
  const pads = [
    thtPad('1', -pitch, 0, 1.8, 1.8, 1.0, 'rect'),
    thtPad('2', 0, 0, 1.8, 1.8, 1.0, 'circle'),
    thtPad('3', pitch, 0, 1.8, 1.8, 1.0, 'circle'),
  ];
  const fab = [...rectOutline(-L / 2, -W / 2, L / 2, W / 2, FAB_W), ...rectOutline(-2.0, -0.75, 0, 0.75, FAB_W)];
  const sx = L / 2 + SILK_OFFSET;
  const sy = W / 2 + SILK_OFFSET;
  const silk = rectOutline(-sx, -sy, sx, sy, SILK_W);
  const body = [box3d(0, 0, L, W, 0, 3.5, COLOR.switchBody), box3d(-1.0, 0, 1.5, 1.5, 3.5, 2.0, COLOR.epoxy)];
  return finalize({
    name: 'SW_Slide_SPDT_P2.54mm',
    description:
      'Miniature SPDT slide switch (SS12D00 style), 8.6 × 3.6 mm body, three pins in line at 2.54 mm. ' +
      'Pads 1.8 mm, drill 1.0 mm. Pad 2 (centre) = common, pads 1 (square, -x) and 3 (+x) = throws. Origin at the body centre (pad 2).',
    keywords: ['switch', 'sw', 'slide', 'spdt', 'tht'],
    pads,
    silk,
    fab,
    body,
  });
}

export const SW_SLIDE_SPDT = slideSwitch();

// ---------------------------------------------------------------------------
// Pin headers

function pinHeader(n: number): FootprintDef {
  const pitch = 2.54;
  const pads = Array.from({ length: n }, (_, i) =>
    thtPad(String(i + 1), 0, (i - (n - 1) / 2) * pitch, 1.7, 1.7, 1.0, i === 0 ? 'rect' : 'oval'),
  );
  const bx = pitch / 2;
  const by = (n * pitch) / 2;
  const fab = chamferedOutline(-bx, -by, bx, by, 0.635, FAB_W);
  const sx = bx + SILK_OFFSET;
  const sy = by + SILK_OFFSET;
  // Silk outline with a chamfered pin-1 corner.
  const silk = chamferedOutline(-sx, -sy, sx, sy, 0.6, SILK_W);
  const body: BodyPrimitive[] = [box3d(0, 0, pitch, n * pitch, 0, 2.5, COLOR.epoxy)];
  for (const p of pads) body.push(box3d(p.at.x, p.at.y, 0.64, 0.64, 0, 8.5, COLOR.gold));
  const n2 = String(n).padStart(2, '0');
  return finalize({
    name: `PinHeader_1x${n2}_P2.54mm_Vertical`,
    description:
      `Pin header, 1 row × ${n} pins, 2.54 mm pitch, vertical. Pads 1.7 mm (pad 1 square), drill 1.0 mm; pads in a column ` +
      `along y with pad 1 at the top (y ${fmt((-(n - 1) / 2) * pitch)} mm). Origin at the header centre (KiCad-style libraries use pad 1).`,
    keywords: ['pin header', 'header', 'connector', 'conn', 'tht', '2.54mm', `1x${n2}`],
    pads,
    silk,
    fab,
    body,
  });
}

export const PIN_HEADER_1x02 = pinHeader(2);
export const PIN_HEADER_1x03 = pinHeader(3);
export const PIN_HEADER_1x04 = pinHeader(4);

// ---------------------------------------------------------------------------
// Screw terminal block

function terminalBlock(): FootprintDef {
  const pitch = 5.08;
  const L = 10.2;
  const W = 8.0;
  const px = pitch / 2;
  const pads = [thtPad('1', -px, 0, 2.6, 2.6, 1.3, 'rect'), thtPad('2', px, 0, 2.6, 2.6, 1.3, 'circle')];
  const fab: FpGraphic[] = [...rectOutline(-L / 2, -W / 2, L / 2, W / 2, FAB_W)];
  for (const x of [-px, px]) {
    fab.push(circle(x, 0, 1.6, FAB_W));
    // Wire entry openings on the +y face.
    fab.push(...polyline([[x - 1.6, W / 2], [x - 1.6, W / 2 - 1.2], [x + 1.6, W / 2 - 1.2], [x + 1.6, W / 2]], FAB_W));
  }
  const sx = L / 2 + SILK_OFFSET;
  const sy = W / 2 + SILK_OFFSET;
  const silk = rectOutline(-sx, -sy, sx, sy, SILK_W);
  const body = [
    box3d(0, 0, L, W, 0, 10, COLOR.terminalBlock),
    cylinder3d(-px, 0, 1.4, 9.6, 0.4, COLOR.tin),
    cylinder3d(px, 0, 1.4, 9.6, 0.4, COLOR.tin),
  ];
  return finalize({
    name: 'TerminalBlock_1x02_P5.08mm',
    description:
      '2-way PCB screw terminal block, 5.08 mm pitch, 10.2 × 8.0 mm body, wire entry toward +y. Pads 2.6 mm (pad 1 square), ' +
      'drill 1.3 mm; pad 1 at -x, pad 2 at +x. Origin at the body centre (midway between the pads).',
    keywords: ['terminal block', 'screw terminal', 'connector', 'conn', 'tht', '5.08mm'],
    pads,
    silk,
    fab,
    body,
  });
}

export const TERMINAL_BLOCK_1x02 = terminalBlock();

export const THT_FOOTPRINTS: FootprintDef[] = [
  DIP_14,
  DIP_16,
  R_AXIAL_DIN0207,
  D_DO35,
  C_DISC_D5,
  CP_RADIAL_D5,
  LED_D5,
  TO_92,
  POT_3386P,
  SW_SLIDE_SPDT,
  PIN_HEADER_1x02,
  PIN_HEADER_1x03,
  PIN_HEADER_1x04,
  TERMINAL_BLOCK_1x02,
];
