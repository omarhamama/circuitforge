import type { ComponentInstance, ProjectDocument } from '@circuitforge/core-model';
import type { ComponentDefinition, ComponentLibrary, SupplyTie } from '@circuitforge/component-library';
import type { Connectivity } from '@circuitforge/schematic-engine';
import type { FootprintDef } from './footprint-types';

/**
 * Board netlist derived from the schematic: which net every footprint pad
 * belongs to. Uses each part's pin→pad map, hidden supply pads, ties for
 * unconnected inactive inputs, and logic HIGH/LOW net ties.
 */

export type FootprintResolver = (name: string) => FootprintDef | undefined;

export interface PlannedFootprint {
  componentId: string;
  reference: string;
  footprint: string;
}

export interface PcbNetlist {
  /** Net of a pad ('' = not connected). */
  padNet(componentId: string, pad: string): string;
  /** Footprints the schematic asks for, keyed by component id. */
  planned: Map<string, PlannedFootprint>;
  /** Components whose footprint name is not in the library. */
  missing: { componentId: string; reference: string; footprint: string }[];
  /** All net names that have at least one pad. */
  nets: string[];
}

/** A footprint name without its library prefix ("Resistor_SMD:R_0805_2012Metric" → "R_0805_2012Metric"). */
export const footprintBaseName = (name: string): string => name.slice(name.indexOf(':') + 1);

/**
 * The pin→pad map and supply pads a part uses with a footprint: its own entry
 * for that name, else the entry for the same package without a library
 * prefix (KiCad's "Package_TO_SOT_SMD:SOT-23" is the SOT-23 the part knows).
 */
export function footprintMapping(def: ComponentDefinition, name: string): { pinMap: Record<string, string>; supplyPads: Record<string, SupplyTie> } {
  const f = def.footprint;
  const base = footprintBaseName(name);
  return { pinMap: f?.pinMap?.[name] ?? f?.pinMap?.[base] ?? {}, supplyPads: f?.supplyPads?.[name] ?? f?.supplyPads?.[base] ?? {} };
}

/** Parts whose pin numbers mean the same in every package: any footprint whose numbered pads are exactly their pins fits. */
/** Imported parts follow KiCad's convention: pin numbers are pad numbers. */
const GENERIC_CATEGORIES = new Set(['passive', 'sources', 'control', 'connectors', 'imported']);

/**
 * Whether a part can use a footprint from outside its own list (the KiCad
 * library). Generic parts (resistors, capacitors, connectors, switches,
 * sources) take any footprint whose numbered pads are exactly their pin
 * numbers. Parts whose pinout depends on the package (diodes, transistors,
 * ICs, …) only take a package they already have a pinout for, so a wrong
 * pinout can't slip through.
 */
export function canUseFootprint(def: ComponentDefinition, name: string, padNumbers: string[]): boolean {
  const f = def.footprint;
  if (!f) return false;
  const pads = new Set(padNumbers.filter(Boolean));
  // Its own packages, and any it has a pin map for (a KiCad package it knows the pinout of).
  const known = [f.default, ...f.alternatives, ...Object.keys(f.pinMap ?? {})];
  if (known.includes(name) || known.includes(footprintBaseName(name))) {
    const { pinMap, supplyPads } = footprintMapping(def, known.includes(name) ? name : footprintBaseName(name));
    return def.pins.every((p) => pads.has(pinMap[p.number] ?? p.number)) && Object.keys(supplyPads).every((p) => pads.has(p));
  }
  const mapped = Object.keys(f.pinMap ?? {}).length > 0 || Object.keys(f.supplyPads ?? {}).length > 0;
  if (mapped || !GENERIC_CATEGORIES.has(def.category)) return false;
  const pins = new Set(def.pins.map((p) => p.number));
  return pins.size === pads.size && [...pins].every((p) => pads.has(p));
}

/** The footprint a schematic part gets on the board, or null when it stays off the board. */
export function effectiveFootprint(component: ComponentInstance, def: ComponentDefinition | undefined): string | null {
  if (!def?.footprint) return null;
  const chosen = component.properties.footprint;
  if (chosen && chosen.length > 0) return chosen;
  // Optional footprints (ideal sources): only when the part asks for one.
  return def.footprint.optional ? null : def.footprint.default;
}

export function buildPcbNetlist(
  doc: ProjectDocument,
  connectivity: Connectivity,
  library: ComponentLibrary,
  resolve: FootprintResolver,
  supplyNet: string,
): PcbNetlist {
  const supplyName = (tie: SupplyTie) => (tie === 'GND' ? 'GND' : supplyNet);

  // Logic HIGH/LOW parts have no footprint: their net becomes the supply net on the board.
  const renamed = new Map<string, string>();
  for (const sheet of doc.schematic.sheets) {
    for (const c of sheet.components) {
      const def = library.get(c.type);
      if (!def?.pcbTie) continue;
      for (const pin of c.pins) {
        const netId = connectivity.pinNet.get(pin.id);
        if (netId) renamed.set(netId, supplyName(def.pcbTie));
      }
    }
  }
  const netNameOf = (netId: string | undefined): string => {
    if (!netId) return '';
    return renamed.get(netId) ?? connectivity.netById.get(netId)?.name ?? '';
  };

  const padNets = new Map<string, string>();
  const planned = new Map<string, PlannedFootprint>();
  const missing: PcbNetlist['missing'] = [];
  for (const sheet of doc.schematic.sheets) {
    for (const c of sheet.components) {
      const def = library.get(c.type);
      const name = effectiveFootprint(c, def);
      if (!def || !name) continue;
      const fdef = resolve(name);
      if (!fdef) {
        missing.push({ componentId: c.id, reference: c.reference, footprint: name });
        continue;
      }
      planned.set(c.id, { componentId: c.id, reference: c.reference, footprint: name });
      const { pinMap, supplyPads: supply } = footprintMapping(def, name);
      const padToPin = new Map(Object.entries(pinMap).map(([pin, pad]) => [pad, pin]));
      for (const pad of fdef.pads) {
        if (!pad.number) continue;
        let pinNumber = padToPin.get(pad.number);
        if (pinNumber === undefined && !(pad.number in pinMap) && def.pins.some((p) => p.number === pad.number)) pinNumber = pad.number;
        let net = '';
        if (pinNumber !== undefined) {
          const pin = c.pins.find((p) => p.number === pinNumber);
          const netId = pin ? connectivity.pinNet.get(pin.id) : undefined;
          const schematicNet = netId ? connectivity.netById.get(netId) : undefined;
          const unconnected = schematicNet && schematicNet.pins.length === 1 && schematicNet.wireIds.length === 0 && schematicNet.labelIds.length === 0;
          const tie = def.footprint?.unconnectedTies?.[pinNumber];
          net = unconnected && tie ? supplyName(tie) : netNameOf(netId);
        } else if (supply[pad.number]) {
          net = supplyName(supply[pad.number]!);
        }
        padNets.set(`${c.id}|${pad.number}`, net);
      }
    }
  }
  return {
    padNet: (componentId, pad) => padNets.get(`${componentId}|${pad}`) ?? '',
    planned,
    missing,
    nets: [...new Set([...padNets.values()].filter(Boolean))].sort(),
  };
}

/** Why a schematic part has no footprint on the board. */
export type OffBoardReason =
  /** A simulation source/clock: it gets an input connector only when the part chooses one. */
  | 'optional'
  /** The library has no physical package for it (ideal indicators, the Arduino board, …). */
  | 'no-footprint'
  /** Its footprint name isn't in the footprint library. */
  | 'unknown-footprint'
  /** An imported part whose symbol names no footprint: one has to be picked. */
  | 'choose-footprint'
  /** It has a footprint, but the board hasn't been updated from the schematic since it was added. */
  | 'not-synced';

export interface OffBoardPart {
  componentId: string;
  reference: string;
  type: string;
  reason: OffBoardReason;
  footprint: string | null;
}

/** Schematic parts (not ground/power symbols or logic HIGH/LOW ties) that have no footprint on the board. */
export function partsOffBoard(doc: ProjectDocument, library: ComponentLibrary, resolve: FootprintResolver): OffBoardPart[] {
  const placed = new Set((doc.pcb?.footprints ?? []).map((f) => f.componentId));
  const out: OffBoardPart[] = [];
  for (const sheet of doc.schematic.sheets) {
    for (const c of sheet.components) {
      const def = library.get(c.type);
      if (!def || def.kind !== 'device' || def.pcbTie || placed.has(c.id)) continue;
      const footprint = effectiveFootprint(c, def);
      const reason: OffBoardReason = footprint
        ? resolve(footprint)
          ? 'not-synced'
          : 'unknown-footprint'
        : def.category === 'imported'
          ? 'choose-footprint'
          : def.footprint?.optional
            ? 'optional'
            : 'no-footprint';
      out.push({ componentId: c.id, reference: c.reference, type: c.type, reason, footprint: footprint ?? def.footprint?.default ?? null });
    }
  }
  return out;
}

/** KiCad footprint filters ("SOIC*3.9x4.9mm*"): * and ? wildcards, case-insensitive, on the name without its library unless the filter names one. */
export function matchesFootprintFilters(filters: string[] | undefined, footprint: string): boolean {
  if (!filters?.length) return true;
  const base = footprint.slice(footprint.indexOf(':') + 1);
  return filters.some((f) => {
    const re = new RegExp(`^${f.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
    return re.test(f.includes(':') ? footprint : base);
  });
}
