import type { ComponentInstance, PcbFootprint, ProjectDocument } from '@circuitforge/core-model';
import { LED_MODELS } from '@circuitforge/component-library';
import type { SimulationResultView } from '@circuitforge/schematic-engine';
import type { EditorState, SimState } from '../store';
import { resultView, pointValue } from './results';

/**
 * LEDs light up from the simulated current through them, the same way in the
 * schematic, on the board and in 3D. Nothing is lit without a result that still
 * describes the circuit.
 */

/** Forward current from which an LED is drawn lit (0.5 mA); it is at full brightness from about 10 mA. */
export const LED_LIT_CURRENT = 5e-4;

export interface LedResults {
  view: SimulationResultView;
  /** The point of a sweep or transient shown (null = the last). */
  cursor: Pick<SimState, 'cursorIndex'>;
}

/**
 * The analog result LEDs follow: during a live logic run, the operating point
 * solved for the current logic levels; otherwise the last analog simulation,
 * unless the circuit changed since.
 */
export function ledResults(state: Pick<EditorState, 'sim' | 'logic'>): LedResults | null {
  const logic = state.logic;
  const live = logic.phase === 'live' && !logic.stale && !!logic.values && !!logic.build && !!logic.analog?.payload;
  const liveView = live ? resultView(logic.analog!) : null;
  if (liveView) return { view: liveView, cursor: { cursorIndex: null } };
  if (state.sim.stale) return null;
  const view = resultView(state.sim);
  return view ? { view, cursor: state.sim } : null;
}

export interface LedGlow {
  color: string;
  /** 0.35 at the threshold, up to 1. */
  intensity: number;
  /** Simulated forward current, A. */
  current: number;
}

/** How an LED glows for a result; null when it is dark, has no result, or isn't an LED. */
export function ledGlow(c: ComponentInstance, results: LedResults | null): LedGlow | null {
  if (!results || c.type !== 'led') return null;
  const current = pointValue(results.view.pinCurrent(c.id, '1'), results.cursor);
  if (current === null || current <= LED_LIT_CURRENT) return null;
  return {
    color: LED_MODELS[c.properties.color ?? 'red']?.color ?? '#ff3b30',
    intensity: Math.min(1, 0.35 + Math.log10(current / LED_LIT_CURRENT) / 2),
    current,
  };
}

const componentsCache = new WeakMap<ProjectDocument['schematic'], Map<string, ComponentInstance>>();
function componentsById(doc: ProjectDocument): Map<string, ComponentInstance> {
  let map = componentsCache.get(doc.schematic);
  if (!map) {
    map = new Map(doc.schematic.sheets.flatMap((sheet) => sheet.components.map((c) => [c.id, c] as const)));
    componentsCache.set(doc.schematic, map);
  }
  return map;
}

/** LEDs on the board that the current simulation result lights, as in the schematic (the PCB and 3D views draw these). */
export function litLeds(state: Pick<EditorState, 'doc' | 'sim' | 'logic'>): { footprint: PcbFootprint; glow: LedGlow }[] {
  const results = ledResults(state);
  if (!results || !state.doc?.pcb) return [];
  const components = componentsById(state.doc);
  const out: { footprint: PcbFootprint; glow: LedGlow }[] = [];
  for (const footprint of state.doc.pcb.footprints) {
    const c = components.get(footprint.componentId);
    const glow = c ? ledGlow(c, results) : null;
    if (glow) out.push({ footprint, glow });
  }
  return out;
}
