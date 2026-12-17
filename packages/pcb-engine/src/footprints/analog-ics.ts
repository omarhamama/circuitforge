/**
 * Packages for the analog ICs: DIP-8 (single op-amp) and TO-220-3 standing
 * vertically (78xx regulators). Generated from nominal JEDEC package
 * dimensions (MS-001 for the DIP, TO-220AB for the TO-220); all lengths in mm
 * until `finalize` converts them.
 */
import type { BodyPrimitive, FootprintDef, FpGraphic } from '../footprint-types';
import { COLOR, FAB_W, SILK_OFFSET, SILK_W, arc, box3d, chamferedOutline, dualRowPositions, finalize, fmt, line, polyline, rectOutline, thtPad } from './build';

// ---------------------------------------------------------------------------
// DIP-8 (JEDEC MS-001-BA): 2.54 mm pitch, 7.62 mm row spacing, 6.35 × 9.27 mm body

function dip8(): FootprintDef {
  const pins = 8;
  const k = pins / 2;
  const pitch = 2.54;
  const rowX = 7.62 / 2;
  const bodyLength = 9.27;
  const pads = dualRowPositions(pins, pitch, rowX).map((p) => thtPad(p.number, p.x, p.y, 1.6, 1.6, 0.8, p.number === '1' ? 'rect' : 'circle'));
  const outerY = ((k - 1) / 2) * pitch;
  const bw = 6.35 / 2;
  const bl = bodyLength / 2;

  const fab = chamferedOutline(-bw, -bl, bw, bl, 1, FAB_W);

  // Silk outline between the pad rows with the pin-1 end notch at the top.
  const sx = 2.65;
  const sy = Math.max(outerY + 1.33, bl + SILK_OFFSET);
  const notch = 1;
  const silk: FpGraphic[] = [...polyline([[-notch, -sy], [-sx, -sy], [-sx, sy], [sx, sy], [sx, -sy], [notch, -sy]], SILK_W), arc(0, -sy, notch, 180, 360, SILK_W)];

  const body: BodyPrimitive[] = [box3d(0, 0, 2 * bw, bodyLength, 0.5, 3.3, COLOR.epoxy)];
  for (const p of pads) body.push(box3d(p.at.x, p.at.y, 0.3, 0.5, 0, 2.2, COLOR.tin));

  return finalize({
    name: 'DIP-8_W7.62mm',
    description:
      `DIP-8 through-hole package (JEDEC MS-001), 7.62 mm (300 mil) row spacing, 2.54 mm pitch, 6.35 × ${bodyLength} mm body. ` +
      `Pads 1.6 mm (pad 1 square), drill 0.8 mm. Pin 1 top-left at (x -3.81, y ${fmt(-outerY)} mm); numbering counter-clockwise ` +
      'viewed from the top (1–4 down the left row, 5–8 up the right row); notch at the pin-1 end. Origin at the package centre (not pad 1).',
    keywords: ['dip', 'dip-8', 'pdip', 'dil', 'tht', 'ic', '300mil', 'op-amp'],
    pads,
    silk,
    fab,
    body,
  });
}

export const DIP_8 = dip8();

// ---------------------------------------------------------------------------
// TO-220-3, vertical (JEDEC TO-220AB): three leads at 2.54 mm, 10.16 mm wide body

function to220Vertical(): FootprintDef {
  const pitch = 2.54;
  const width = 10.16; // body and tab width (x)
  const front = 1.5; // plastic front face, in front of the lead row (+y)
  const back = 3.0; // back of the metal tab, behind the lead row (-y): 4.5 mm overall thickness
  const tab = 1.27; // tab thickness
  const tabY = -back + tab; // inner face of the tab
  const pads = [
    thtPad('1', -pitch, 0, 1.9, 2.4, 1.2, 'rect'),
    thtPad('2', 0, 0, 1.9, 2.4, 1.2, 'oval'),
    thtPad('3', pitch, 0, 1.9, 2.4, 1.2, 'oval'),
  ];
  const w = width / 2;
  const fab = [...rectOutline(-w, -back, w, front, FAB_W), line(-w, tabY, w, tabY, FAB_W)];
  const sx = w + SILK_OFFSET;
  const silk = [...rectOutline(-sx, -back - SILK_OFFSET, sx, front + SILK_OFFSET, SILK_W), line(-sx, tabY, sx, tabY, SILK_W)];

  const standoff = 2.5; // the body rests on the lead shoulders
  const body: BodyPrimitive[] = [
    box3d(0, (tabY + front) / 2, width, front - tabY, standoff, 9.0, COLOR.epoxy),
    // Metal tab (with its mounting hole, not drawn) rising 6.2 mm above the plastic.
    box3d(0, (-back + tabY) / 2, width, tab, standoff, 15.2, COLOR.tin),
    ...pads.map((p) => box3d(p.at.x, 0, 0.8, 0.5, 0, standoff, COLOR.tin)),
  ];
  return finalize({
    name: 'TO-220-3_Vertical',
    description:
      'TO-220-3 (JEDEC TO-220AB) through-hole package standing vertically: three leads in line at 2.54 mm pitch, 10.16 mm wide, ' +
      '4.5 mm thick body with the metal tab at the back (toward -y). Pads 1.9 × 2.4 mm (pad 1 square), drill 1.2 mm; pads 1, 2, 3 ' +
      'left to right seen from the front. Pinout is device-specific (78xx regulators: 1 = IN, 2 = GND, 3 = OUT). ' +
      'Origin at pad 2 (the centre lead; the body is centred in x).',
    keywords: ['to-220', 'to220', 'to-220-3', 'regulator', 'transistor', 'tht', 'vertical', '7805'],
    pads,
    silk,
    fab,
    body,
  });
}

export const TO_220_3_VERTICAL = to220Vertical();

/** Packages for the analog ICs and MOSFETs (DIP-8, TO-220, SOT-223, …). */
export const ANALOG_IC_FOOTPRINTS: FootprintDef[] = [DIP_8, TO_220_3_VERTICAL];
