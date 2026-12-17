import { z } from 'zod';

/**
 * Parts and footprints imported into a project (KiCad .kicad_mod footprints
 * and .kicad_sym symbols the user brings). They travel with the document, so
 * a project stays self-contained. Everything here is user input: shapes,
 * counts and numbers are bounded and validated like the rest of the document.
 */

export const PROJECT_LIBRARY_LIMITS = {
  footprints: 200,
  symbols: 200,
  pads: 2000,
  graphics: 5000,
  pins: 2000,
  primitives: 8000,
} as const;

/** Footprint coordinates are integer nanometres (±1 m). */
const nm = z.number().int().min(-1_000_000_000).max(1_000_000_000);
const length = z.number().int().min(0).max(1_000_000_000);
const FpPoint = z.object({ x: nm, y: nm });
const text = (max: number) => z.string().max(max);

const PadSchema = z.object({
  number: text(32),
  kind: z.enum(['smd', 'tht', 'npth']),
  shape: z.enum(['rect', 'roundrect', 'circle', 'oval']),
  at: FpPoint,
  size: z.object({ w: length.min(1), h: length.min(1) }),
  rotation: z.number().min(-360).max(360),
  roundness: z.number().gt(0).max(0.5).optional(),
  drill: length.min(1).optional(),
});

const GraphicSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('line'), a: FpPoint, b: FpPoint, width: length }),
  z.object({ kind: z.literal('circle'), center: FpPoint, radius: length, width: length, fill: z.boolean() }),
  z.object({ kind: z.literal('arc'), center: FpPoint, radius: length, start: z.number().min(-720).max(720), end: z.number().min(-720).max(720), width: length }),
  z.object({ kind: z.literal('poly'), points: z.array(FpPoint).min(2).max(2000), width: length, fill: z.boolean() }),
]);

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const BodySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('box'), center: FpPoint, size: z.object({ w: length, h: length }), z: nm, height: length, color }),
  z.object({ kind: z.literal('cylinder'), center: FpPoint, radius: length, z: nm, height: length, color }),
  z.object({ kind: z.literal('axial'), center: FpPoint, radius: length, length, z: nm, color }),
]);

/** Imported footprints are named "Imported:<name>" (never a built-in or KiCad-library name). */
export const IMPORTED_FOOTPRINT_PREFIX = 'Imported:';

export const StoredFootprintSchema = z.object({
  name: z.string().regex(/^Imported:[A-Za-z0-9_.+\-,()\[\] ]{1,120}$/, 'Invalid imported footprint name'),
  description: text(400),
  keywords: z.array(text(40)).max(24),
  pads: z.array(PadSchema).min(1).max(PROJECT_LIBRARY_LIMITS.pads),
  silk: z.array(GraphicSchema).max(PROJECT_LIBRARY_LIMITS.graphics),
  fab: z.array(GraphicSchema).max(PROJECT_LIBRARY_LIMITS.graphics),
  courtyard: z.object({ x: nm, y: nm, w: length, h: length }),
  body: z.array(BodySchema).max(20),
  referenceAt: FpPoint,
  source: text(2000),
});
export type StoredFootprint = z.infer<typeof StoredFootprintSchema>;

/** Symbol coordinates are schematic units (10 = one grid step). */
const unit = z.number().min(-100_000).max(100_000);
const fill = z.enum(['none', 'stroke', 'body']).optional();
const SymbolPrimitiveSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('polyline'), points: z.array(z.tuple([unit, unit])).min(2).max(1000), closed: z.boolean().optional(), fill, width: z.number().min(0).max(50).optional() }),
  z.object({ type: z.literal('rect'), x: unit, y: unit, w: unit, h: unit, fill }),
  z.object({ type: z.literal('circle'), cx: unit, cy: unit, r: z.number().min(0).max(100_000), fill }),
  z.object({ type: z.literal('arc'), cx: unit, cy: unit, r: z.number().min(0).max(100_000), start: z.number().min(-720).max(720), end: z.number().min(-720).max(720) }),
  z.object({ type: z.literal('text'), x: unit, y: unit, text: text(120), size: z.number().min(1).max(200), align: z.enum(['left', 'center', 'right']).optional() }),
]);

const ImportedPinSchema = z.object({
  number: z.string().min(1).max(16).regex(/^[A-Za-z0-9_+\-.]+$/, 'Invalid pin number'),
  name: text(40),
  position: z.object({ x: unit, y: unit }),
  toward: z.enum(['left', 'right', 'up', 'down']),
  length: z.number().min(0).max(1000),
  electrical: z.enum(['passive', 'input', 'output', 'bidirectional', 'power_in', 'power_out']),
  showName: z.boolean().optional(),
});

/** An imported symbol becomes a part of type `id` ("imported:<name>:<content hash>"). It has no simulation model. */
export const StoredSymbolSchema = z.object({
  id: z.string().regex(/^imported:[A-Za-z0-9_.-]{1,40}:[0-9a-f]{8}$/, 'Invalid imported part id'),
  name: z.string().min(1).max(120),
  description: text(400),
  keywords: z.array(text(40)).max(24),
  referencePrefix: z.string().regex(/^[A-Z]{1,4}$/, 'Invalid reference prefix'),
  pins: z.array(ImportedPinSchema).min(1).max(PROJECT_LIBRARY_LIMITS.pins),
  primitives: z.array(SymbolPrimitiveSchema).max(PROJECT_LIBRARY_LIMITS.primitives),
  referencePosition: z.object({ x: unit, y: unit }),
  valuePosition: z.object({ x: unit, y: unit }),
  /** Footprint named by the symbol ("Imported:…" or a KiCad library name), or null. */
  footprint: z.string().max(200).nullable(),
  /** KiCad's footprint filters ("SOIC*3.9x4.9mm*"): which footprints the symbol is meant for. */
  footprintFilters: z.array(z.string().min(1).max(80).regex(/^[^\s]+$/)).max(16).optional(),
  datasheet: z.string().max(500).regex(/^https?:\/\//).nullable(),
  source: text(1000),
});
export type StoredSymbol = z.infer<typeof StoredSymbolSchema>;

export const ProjectLibrarySchema = z.object({
  footprints: z.array(StoredFootprintSchema).max(PROJECT_LIBRARY_LIMITS.footprints),
  symbols: z.array(StoredSymbolSchema).max(PROJECT_LIBRARY_LIMITS.symbols),
});
export type ProjectLibrary = z.infer<typeof ProjectLibrarySchema>;

export const emptyProjectLibrary = (): ProjectLibrary => ({ footprints: [], symbols: [] });
