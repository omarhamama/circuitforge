/**
 * Footprint library contract.
 *
 * Units: nanometres (1 mm = 1 000 000 nm). Coordinates are footprint-local,
 * seen from the TOP of the board, with +x to the right and +y DOWN (screen
 * convention, as in the schematic). The footprint origin is its placement
 * point (usually the body centre).
 *
 * Angles: degrees, counter-clockwise as seen on screen (y down). A point
 * (1, 0) rotated by 90° moves to (0, -1).
 */

export interface FpPoint {
  x: number;
  y: number;
}

export type PadShape = 'rect' | 'roundrect' | 'circle' | 'oval';

export interface PadDef {
  /** Pad number as printed on datasheets ("1", "2", ...). */
  number: string;
  /** smd: copper on the footprint's side only; tht: plated hole, copper on both layers; npth: unplated mechanical hole. */
  kind: 'smd' | 'tht' | 'npth';
  shape: PadShape;
  at: FpPoint;
  /** Pad copper size before rotation. For circle pads w = h = diameter. */
  size: { w: number; h: number };
  /** Pad rotation, applied before the footprint's own rotation. */
  rotation: number;
  /** roundrect: corner radius = roundness × min(w, h), 0 < roundness <= 0.5. */
  roundness?: number;
  /** Drill diameter for tht / npth pads. */
  drill?: number;
}

export type FpGraphic =
  | { kind: 'line'; a: FpPoint; b: FpPoint; width: number }
  | { kind: 'circle'; center: FpPoint; radius: number; width: number; fill: boolean }
  /** Arc from `start` to `end` degrees, measured counter-clockwise from +x (on screen), drawn counter-clockwise. */
  | { kind: 'arc'; center: FpPoint; radius: number; start: number; end: number; width: number }
  | { kind: 'poly'; points: FpPoint[]; width: number; fill: boolean };

/**
 * Simplified 3D body for the board viewer (Phase 6). Heights are above the
 * board surface on the footprint's side.
 */
export type BodyPrimitive =
  | { kind: 'box'; center: FpPoint; size: { w: number; h: number }; z: number; height: number; color: string }
  /** Vertical cylinder (radial electrolytic, LED, TO-92 approximated as box+cylinder). */
  | { kind: 'cylinder'; center: FpPoint; radius: number; z: number; height: number; color: string }
  /** Horizontal cylinder along x (axial resistor/diode) whose axis sits at height z. */
  | { kind: 'axial'; center: FpPoint; radius: number; length: number; z: number; color: string };

/**
 * A 3D model reference as KiCad writes it in a footprint (`model`). The
 * transform is KiCad's own: millimetres and degrees in KiCad's 3D frame
 * (x right, y up = −footprint y, z out of the board on the footprint's side),
 * applied as translate(offset) · rotZ(−z) · rotY(−y) · rotX(−x) · scale to
 * the model's millimetre coordinates. See models3d.ts.
 */
export interface FootprintModel {
  /** As written, e.g. "${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step". */
  path: string;
  offset: [number, number, number];
  scale: [number, number, number];
  rotate: [number, number, number];
  /** Hidden in KiCad (not drawn). */
  hidden?: boolean;
  /** 0…1, when KiCad draws it translucent. */
  opacity?: number;
}

export interface FootprintDef {
  name: string;
  description: string;
  keywords: string[];
  pads: PadDef[];
  /** F.SilkS artwork (mirrored to B.SilkS when the footprint is on the back). */
  silk: FpGraphic[];
  /** Fabrication outline of the body (not printed). */
  fab: FpGraphic[];
  /** Courtyard rectangle: keep-out envelope used for overlap checks. */
  courtyard: { x: number; y: number; w: number; h: number };
  body: BodyPrimitive[];
  /** KiCad 3D models: drawn instead of `body` when the KiCad 3D library is installed. */
  models?: FootprintModel[];
  /** Where the reference designator text goes. */
  referenceAt: FpPoint;
  /** Provenance of the geometry. */
  source: string;
}
