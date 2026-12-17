import { SimulationResultView } from '@circuitforge/schematic-engine';
import type { SimState } from '../store';

const viewCache = new WeakMap<object, SimulationResultView>();

export function resultView(sim: Pick<SimState, 'payload' | 'bindings'>): SimulationResultView | null {
  const { payload, bindings } = sim;
  if (!payload || !bindings) return null;
  let view = viewCache.get(payload);
  if (!view) {
    view = new SimulationResultView(payload, bindings);
    viewCache.set(payload, view);
  }
  return view;
}

export function pointValue(values: number[] | null, sim: Pick<SimState, 'cursorIndex'>): number | null {
  if (!values || values.length === 0) return null;
  const i = sim.cursorIndex ?? values.length - 1;
  return values[Math.min(Math.max(i, 0), values.length - 1)] ?? null;
}
