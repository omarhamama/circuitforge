import { z } from 'zod';

/**
 * PCB layout document (schema v3). All lengths are **nanometres** (1 mm =
 * 1 000 000 nm); angles are degrees, counter-clockwise as seen from the top
 * of the board, applied before flipping a footprint to the back side.
 * Nets are referenced by name and come from the schematic.
 */

export const NM_PER_MM = 1_000_000;
export const mm = (v: number) => Math.round(v * NM_PER_MM);

export const COPPER_LAYERS = ['F.Cu', 'B.Cu'] as const;
export const SILK_LAYERS = ['F.SilkS', 'B.SilkS'] as const;
export const PCB_LAYERS = ['F.Cu', 'B.Cu', 'F.SilkS', 'B.SilkS', 'F.Mask', 'B.Mask', 'Edge.Cuts'] as const;
export type CopperLayer = (typeof COPPER_LAYERS)[number];
export type SilkLayer = (typeof SILK_LAYERS)[number];
export type PcbLayer = (typeof PCB_LAYERS)[number];

const idSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_\-:.]+$/, 'Invalid id');
const length = z.number().finite();
const positive = z.number().finite().positive();
const pointSchema = z.object({ x: length, y: length });
/** Net name ('' = no net). Matches schematic net naming. */
const netName = z.string().max(48).regex(/^[A-Za-z0-9_+\-./]*$/, 'Invalid net name');

export const PcbFootprintSchema = z.object({
  id: idSchema,
  /** The schematic component this footprint realizes. */
  componentId: idSchema,
  reference: z.string().min(1).max(32),
  /** Footprint library name, e.g. "R_0805_2012Metric". */
  footprint: z.string().min(1).max(80),
  position: pointSchema,
  rotation: z.number().min(0).lt(360),
  side: z.enum(['front', 'back']),
  locked: z.boolean(),
});
export type PcbFootprint = z.infer<typeof PcbFootprintSchema>;

export const PcbTrackSchema = z.object({
  id: idSchema,
  layer: z.enum(COPPER_LAYERS),
  start: pointSchema,
  end: pointSchema,
  width: positive,
  net: netName,
});
export type PcbTrack = z.infer<typeof PcbTrackSchema>;

export const PcbViaSchema = z.object({
  id: idSchema,
  position: pointSchema,
  diameter: positive,
  drill: positive,
  net: netName,
});
export type PcbVia = z.infer<typeof PcbViaSchema>;

export const PcbTextSchema = z.object({
  id: idSchema,
  layer: z.enum(SILK_LAYERS),
  text: z.string().min(1).max(200),
  position: pointSchema,
  /** Character height. */
  size: positive,
  rotation: z.number().min(0).lt(360),
});
export type PcbText = z.infer<typeof PcbTextSchema>;

/** Mounting hole: a drilled hole, optionally plated with a copper ring. */
export const PcbHoleSchema = z.object({
  id: idSchema,
  position: pointSchema,
  drill: positive,
  plated: z.boolean(),
  /** Copper ring diameter for plated holes (>= drill). */
  padDiameter: positive,
  net: netName,
});
export type PcbHole = z.infer<typeof PcbHoleSchema>;

export const PcbZoneSchema = z.object({
  id: idSchema,
  layer: z.enum(COPPER_LAYERS),
  net: netName,
  outline: z.array(pointSchema).min(3).max(2000),
  /** Clearance from other nets' copper (overrides the board rule if larger). */
  clearance: positive,
  /** Thinnest filled feature kept. */
  minWidth: positive,
});
export type PcbZone = z.infer<typeof PcbZoneSchema>;

export const DesignRulesSchema = z.object({
  clearance: positive,
  trackWidth: positive,
  minTrackWidth: positive,
  viaDiameter: positive,
  viaDrill: positive,
  minViaDiameter: positive,
  minViaDrill: positive,
  minAnnularRing: positive,
  holeClearance: positive,
  edgeClearance: positive,
  silkClearance: positive,
});
export type DesignRules = z.infer<typeof DesignRulesSchema>;

export const PcbDocumentSchema = z.object({
  board: z.object({
    /** Closed outline (Edge.Cuts), counter-clockwise or clockwise. */
    outline: z.array(pointSchema).min(3).max(2000),
    thickness: positive,
    copperLayers: z.literal(2),
    /** Solder mask color (for rendering and 3D). */
    maskColor: z.enum(['green', 'red', 'blue', 'black', 'white', 'purple']),
  }),
  footprints: z.array(PcbFootprintSchema).max(5000),
  tracks: z.array(PcbTrackSchema).max(50_000),
  vias: z.array(PcbViaSchema).max(20_000),
  texts: z.array(PcbTextSchema).max(2000),
  holes: z.array(PcbHoleSchema).max(500),
  zones: z.array(PcbZoneSchema).max(200),
  rules: DesignRulesSchema,
  settings: z.object({
    grid: positive,
    /** Net that digital parts' hidden supply pins connect to. */
    logicSupplyNet: z.string().min(1).max(48),
  }),
});
export type PcbDocument = z.infer<typeof PcbDocumentSchema>;

/** Conservative 2-layer defaults (common low-cost fab capabilities). */
export function defaultDesignRules(): DesignRules {
  return {
    clearance: mm(0.2),
    trackWidth: mm(0.25),
    minTrackWidth: mm(0.15),
    viaDiameter: mm(0.8),
    viaDrill: mm(0.4),
    minViaDiameter: mm(0.5),
    minViaDrill: mm(0.3),
    minAnnularRing: mm(0.13),
    holeClearance: mm(0.25),
    edgeClearance: mm(0.3),
    silkClearance: mm(0.1),
  };
}

export function rectangleOutline(width: number, height: number, origin = { x: 0, y: 0 }) {
  return [
    { x: origin.x, y: origin.y },
    { x: origin.x + width, y: origin.y },
    { x: origin.x + width, y: origin.y + height },
    { x: origin.x, y: origin.y + height },
  ];
}

export function createPcbDocument(width = mm(50), height = mm(40)): PcbDocument {
  return {
    board: { outline: rectangleOutline(width, height), thickness: mm(1.6), copperLayers: 2, maskColor: 'green' },
    footprints: [],
    tracks: [],
    vias: [],
    texts: [],
    holes: [],
    zones: [],
    rules: defaultDesignRules(),
    settings: { grid: mm(0.5), logicSupplyNet: 'VCC' },
  };
}
