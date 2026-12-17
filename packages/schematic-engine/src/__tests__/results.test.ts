import { describe, expect, it } from 'vitest';
import type { SimulationResultPayload } from '@circuitforge/shared-types';
import { buildConnectivity } from '../connectivity';
import { EXAMPLES } from '../examples';
import { buildCircuitIR } from '../netlist';
import { SimulationResultView } from '../results';
import { library } from './helpers';

// Synthetic engine output with hand-computed values for the 5 V / 1 kΩ
// circuit — test data for the mapping logic only.
const payload: SimulationResultPayload = {
  analysis: 'op',
  plotName: 'Operating Point',
  pointCount: 1,
  independentVector: null,
  vectors: [
    { name: 'v(n_r1_1)', kind: 'voltage', unit: 'V', values: [5] },
    { name: 'i(v1)', kind: 'current', unit: 'A', values: [-0.005] },
    { name: 'i(@r1[i])', kind: 'current', unit: 'A', values: [0.005] },
  ],
  engine: { name: 'ngspice', version: '47' },
  warnings: [],
};

describe('SimulationResultView', () => {
  const doc = EXAMPLES[0]!.build(library);
  const { bindings } = buildCircuitIR(doc, buildConnectivity(doc, library), library);
  const view = new SimulationResultView(payload, bindings);
  const r1 = doc.schematic.sheets[0]!.components.find((c) => c.reference === 'R1')!;
  const v1 = doc.schematic.sheets[0]!.components.find((c) => c.reference === 'V1')!;

  it('derives V, I and absorbed power for a resistor', () => {
    const readout = view.componentReadout(r1.id);
    expect(readout.map((q) => [q.label, q.values[0]])).toEqual([
      ['V(1→2)', 5],
      ['I into 1', 0.005],
      ['Power (absorbed)', 0.025],
    ]);
  });

  it('reports negative absorbed power for the source that delivers it', () => {
    expect(view.power(v1.id)?.[0]).toBeCloseTo(-0.025, 12);
  });

  it('resolves probes; missing vectors give null, not zero', () => {
    expect(bindings.probes.map((p) => view.probeValues(p)?.[0])).toEqual([5, 0.005]);
    const empty = new SimulationResultView({ ...payload, vectors: [] }, bindings);
    expect(empty.probeValues(bindings.probes[0]!)).toBeNull();
    expect(empty.power(r1.id)).toBeNull();
  });
});
