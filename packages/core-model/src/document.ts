import { z } from 'zod';
import { FIRMWARE_LIMITS, FirmwareProjectSchema } from './firmware';
import { PcbDocumentSchema } from './pcb';
import { ProjectLibrarySchema } from './library';

/**
 * CircuitForge project document, schema version 4 (v2 added digital simulation settings,
 * v3 the PCB layout, v4 microcontroller firmware).
 *
 * Coordinates are schematic units (integers by convention; default grid 10).
 * The y axis points down (screen convention). Rotation is clockwise on screen.
 */

export const CURRENT_SCHEMA_VERSION = 6 as const;
export const DOCUMENT_FORMAT = 'circuitforge.project' as const;

export const LIMITS = {
  sheets: 64,
  componentsPerSheet: 5000,
  wiresPerSheet: 20000,
  labelsPerSheet: 5000,
  textsPerSheet: 2000,
  probesPerSheet: 64,
  maxDocumentBytes: 5 * 1024 * 1024,
} as const;

const idSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_\-:.]+$/, 'Invalid id');

export const PointSchema = z.object({
  x: z.number(),
  y: z.number(),
});
export type Point = z.infer<typeof PointSchema>;

export const RotationSchema = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
export type Rotation = z.infer<typeof RotationSchema>;

export const PinInstanceSchema = z.object({
  id: idSchema,
  number: z.string().min(1).max(16),
  name: z.string().max(32),
  /** World-space connection point, derived from definition + transform. */
  position: PointSchema,
});
export type PinInstance = z.infer<typeof PinInstanceSchema>;

export const ReferenceSchema = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'Reference must start with a letter and contain only letters, digits and _');

export const ComponentInstanceSchema = z.object({
  id: idSchema,
  reference: ReferenceSchema,
  /** Component definition id in the library, e.g. "resistor". */
  type: z.string().min(1).max(64),
  /** Display copy of the primary parameter ("1k"). Kept in sync by the engine. */
  value: z.string().max(64),
  position: PointSchema,
  rotation: RotationSchema,
  mirror: z.boolean(),
  /** All parameter values by key, as entered ("4.7k", "red"). */
  properties: z.record(z.string().max(64), z.string().max(256)),
  pins: z.array(PinInstanceSchema).max(512),
});
export type ComponentInstance = z.infer<typeof ComponentInstanceSchema>;

/** A single orthogonal wire segment. Polylines are stored as several segments. */
export const WireSchema = z.object({
  id: idSchema,
  start: PointSchema,
  end: PointSchema,
});
export type Wire = z.infer<typeof WireSchema>;

export const JunctionSchema = z.object({
  id: idSchema,
  position: PointSchema,
});
export type Junction = z.infer<typeof JunctionSchema>;

export const NetNameSchema = z
  .string()
  .min(1)
  .max(48)
  .regex(/^[A-Za-z0-9_+\-./]+$/, 'Net names may contain letters, digits and _ + - . /');

export const NetLabelSchema = z.object({
  id: idSchema,
  name: NetNameSchema,
  position: PointSchema,
  rotation: RotationSchema,
  /** local: joins same-named labels on this sheet; global: on all sheets. */
  scope: z.enum(['local', 'global']),
});
export type NetLabel = z.infer<typeof NetLabelSchema>;

export const TextNoteSchema = z.object({
  id: idSchema,
  text: z.string().max(2000),
  position: PointSchema,
  rotation: RotationSchema,
  fontSize: z.number().min(4).max(200),
});
export type TextNote = z.infer<typeof TextNoteSchema>;

export const ProbeSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(32),
  /**
   * voltage: measures the voltage of the net at `position` relative to ground.
   * current: `position` must be on a component pin; measures the current
   * flowing from the net into that pin.
   */
  kind: z.enum(['voltage', 'current']),
  position: PointSchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
export type Probe = z.infer<typeof ProbeSchema>;

export const SheetSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(64),
  components: z.array(ComponentInstanceSchema).max(LIMITS.componentsPerSheet),
  wires: z.array(WireSchema).max(LIMITS.wiresPerSheet),
  junctions: z.array(JunctionSchema).max(LIMITS.wiresPerSheet),
  labels: z.array(NetLabelSchema).max(LIMITS.labelsPerSheet),
  texts: z.array(TextNoteSchema).max(LIMITS.textsPerSheet),
  probes: z.array(ProbeSchema).max(LIMITS.probesPerSheet),
});
export type Sheet = z.infer<typeof SheetSchema>;

/** Analysis settings are stored as entered (engineering strings) and parsed when netlisting. */
export const SimulationConfigSchema = z.object({
  activeAnalysis: z.enum(['op', 'dc', 'tran', 'digital']),
  dc: z.object({
    /** Reference of the swept source component, e.g. "V1". */
    source: z.string().max(32),
    start: z.string().max(32),
    stop: z.string().max(32),
    step: z.string().max(32),
  }),
  tran: z.object({
    tstop: z.string().max(32),
    tstep: z.string().max(32),
    tstart: z.string().max(32),
    /** Use initial conditions (skip the initial operating point). */
    uic: z.boolean(),
  }),
  /** Logic simulation and the digital-to-analog interface model. */
  digital: z.object({
    /** Length of a batch logic simulation. */
    stopTime: z.string().max(32),
    /** Live mode speed: simulated seconds per real second. */
    liveSpeed: z.string().max(32),
    /** Logic-high output voltage of bridged digital outputs (VOL = 0 V). */
    vdd: z.string().max(32),
    /** Output resistance of bridged digital outputs. */
    outputResistance: z.string().max(32),
    /** Rise/fall time of bridged digital outputs in transient analysis. */
    edgeTime: z.string().max(32),
  }),
});
export type SimulationConfig = z.infer<typeof SimulationConfigSchema>;

export const DocumentMetaSchema = z.object({
  name: z.string().max(120),
  description: z.string().max(2000),
});

export const ProjectDocumentSchema = z.object({
  format: z.literal(DOCUMENT_FORMAT),
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  meta: DocumentMetaSchema,
  settings: z.object({
    gridSize: z.number().int().min(1).max(100),
  }),
  schematic: z.object({
    sheets: z.array(SheetSchema).min(1).max(LIMITS.sheets),
    activeSheetId: idSchema,
  }),
  simulation: SimulationConfigSchema,
  /** PCB layout; null until a board is created. */
  pcb: PcbDocumentSchema.nullable(),
  /** Firmware sources, one project per microcontroller part. */
  firmware: z.array(FirmwareProjectSchema).max(FIRMWARE_LIMITS.projects),
  /** Footprints and parts imported into this project (KiCad files). */
  library: ProjectLibrarySchema,
});
export type ProjectDocument = z.infer<typeof ProjectDocumentSchema>;

export type AnalysisKind = SimulationConfig['activeAnalysis'];

/**
 * Whether an edit changed the circuit: anything but the board layout. Edits
 * share unchanged parts of the document (immutable updates), so this compares
 * top-level parts by identity.
 */
export function circuitChanged(prev: ProjectDocument, next: ProjectDocument): boolean {
  return (Object.keys(next) as (keyof ProjectDocument)[]).some((key) => key !== 'pcb' && next[key] !== prev[key]);
}
