import {
  CURRENT_SCHEMA_VERSION,
  DOCUMENT_FORMAT,
  LIMITS,
  ProjectDocumentSchema,
  type ProjectDocument,
} from './document';
import { defaultDigitalConfig } from './factory';
import { firmwareIssues } from './firmware';

/**
 * Document migrations. Each step upgrades exactly one schema version. Inputs
 * are untrusted: every step treats its input as unknown JSON and the final
 * result is validated with zod.
 *
 * v0 is the pre-release draft format, in which wires were polylines
 * (`{ id, points: Point[] }`) and simulation/settings were absent.
 * v1 → v2 added `simulation.digital` (logic simulation and D→A interface settings).
 * v2 → v3 made `pcb` a PCB layout document (it was always null before).
 * v3 → v4 added `firmware` (microcontroller sources; none existed before).
 * v4 → v5 added `library` (imported footprints and parts; none existed before).
 * v5 → v6 pins the footprint of LEDs already on a board: LEDs now default to
 *   a 5 mm through-hole footprint, and an existing board keeps the one it has.
 *
 * Migrations are frozen in time: each one writes the shape of *its* target
 * version, never the current defaults.
 */

type Json = Record<string, unknown>;
type Migration = (doc: Json) => Json;

const MIGRATIONS: Record<number, Migration> = {
  0: migrateV0toV1,
  1: migrateV1toV2,
  2: migrateV2toV3,
  3: migrateV3toV4,
  4: migrateV4toV5,
  5: migrateV5toV6,
};

export class DocumentMigrationError extends Error {
  constructor(
    message: string,
    readonly issues: string[] = [],
  ) {
    super(message);
    this.name = 'DocumentMigrationError';
  }
}

export function migrateDocument(input: unknown): ProjectDocument {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new DocumentMigrationError('Project document must be a JSON object');
  }
  let doc = input as Json;
  const format = doc.format;
  if (format !== undefined && format !== DOCUMENT_FORMAT) {
    throw new DocumentMigrationError(`Unsupported document format "${String(format)}"`);
  }
  const declared = doc.schemaVersion;
  if (typeof declared !== 'number' || !Number.isInteger(declared) || declared < 0) {
    throw new DocumentMigrationError('Missing or invalid schemaVersion');
  }
  let version: number = declared;
  if (version > CURRENT_SCHEMA_VERSION) {
    throw new DocumentMigrationError(
      `Document schema version ${version} is newer than this CircuitForge build supports (${CURRENT_SCHEMA_VERSION})`,
    );
  }
  while (version < CURRENT_SCHEMA_VERSION) {
    const step = MIGRATIONS[version];
    if (!step) throw new DocumentMigrationError(`No migration from schema version ${version}`);
    doc = step(doc);
    version = doc.schemaVersion as number;
  }
  const parsed = ProjectDocumentSchema.safeParse(doc);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new DocumentMigrationError('Project document failed validation', issues);
  }
  const integrity = checkDocumentIntegrity(parsed.data);
  if (integrity.length > 0) throw new DocumentMigrationError('Project document is inconsistent', integrity);
  return parsed.data;
}

/** Structural invariants zod cannot express: unique ids and valid cross references. */
export function checkDocumentIntegrity(doc: ProjectDocument): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();
  const claim = (id: string, where: string) => {
    if (seen.has(id)) issues.push(`Duplicate id "${id}" (${where})`);
    seen.add(id);
  };
  for (const sheet of doc.schematic.sheets) {
    claim(sheet.id, 'sheet');
    for (const c of sheet.components) {
      claim(c.id, `component ${c.reference}`);
      for (const p of c.pins) claim(p.id, `pin ${c.reference}.${p.number}`);
    }
    for (const w of sheet.wires) claim(w.id, 'wire');
    for (const j of sheet.junctions) claim(j.id, 'junction');
    for (const l of sheet.labels) claim(l.id, `label ${l.name}`);
    for (const t of sheet.texts) claim(t.id, 'text');
    for (const p of sheet.probes) claim(p.id, `probe ${p.name}`);
  }
  if (doc.pcb) {
    const linked = new Set<string>();
    for (const f of doc.pcb.footprints) {
      claim(f.id, `footprint ${f.reference}`);
      if (linked.has(f.componentId)) issues.push(`Component ${f.reference} has more than one footprint`);
      linked.add(f.componentId);
    }
    for (const t of doc.pcb.tracks) claim(t.id, 'track');
    for (const v of doc.pcb.vias) claim(v.id, 'via');
    for (const t of doc.pcb.texts) claim(t.id, 'board text');
    for (const h of doc.pcb.holes) claim(h.id, 'mounting hole');
    for (const z of doc.pcb.zones) claim(z.id, 'zone');
    for (const v of doc.pcb.vias) if (v.drill >= v.diameter) issues.push('A via drill is not smaller than its diameter');
  }
  const firmwareFor = new Set<string>();
  for (const fw of doc.firmware) {
    if (firmwareFor.has(fw.componentId)) issues.push(`Two firmware projects target component ${fw.componentId}`);
    firmwareFor.add(fw.componentId);
    issues.push(...firmwareIssues(fw));
  }
  if (!doc.schematic.sheets.some((s) => s.id === doc.schematic.activeSheetId)) {
    issues.push(`activeSheetId "${doc.schematic.activeSheetId}" does not match any sheet`);
  }
  return issues.slice(0, 50);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function migrateV0toV1(doc: Json): Json {
  const sheets = asArray(doc.sheets).slice(0, LIMITS.sheets).map((raw, index) => {
    const sheet = (raw ?? {}) as Json;
    const wires: Json[] = [];
    for (const rawWire of asArray(sheet.wires)) {
      const wire = (rawWire ?? {}) as Json;
      const points = asArray(wire.points) as Json[];
      for (let i = 0; i + 1 < points.length; i++) {
        wires.push({ id: `${String(wire.id)}_s${i}`, start: points[i], end: points[i + 1] });
      }
    }
    return {
      id: sheet.id ?? `sheet_${index + 1}`,
      name: sheet.name ?? `Sheet ${index + 1}`,
      components: asArray(sheet.components),
      wires,
      junctions: asArray(sheet.junctions),
      labels: asArray(sheet.labels),
      texts: asArray(sheet.texts),
      probes: [],
    };
  });
  const firstSheet = sheets[0] as Json | undefined;
  return {
    format: DOCUMENT_FORMAT,
    schemaVersion: 1,
    meta: { name: typeof doc.name === 'string' ? doc.name : 'Imported project', description: '' },
    settings: { gridSize: typeof doc.gridSize === 'number' ? doc.gridSize : 10 },
    schematic: { sheets, activeSheetId: firstSheet?.id ?? 'sheet_1' },
    simulation: {
      activeAnalysis: 'op',
      dc: { source: '', start: '0', stop: '5', step: '0.05' },
      tran: { tstop: '5m', tstep: '10u', tstart: '0', uic: false },
    },
    pcb: null,
  };
}

function migrateV1toV2(doc: Json): Json {
  const simulation = (doc.simulation ?? {}) as Json;
  return {
    ...doc,
    schemaVersion: 2,
    simulation: { ...simulation, digital: defaultDigitalConfig() },
  };
}

function migrateV2toV3(doc: Json): Json {
  // v2 had no PCB support, so `pcb` can only have been null.
  return { ...doc, schemaVersion: 3, pcb: null };
}

function migrateV3toV4(doc: Json): Json {
  return { ...doc, schemaVersion: 4, firmware: [] };
}

function migrateV4toV5(doc: Json): Json {
  return { ...doc, schemaVersion: 5, library: { footprints: [], symbols: [] } };
}

/** An LED that relied on the old default (0805) and is on the board keeps the footprint it was placed with. */
function migrateV5toV6(doc: Json): Json {
  const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
  const onBoard = new Map<string, string>();
  const pcb = doc.pcb;
  if (isObject(pcb) && Array.isArray(pcb.footprints)) {
    for (const f of pcb.footprints) if (isObject(f) && typeof f.componentId === 'string' && typeof f.footprint === 'string') onBoard.set(f.componentId, f.footprint);
  }
  const schematic = doc.schematic;
  if (onBoard.size === 0 || !isObject(schematic) || !Array.isArray(schematic.sheets)) return { ...doc, schemaVersion: 6 };
  const sheets = schematic.sheets.map((sheet) => {
    if (!isObject(sheet) || !Array.isArray(sheet.components)) return sheet;
    const components = sheet.components.map((c) => {
      if (!isObject(c) || c.type !== 'led' || typeof c.id !== 'string' || !onBoard.has(c.id)) return c;
      const properties = isObject(c.properties) ? c.properties : {};
      if (typeof properties.footprint === 'string' && properties.footprint.length > 0) return c;
      return { ...c, properties: { ...properties, footprint: onBoard.get(c.id) } };
    });
    return { ...sheet, components };
  });
  return { ...doc, schemaVersion: 6, schematic: { ...schematic, sheets } };
}
