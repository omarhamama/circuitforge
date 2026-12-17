'use client';
import type { ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import {
  buildBoardModel,
  buildPcbNetlist,
  computeRatsnest,
  copperIslands,
  footprintRegistryVersion,
  getFootprint,
  type BoardModel,
  type CopperIslands,
  type PcbNetlist,
  type Ratline,
} from '@circuitforge/pcb-engine';
import { derived } from '../editor/store';

export const resolveFootprint = getFootprint;

export interface BoardDerived {
  netlist: PcbNetlist;
  model: BoardModel;
  islands: CopperIslands;
  ratsnest: Ratline[];
}

const cache = new WeakMap<ProjectDocument, BoardDerived & { footprints: number }>();

/**
 * Board model, connectivity and ratsnest for a document version (memoized by
 * identity, and rebuilt when KiCad footprints the board uses finish loading).
 */
export function boardOf(doc: ProjectDocument): BoardDerived | null {
  if (!doc.pcb) return null;
  let d = cache.get(doc);
  if (!d || d.footprints !== footprintRegistryVersion()) {
    const netlist = buildPcbNetlist(doc, derived(doc).connectivity, library, resolveFootprint, doc.pcb.settings.logicSupplyNet);
    const model = buildBoardModel(doc.pcb, resolveFootprint, netlist.padNet);
    const islands = copperIslands(model);
    d = { netlist, model, islands, ratsnest: computeRatsnest(model, islands), footprints: footprintRegistryVersion() };
    cache.set(doc, d);
  }
  return d;
}

export const NM = 1_000_000;
export const fmtMm = (nm: number, digits = 2) => `${Number((nm / NM).toFixed(digits))} mm`;
