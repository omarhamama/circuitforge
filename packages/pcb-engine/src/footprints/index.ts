/**
 * CircuitForge footprint library: parametric, generated footprints with
 * nominal IPC-7351-style land patterns. Lengths are integer nanometres.
 *
 * Conventions (all footprints):
 * - Origin at the body/package centre (TO-92: centre pad = centre of the round
 *   body; DIP and pin headers: package centre, NOT pad 1).
 * - Two-terminal parts: pad 1 at -x, pad 2 at +x. Diodes/LEDs: pad 1 = cathode.
 *   Electrolytic: pad 1 = +.
 * - Dual-row ICs (SOIC, VSSOP, DIP, SOT-23-5): pin 1 top-left, numbering
 *   counter-clockwise viewed from the top.
 * - Courtyard `{x, y, w, h}`: (x, y) is the top-left (min) corner.
 */
import type { FootprintDef } from '../footprint-types';
import { SMD_FOOTPRINTS } from './smd';
import { THT_FOOTPRINTS } from './tht';
import { ANALOG_IC_FOOTPRINTS } from './analog-ics';
import { DEVICE_FOOTPRINTS } from './devices';
import { LOGIC_IC_FOOTPRINTS } from './logic-ics';
import { attachKicadModel } from './kicad-models';

export { FOOTPRINT_SOURCE } from './build';
export { KICAD_TWINS } from './kicad-models';

export const FOOTPRINTS: FootprintDef[] = [...SMD_FOOTPRINTS, ...THT_FOOTPRINTS, ...ANALOG_IC_FOOTPRINTS, ...DEVICE_FOOTPRINTS, ...LOGIC_IC_FOOTPRINTS];
for (const f of FOOTPRINTS) attachKicadModel(f);

export const FOOTPRINT_NAMES: string[] = FOOTPRINTS.map((f) => f.name);

const BY_NAME = new Map(FOOTPRINTS.map((f) => [f.name, f] as const));

/** Footprints loaded at run time (the converted KiCad library), keyed by "Library:Name". */
const LOADED = new Map<string, FootprintDef>();
let loadedVersion = 0;

export function getFootprint(name: string): FootprintDef | undefined {
  return BY_NAME.get(name) ?? LOADED.get(name);
}

/**
 * Adds footprints from outside the built-in library. Built-in names can't be
 * replaced. Footprints imported into a project ("Imported:…") are replaced by
 * the open project's own version of the name.
 */
export function registerFootprints(defs: FootprintDef[]): void {
  let changed = false;
  for (const def of defs) {
    if (BY_NAME.has(def.name)) continue;
    const known = LOADED.get(def.name);
    if (known && (known === def || !def.name.startsWith('Imported:'))) continue;
    LOADED.set(def.name, def);
    changed = true;
  }
  if (changed) loadedVersion++;
}

/** Changes whenever registerFootprints adds something (for caches keyed by document). */
export const footprintRegistryVersion = () => loadedVersion;
