import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_VCVS_GAIN, MODEL_PARAMETERS, MOS_PARAMETER_BOUNDS, type CircuitIR, type SimulationResultPayload } from '@circuitforge/shared-types';
import { ProjectDocumentSchema } from '@circuitforge/core-model';
import { buildCircuitIR } from '../netlist';
import { runErc } from '../erc';
import { SimulationResultView } from '../results';
import { renderSpice } from '../spice';
import { analogCircuits } from './analog-ics-circuits';
import { TestCircuit, library } from './helpers';

const FIXTURES = join(__dirname, '../../../../tests/fixtures/simulation');
const build = (c: TestCircuit) => buildCircuitIR(c.doc, c.connectivity(), library);
const errors = (c: TestCircuit) => build(c).diagnostics.filter((d) => d.severity === 'error');

describe('analog-IC circuits are the shared simulation fixtures', () => {
  it.each(Object.entries(analogCircuits))('%s', (name, make) => {
    const c = make();
    // A valid document (pin ids must match the id pattern, so pin numbers contain no "+").
    expect(ProjectDocumentSchema.safeParse(c.doc).success).toBe(true);
    const { ir, diagnostics, bindings } = build(c);
    expect(diagnostics).toEqual([]);
    expect(runErc(c.doc, c.connectivity(), library)).toEqual([]);
    // The fixture IR is exactly what the editor sends; the simulation service's tests run it through ngspice.
    expect(ir).toEqual(JSON.parse(readFileSync(join(FIXTURES, `${name}.ir.json`), 'utf8')) as CircuitIR);
    expect(renderSpice(ir!)).toBe(readFileSync(join(FIXTURES, `${name}.cir`), 'utf8'));
    // Every pin of every new part maps to a vector that the netlist produces.
    const vectors = new Set([
      ...ir!.elements.filter((e) => e.kind === 'V').map((e) => `i(${e.name.toLowerCase()})`),
      ...ir!.saves.map((s) => `i(@${s.device.toLowerCase()}[${s.quantity}])`),
    ]);
    for (const binding of Object.values(bindings.components)) {
      const type = c.ref(binding.reference).type;
      if (!['nmos', 'pmos', 'opamp', 'regulator_78xx'].includes(type)) continue;
      expect(Object.keys(binding.pinCurrents).sort(), binding.reference).toEqual(Object.keys(binding.pinNodes).sort());
      for (const mapping of Object.values(binding.pinCurrents)) expect(vectors, mapping.vector).toContain(mapping.vector);
    }
  });
});

describe('analog-IC models stay inside the IR limits', () => {
  it('MOSFET cards use allow-listed parameters within their bounds, also at the parameter limits', () => {
    for (const type of ['nmos', 'pmos']) {
      const def = library.require(type);
      for (const props of [{}, Object.fromEntries(def.parameters.map((p) => [p.key, String(p.max)])), Object.fromEntries(def.parameters.map((p) => [p.key, String(p.min === 0 && p.minExclusive ? 1e-6 : p.min)]))]) {
        const c = analogCircuits[`${type}_dc_sweep`]!();
        c.doc = { ...c.doc, schematic: { ...c.doc.schematic, sheets: c.doc.schematic.sheets.map((s) => ({ ...s, components: s.components.map((x) => (x.type === type ? { ...x, properties: { ...x.properties, ...props } } : x)) })) } };
        const { ir, diagnostics } = build(c);
        expect(diagnostics, JSON.stringify(props)).toEqual([]);
        const card = ir!.models.find((m) => m.type === (type === 'nmos' ? 'NMOS' : 'PMOS'))!;
        for (const [key, value] of Object.entries(card.params)) {
          expect(MODEL_PARAMETERS[card.type], key).toContain(key);
          const b = MOS_PARAMETER_BOUNDS[key as keyof typeof MOS_PARAMETER_BOUNDS];
          expect(b.exclusiveMin ? value > b.min : value >= b.min, `${key}=${value}`).toBe(true);
          expect(value, key).toBeLessThanOrEqual(b.max);
        }
      }
    }
  });

  it('op-amp gains stay within MAX_VCVS_GAIN at 160 dB', () => {
    const c = analogCircuits.opamp_follower!();
    const u1 = c.ref('U1');
    c.doc = { ...c.doc, schematic: { ...c.doc.schematic, sheets: c.doc.schematic.sheets.map((s) => ({ ...s, components: s.components.map((x) => (x.id === u1.id ? { ...x, properties: { ...x.properties, gain: '160', gbw: '1k' } } : x)) })) } };
    const { ir } = build(c);
    const gains = ir!.elements.flatMap((e) => (e.kind === 'E' ? [e.gain] : []));
    expect(Math.max(...gains)).toBeCloseTo(1e8, 0);
    expect(gains.every((g) => Math.abs(g) <= MAX_VCVS_GAIN)).toBe(true);
    // Pole at gbw / gain: C = gain / (2π · 1 MΩ · gbw).
    const cp = ir!.elements.find((e) => e.kind === 'C' && e.name === 'C_U1_P');
    expect(cp?.kind === 'C' && cp.capacitance).toBeCloseTo(1e8 / (2 * Math.PI * 1e6 * 1e3), 12);
  });

  it('regulator divider sets the output voltage for every option', () => {
    for (const voltage of ['3.3', '5', '9', '12']) {
      const c = analogCircuits.regulator_7805!();
      const u1 = c.ref('U1');
      c.doc = { ...c.doc, schematic: { ...c.doc.schematic, sheets: c.doc.schematic.sheets.map((s) => ({ ...s, components: s.components.map((x) => (x.id === u1.id ? { ...x, properties: { ...x.properties, voltage } } : x)) })) } };
      const { ir } = build(c);
      const r = (name: string) => {
        const e = ir!.elements.find((x) => x.name === name);
        return e?.kind === 'R' ? e.resistance : NaN;
      };
      const ref = ir!.elements.find((x) => x.name === 'V_U1_REF');
      expect(ref?.kind === 'V' && ref.dc).toBe(1.25);
      expect(1.25 * (1 + r('R_U1_FB1') / r('R_U1_FB2'))).toBeCloseTo(Number(voltage), 9);
    }
  });
});

describe('netlist checks with the new element kinds', () => {
  /** NMOS with its gate driven by V2 through `gate` (a resistor or capacitor), drain on V1, source to ground. */
  function nmos(gate: 'resistor' | 'capacitor' | 'open', source: 'ground' | 'open' = 'ground') {
    const c = new TestCircuit();
    c.part('dc_voltage_source', 0, 0, 0, { voltage: '5' }); // V1: (0,-30) (0,30)
    c.part('dc_voltage_source', -60, 30, 0, { voltage: '3' }); // V2: (-60,0) (-60,60)
    c.part('nmos', 100, 0); // D (110,-30), G (70,0), S (110,30)
    c.part('ground', 0, 90);
    c.wire([0, -30], [0, -60], [110, -60], [110, -30]);
    if (gate !== 'open') {
      c.part(gate, 40, 0); // pins (10,0)/(70,0) for a resistor; (20,0)/(60,0) for a capacitor
      const [a, b] = gate === 'resistor' ? [10, 70] : [20, 60];
      c.wire([-60, 0], [a, 0]);
      if (b !== 70) c.wire([b, 0], [70, 0]);
    } else c.wire([-60, 0], [-20, 0]);
    c.wire([0, 30], [0, 90]);
    c.wire([-60, 60], [-60, 90], [0, 90]);
    if (source === 'ground') c.wire([110, 30], [110, 90], [0, 90]);
    return c;
  }

  it('a MOSFET simulates with its gate driven through a resistor', () => {
    expect(errors(nmos('resistor'))).toEqual([]);
  });

  it('an unconnected gate or source is a floating node (the bulk tied to the source counts once)', () => {
    expect(errors(nmos('open')).map((d) => [d.code, d.message])).toContainEqual(['FLOATING_NODE', expect.stringMatching(/Q1\.2/)]);
    expect(errors(nmos('resistor', 'open')).map((d) => [d.code, d.message])).toContainEqual(['FLOATING_NODE', expect.stringMatching(/Q1\.3/)]);
  });

  it('a gate reached only through a capacitor has no DC path (the gate is insulated)', () => {
    expect(errors(nmos('capacitor')).map((d) => d.code)).toEqual(['NO_DC_PATH']);
  });

  it('an op-amp with an unconnected supply pin is reported before simulation', () => {
    const c = analogCircuits.opamp_follower!();
    c.doc = { ...c.doc, schematic: { ...c.doc.schematic, sheets: c.doc.schematic.sheets.map((s) => ({ ...s, wires: s.wires.filter((w) => !(w.start.x === 200 && w.start.y === -30) && !(w.end.x === 200 && w.end.y === -30)) })) } };
    const found = errors(c);
    expect(found.map((d) => d.code)).toContain('FLOATING_NODE');
    expect(found.find((d) => d.code === 'FLOATING_NODE')?.message).toMatch(/U1\.V_P/);
  });

  it('internal sources of an IC cannot be the DC sweep source', () => {
    const c = analogCircuits.opamp_follower!();
    c.doc = { ...c.doc, simulation: { ...c.doc.simulation, dc: { ...c.doc.simulation.dc, source: 'U1' } } };
    const { ir, diagnostics } = build(c);
    expect(ir).toBeNull();
    expect(diagnostics.map((d) => [d.code, d.params?.variant])).toEqual([['INVALID_ANALYSIS', 'sweepSource']]);
  });

  it('rejects out-of-range op-amp parameters', () => {
    const c = analogCircuits.opamp_follower!();
    const u1 = c.ref('U1');
    c.doc = { ...c.doc, schematic: { ...c.doc.schematic, sheets: c.doc.schematic.sheets.map((s) => ({ ...s, components: s.components.map((x) => (x.id === u1.id ? { ...x, properties: { ...x.properties, gain: '200' } } : x)) })) } };
    expect(errors(c).map((d) => [d.code, d.message])).toEqual([['INVALID_PARAMETER', 'U1: Open-loop gain must be at most 160']]);
  });
});

describe('results mapping for the new parts', () => {
  // Synthetic vectors (test data for the mapping logic only; real values come from ngspice in services/simulation/tests).
  it('reads drain, gate and source currents of a MOSFET and the op-amp output current first', () => {
    const c = analogCircuits.nmos_dc_sweep!();
    const { bindings } = build(c);
    const q1 = c.ref('Q1');
    const payload: SimulationResultPayload = {
      analysis: 'op',
      plotName: 'Operating Point',
      pointCount: 1,
      independentVector: null,
      vectors: [
        { name: 'v(n_q1_1)', kind: 'voltage', unit: 'V', values: [5] },
        { name: 'v(n_q1_2)', kind: 'voltage', unit: 'V', values: [3] },
        { name: 'i(v_q1_d)', kind: 'current', unit: 'A', values: [0.0525] },
        { name: 'i(v_q1_s)', kind: 'current', unit: 'A', values: [-0.0525] },
        { name: 'i(@m_q1[ig])', kind: 'current', unit: 'A', values: [0] },
      ],
      engine: { name: 'ngspice', version: '47' },
      warnings: [],
    };
    const view = new SimulationResultView(payload, bindings);
    expect(view.pinCurrents(q1.id)).toEqual({ '1': [0.0525], '2': [0], '3': [-0.0525] });
    expect(view.power(q1.id)?.[0]).toBeCloseTo(5 * 0.0525, 12);

    const amp = build(analogCircuits.opamp_inverting!());
    const u1 = amp.bindings.components[Object.keys(amp.bindings.components).find((id) => amp.bindings.components[id]!.reference === 'U1')!]!;
    // The results table and waveform list show the current into the first pin key: OUT, also after the
    // bindings went through a jsonb column (keys reordered shortest first, then bytewise).
    expect(Object.keys(u1.pinNodes)[0]).toBe('OUT');
    const jsonbOrder = Object.keys(u1.pinNodes).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
    expect(jsonbOrder[0]).toBe('OUT');
    expect(u1.pinCurrents.OUT).toEqual({ vector: 'i(@r_u1_out[i])', scale: -1 });
  });
});
