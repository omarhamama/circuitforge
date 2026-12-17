/**
 * Packages for the extra discrete parts: DO-41 axial diode, 6 mm tactile
 * switch, a single-digit 0.56" seven-segment display, and the Arduino Uno R3
 * board outline with its headers. All dimensions in mm (converted by
 * `finalize`); origin at the package centre.
 *
 * Geometry is CircuitForge's own, built from the published nominal package
 * dimensions (JEDEC DO-204AL for DO-41, the common 6 × 6 mm tactile switch
 * outline, the common 0.56" single-digit display outline, the Arduino Uno R3
 * reference design's board and header positions).
 */
import type { BodyPrimitive, FootprintDef, FpGraphic, PadDef } from '../footprint-types';
import { COLOR, FAB_W, SILK_OFFSET, SILK_W, axial3d, box3d, circle, cylinder3d, finalize, line, polyline, rectOutline, silkDot, thtPad } from './build';

// ---------------------------------------------------------------------------
// DO-41 (DO-204AL) axial diode, horizontal

function do41(): FootprintDef {
  const pitch = 10.16;
  // JEDEC DO-204AL: body 4.06–5.21 mm long, Ø2.03–2.72 mm; leads Ø0.71–0.86 mm.
  const L = 4.6;
  const D = 2.4;
  const px = pitch / 2;
  // Hole = max lead Ø + 0.25 mm.
  const pads = [thtPad('1', -px, 0, 2.0, 2.0, 1.1, 'rect'), thtPad('2', px, 0, 2.0, 2.0, 1.1, 'circle')];
  const bandX = [-1.62, -1.5, -1.38, -1.26];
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
    // Lead lines are clipped back from the pads by `finalize`.
    line(-px, 0, -sx, 0, SILK_W),
    line(sx, 0, px, 0, SILK_W),
    // Cathode band (four abutting strokes ≈ 0.48 mm wide).
    ...bandX.map((x) => line(x, -sy, x, sy, SILK_W)),
  ];
  const z = D / 2 + 0.1; // body lifted slightly off the board
  const body: BodyPrimitive[] = [
    axial3d(0, 0, D / 2, L, z, COLOR.epoxy),
    axial3d(-1.44, 0, D / 2 + 0.01, 0.5, z, COLOR.bandLight),
    axial3d(0, 0, 0.4, pitch, z, COLOR.tin),
    cylinder3d(-px, 0, 0.4, 0, z, COLOR.tin),
    cylinder3d(px, 0, 0.4, 0, z, COLOR.tin),
  ];
  return finalize({
    name: 'D_DO-41_SOD81_P10.16mm_Horizontal',
    description:
      'DO-41 (DO-204AL, SOD81) plastic axial diode (4.6 mm long, Ø2.4 mm nominal), mounted horizontally; 10.16 mm (400 mil) lead pitch. ' +
      'Pads Ø2.0 mm, drill 1.1 mm. Pad 1 = cathode (square) at -x, next to the band drawn on silk and fab; pad 2 = anode at +x. ' +
      'Origin at the body centre (midway between the pads).',
    keywords: ['diode', 'd', 'do-41', 'do-204al', 'sod81', 'axial', 'tht', 'polarized', '1n4001', '1n5819', '400mil'],
    pads,
    silk,
    fab,
    body,
  });
}

export const D_DO41 = do41();

// ---------------------------------------------------------------------------
// 6 × 6 mm tactile switch, through-hole

function tactile6mm(): FootprintDef {
  const spanX = 6.5; // between the legs on opposite sides (one terminal)
  const spanY = 4.5; // between the legs on the same side (the two terminals)
  const S = 6.0; // body
  const hx = spanX / 2;
  const hy = spanY / 2;
  // The two legs of a terminal face each other across the body: same pad number = same net.
  const pads = [
    thtPad('1', -hx, -hy, 2.0, 2.0, 1.1, 'rect'),
    thtPad('1', hx, -hy, 2.0, 2.0, 1.1, 'circle'),
    thtPad('2', -hx, hy, 2.0, 2.0, 1.1, 'circle'),
    thtPad('2', hx, hy, 2.0, 2.0, 1.1, 'circle'),
  ];
  const fab: FpGraphic[] = [...rectOutline(-S / 2, -S / 2, S / 2, S / 2, FAB_W), circle(0, 0, 1.75, FAB_W)];
  const s = S / 2 + SILK_OFFSET;
  // Outline (clipped around the four pads) and the round actuator.
  const silk: FpGraphic[] = [...rectOutline(-s, -s, s, s, SILK_W), circle(0, 0, 1.75 + SILK_OFFSET, SILK_W)];
  const body: BodyPrimitive[] = [
    box3d(0, 0, S, S, 0, 3.5, COLOR.epoxy),
    box3d(0, 0, 5.0, 5.0, 3.5, 0.15, COLOR.tin),
    cylinder3d(0, 0, 1.75, 3.65, 1.35, COLOR.epoxy),
    ...pads.map((p) => box3d(p.at.x, p.at.y, 0.7, 0.4, 0, 3.0, COLOR.tin)),
  ];
  return finalize({
    name: 'SW_Tactile_6x6mm_THT',
    description:
      '6 × 6 mm through-hole tactile push button (5 mm tall with the actuator), four legs on a 6.5 × 4.5 mm rectangle. Pads Ø2.0 mm (top-left square), drill 1.1 mm. ' +
      'The legs 6.5 mm apart (across the body, along x) are one terminal and share a pad number: pads 1 on the top row (y -2.25 mm), pads 2 on the bottom row (y +2.25 mm); pressing joins 1 and 2. ' +
      'Origin at the body centre.',
    keywords: ['switch', 'sw', 'push button', 'button', 'tactile', 'tact', '6mm', '6x6', 'momentary', 'tht'],
    pads,
    silk,
    fab,
    body,
  });
}

export const SW_TACTILE_6MM = tactile6mm();

// ---------------------------------------------------------------------------
// Single-digit 0.56" seven-segment display (10 pins, 2 × 5, rows 15.24 mm apart)

function sevenSegment056(): FootprintDef {
  const pitch = 2.54;
  const rowY = 15.24 / 2;
  const W = 12.5; // body width (x)
  const H = 19.0; // body height (y)
  const T = 8.0; // body depth (height above the board)
  // Pins 1–5 along the bottom row left to right, 6–10 along the top row right to left
  // (counter-clockwise seen from the display face, pin 1 bottom-left).
  const xs = [-2, -1, 0, 1, 2].map((i) => i * pitch);
  const pads = [
    ...xs.map((x, i) => thtPad(String(i + 1), x, rowY, 1.6, 1.6, 0.9, i === 0 ? 'rect' : 'circle')),
    ...[...xs].reverse().map((x, i) => thtPad(String(i + 6), x, -rowY, 1.6, 1.6, 0.9, 'circle')),
  ];
  // Segments of the "8." on the fab drawing (digit 14.2 mm tall, ≈ 0.56").
  const dx = 3.2;
  const dy = 6.6;
  const segments: FpGraphic[] = [
    line(-dx + 0.5, -dy, dx - 0.5, -dy, FAB_W),
    line(dx, -dy + 0.5, dx, -0.5, FAB_W),
    line(dx, 0.5, dx, dy - 0.5, FAB_W),
    line(-dx + 0.5, dy, dx - 0.5, dy, FAB_W),
    line(-dx, 0.5, -dx, dy - 0.5, FAB_W),
    line(-dx, -dy + 0.5, -dx, -0.5, FAB_W),
    line(-dx + 0.5, 0, dx - 0.5, 0, FAB_W),
    circle(dx + 1.2, dy, 0.4, FAB_W),
  ];
  const fab: FpGraphic[] = [...rectOutline(-W / 2, -H / 2, W / 2, H / 2, FAB_W), ...segments];
  const sx = W / 2 + SILK_OFFSET;
  const sy = H / 2 + SILK_OFFSET;
  // Pin-1 dot below pad 1, outside the outline.
  const silk: FpGraphic[] = [...rectOutline(-sx, -sy, sx, sy, SILK_W), silkDot(xs[0]!, sy + 0.45)];
  // Unlit segments (diffuser) on the face.
  const lit = (x: number, y: number, w: number, h: number) => box3d(x, y, w, h, T, 0.05, COLOR.ledPackage);
  const body: BodyPrimitive[] = [
    box3d(0, 0, W, H, 0, T, COLOR.epoxy),
    lit(0, -dy, 2 * dx - 1, 0.9),
    lit(dx, -dy / 2, 0.9, dy - 1),
    lit(dx, dy / 2, 0.9, dy - 1),
    lit(0, dy, 2 * dx - 1, 0.9),
    lit(-dx, dy / 2, 0.9, dy - 1),
    lit(-dx, -dy / 2, 0.9, dy - 1),
    lit(0, 0, 2 * dx - 1, 0.9),
    lit(dx + 1.2, dy, 0.8, 0.8),
    ...pads.map((p) => box3d(p.at.x, p.at.y, 0.5, 0.5, 0, 3.0, COLOR.tin)),
  ];
  return finalize({
    name: 'Display_7Segment_0.56in_P2.54mm_W15.24mm',
    description:
      'Single-digit 0.56" (14.2 mm) LED seven-segment display, 12.5 × 19.0 mm body, 8 mm deep; 10 pins in two rows of five at 2.54 mm pitch, rows 15.24 mm (600 mil) apart. ' +
      'Pads Ø1.6 mm (pad 1 square), drill 0.9 mm. Seen from the display face: pins 1–5 along the bottom row (y +7.62 mm) left to right, pins 6–10 along the top row right to left ' +
      '(pin 1 bottom-left, marked by a silk dot). Pinout is device-specific (SC56-11 common cathode: 1 e, 2 d, 3 CC, 4 c, 5 dp, 6 b, 7 a, 8 CC, 9 f, 10 g). Origin at the body centre.',
    keywords: ['display', '7-segment', 'seven segment', 'led', 'digit', '0.56in', 'sc56-11', 'sa56-11', 'tht', '600mil'],
    pads,
    silk,
    fab,
    body,
  });
}

export const DISPLAY_7SEG_056 = sevenSegment056();

// ---------------------------------------------------------------------------
// Arduino Uno R3: the board's outline and its four headers, for a board the Uno
// plugs into (a shield) or that carries one

/**
 * Pad numbers follow KiCad's Arduino_UNO_R3 symbol and footprint, so the same
 * pin map serves both: 1 NC, 2 IOREF, 3 RESET, 4 3V3, 5 +5V, 6–7 GND, 8 VIN,
 * 9–14 A0–A5, 15–22 D0–D7, 23–28 D8–D13, 29 GND, 30 AREF, 31 SDA, 32 SCL.
 * Positions are given from pad 1 (as on the reference drawing) and moved so
 * the origin is the board's centre.
 */
function arduinoUnoR3(): FootprintDef {
  const p = 2.54;
  const row = 19 * p; // the digital headers, 48.26 mm from the power and analog ones
  const [cx, cy] = [6.35, 24.13]; // board centre, from pad 1
  const pads: PadDef[] = [];
  const pad = (n: number, x: number, y: number) => pads.push(thtPad(String(n), x - cx, y - cy, 1.6, 1.6, 1.0, n === 1 ? 'rect' : 'circle'));
  for (let i = 0; i < 8; i++) pad(1 + i, i * p, 0); // power header
  for (let i = 0; i < 6; i++) pad(9 + i, 22.86 + i * p, 0); // A0–A5, 5.08 mm after VIN
  for (let i = 0; i < 8; i++) pad(15 + i, 35.56 - i * p, row); // D0–D7, right to left
  for (let i = 0; i < 10; i++) pad(23 + i, 13.72 - i * p, row); // D8–SCL: 4.06 mm (160 mil) after D7, off the 0.1" grid
  // Board edge: 68.58 × 53.34 mm (2.7 × 2.1 in) with the chamfered corner beside the analog header.
  const edge = (o: number): [number, number][] =>
    (
      [
        [-27.94 - o, -2.54 - o],
        [38.1 + o, -2.54 - o],
        [38.1 + o, 0],
        [40.64 + o, 2.54],
        [40.64 + o, 35.31],
        [38.1 + o, 37.85],
        [38.1 + o, 49.28],
        [36.58, 50.8 + o],
        [-27.94 - o, 50.8 + o],
      ] as [number, number][]
    ).map(([x, y]) => [x - cx, y - cy]);
  // The USB socket and the DC jack stand out past the left edge (x1, y1, x2, y2).
  const usb = [-34.29 - cx, 29.84 - cy, -18.41 - cx, 41.27 - cy] as const;
  const jack = [-29.84 - cx, 0.64 - cy, -16.51 - cx, 9.53 - cy] as const;
  const fab: FpGraphic[] = [...polyline(edge(0), FAB_W, true), ...rectOutline(usb[0], usb[1], usb[2], usb[3], FAB_W), ...rectOutline(jack[0], jack[1], jack[2], jack[3], FAB_W)];
  const o = SILK_OFFSET;
  const silk: FpGraphic[] = [
    ...polyline(edge(o), SILK_W, true),
    ...rectOutline(usb[0] - o, usb[1] - o, usb[2], usb[3] + o, SILK_W),
    ...rectOutline(jack[0] - o, jack[1] - o, jack[2], jack[3] + o, SILK_W),
  ];
  const headers = (x1: number, x2: number, y: number) => box3d((x1 + x2) / 2 - cx, y - cy, x2 - x1 + p, p, 1.6, 8.5, COLOR.epoxy);
  const box = (r: readonly [number, number, number, number], height: number, color: string) => box3d((r[0] + r[2]) / 2, (r[1] + r[3]) / 2, r[2] - r[0], r[3] - r[1], 1.6, height, color);
  const body: BodyPrimitive[] = [
    box3d(0, 0, 68.58, 53.34, 0, 1.6, '#00878f'),
    headers(0, 7 * p, 0),
    headers(22.86, 22.86 + 5 * p, 0),
    headers(35.56 - 7 * p, 35.56, row),
    headers(13.72 - 9 * p, 13.72, row),
    box(usb, 10.9, COLOR.tin),
    box(jack, 10.9, COLOR.epoxy),
    box3d(0, 6.37, 35.6, 7.6, 1.6, 4.5, COLOR.epoxy), // the ATmega328P (DIP-28) in its socket
  ];
  return finalize({
    name: 'Arduino_UNO_R3',
    description:
      'Arduino Uno R3 board outline (68.58 × 53.34 mm, USB socket and DC jack past the left edge) with its four headers at 2.54 mm pitch: power (NC, IOREF, RESET, 3V3, 5V, GND, GND, VIN) and A0–A5 along one edge, ' +
      'D0–D13, GND, AREF, SDA, SCL along the other, 48.26 mm away; D8–SCL sit 4.06 mm (160 mil) after D7. Pads Ø1.6 mm (pad 1 square), drill 1.0 mm. ' +
      'For a shield plugged onto the Uno, or a board carrying one. Pad numbers as KiCad’s Arduino_UNO_R3. Origin at the body centre (the board’s centre).',
    keywords: ['arduino', 'uno', 'r3', 'shield', 'module', 'header', 'atmega328p', 'tht'],
    pads,
    silk,
    fab,
    body,
  });
}

export const ARDUINO_UNO_R3 = arduinoUnoR3();

export const DEVICE_FOOTPRINTS: FootprintDef[] = [D_DO41, SW_TACTILE_6MM, DISPLAY_7SEG_056, ARDUINO_UNO_R3];
