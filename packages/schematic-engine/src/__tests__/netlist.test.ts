import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CircuitIR } from '@circuitforge/shared-types';
import { buildConnectivity } from '../connectivity';
import { buildCircuitIR } from '../netlist';
import { formatSpiceNumber, renderSpice } from '../spice';
import { EXAMPLES } from '../examples';
import { runErc } from '../erc';
import { buildDigitalCircuit } from '../digital';
import { TestCircuit, library } from './helpers';

const FIXTURES = join(__dirname, '../../../../tests/fixtures/simulation');

const build = (c: TestCircuit) => buildCircuitIR(c.doc, c.connectivity(), library);
const codes = (c: TestCircuit) => build(c).diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);

describe('SPICE rendering matches the shared fixtures', () => {
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith('.ir.json'));
  it.each(files)('%s', (file) => {
    const ir = JSON.parse(readFileSync(join(FIXTURES, file), 'utf8')) as CircuitIR;
    const expected = readFileSync(join(FIXTURES, file.replace('.ir.json', '.cir')), 'utf8');
    expect(renderSpice(ir)).toBe(expected);
  });

  it('formats numbers canonically', () => {
    const { cases } = JSON.parse(readFileSync(join(FIXTURES, 'number_format.json'), 'utf8')) as { cases: [number, string][] };
    for (const [value, text] of cases) expect(formatSpiceNumber(value), String(value)).toBe(text);
  });
});

describe('buildCircuitIR', () => {
  it('Example A produces the expected 5 V / 1 kΩ netlist', () => {
    const doc = EXAMPLES.find((e) => e.id === 'dc-resistor')!.build(library);
    const conn = buildConnectivity(doc, library);
    const { ir, diagnostics, bindings } = buildCircuitIR(doc, conn, library);
    expect(diagnostics).toEqual([]);
    expect(renderSpice(ir!)).toBe(
      ['* Example A 5 V across 1 k', 'V1 N_R1_1 0 DC 5', 'R1 N_R1_1 0 1000', '.save all @r1[i]', '.op', '.end', ''].join('\n'),
    );
    expect(bindings.probes.map((p) => [p.vector, p.scale, p.error])).toEqual([
      ['v(n_r1_1)', 1, null],
      ['i(@r1[i])', 1, null],
    ]);
  });

  it('every example builds without errors or ERC warnings', () => {
    for (const example of EXAMPLES) {
      const doc = example.build(library);
      const conn = buildConnectivity(doc, library);
      if (doc.simulation.activeAnalysis === 'digital') expect(buildDigitalCircuit(doc, conn, library).diagnostics, example.id).toEqual([]);
      else expect(buildCircuitIR(doc, conn, library).diagnostics, example.id).toEqual([]);
      expect(runErc(doc, conn, library), example.id).toEqual([]);
    }
  });

  it('reports a missing ground reference', () => {
    const c = new TestCircuit();
    c.part('dc_voltage_source', 0, 0);
    c.part('resistor', 100, 0, 90);
    c.wire([0, -30], [0, -60], [100, -60], [100, -30]);
    c.wire([0, 30], [0, 60], [100, 60], [100, 30]);
    expect(codes(c)).toEqual(['MISSING_GROUND']);
  });

  it('reports floating nodes (unconnected pin)', () => {
    const c = new TestCircuit();
    c.part('dc_voltage_source', 0, 0);
    c.part('resistor', 100, 0, 90);
    c.part('ground', 0, 60);
    c.wire([0, -30], [0, -60], [100, -60], [100, -30]);
    c.wire([0, 30], [0, 60]);
    const errors = build(c).diagnostics.filter((d) => d.code === 'FLOATING_NODE');
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toMatch(/R1\.2/);
  });

  it('reports invalid parameters', () => {
    const c = new TestCircuit();
    c.part('dc_voltage_source', 0, 0);
    c.part('resistor', 100, 0, 90, { resistance: '-5' });
    c.part('ground', 0, 60);
    c.wire([0, -30], [0, -60], [100, -60], [100, -30]);
    c.wire([0, 30], [0, 60], [100, 60], [100, 30]);
    expect(codes(c)).toEqual(['INVALID_PARAMETER']);
  });

  it('reports unknown component types', () => {
    const c = new TestCircuit();
    c.part('resistor', 0, 0);
    const bogus = { ...c.doc, schematic: { ...c.doc.schematic, sheets: [{ ...c.sheet, components: [{ ...c.ref('R1'), type: 'flux_capacitor' }] }] } };
    const { diagnostics } = buildCircuitIR(bogus, buildConnectivity(bogus, library), library);
    expect(diagnostics.map((d) => d.code)).toContain('UNKNOWN_COMPONENT');
  });

  it('reports nodes without a DC path to ground', () => {
    const c = new TestCircuit();
    c.part('dc_voltage_source', 0, 0);
    c.part('capacitor', 60, -60); // pins (40,-60) (80,-60)
    c.part('capacitor', 140, 0, 90); // pins (140,-20) (140,20)
    c.part('ground', 0, 60);
    c.wire([0, -30], [0, -60], [40, -60]);
    c.wire([80, -60], [140, -60], [140, -20]);
    c.wire([140, 20], [140, 60], [0, 60], [0, 30]);
    expect(codes(c)).toEqual(['NO_DC_PATH']);
  });

  it('reports loops of voltage sources', () => {
    const c = new TestCircuit();
    c.part('dc_voltage_source', 0, 0);
    c.part('dc_voltage_source', 100, 0, 0, { voltage: '3' });
    c.part('ground', 0, 60);
    c.wire([0, -30], [0, -60], [100, -60], [100, -30]);
    c.wire([0, 30], [0, 60], [100, 60], [100, 30]);
    expect(codes(c)).toEqual(['VOLTAGE_LOOP']);
  });

  it('builds DC sweep and transient analyses from engineering strings', () => {
    const led = EXAMPLES.find((e) => e.id === 'led-current')!.build(library);
    const dcDoc = { ...led, simulation: { ...led.simulation, activeAnalysis: 'dc' as const } };
    const dc = buildCircuitIR(dcDoc, buildConnectivity(dcDoc, library), library);
    expect(dc.ir?.analysis).toEqual({ type: 'dc', source: 'V1', start: 0, stop: 5, step: 0.05 });

    const rc = EXAMPLES.find((e) => e.id === 'rc-charging')!.build(library);
    const tran = buildCircuitIR(rc, buildConnectivity(rc, library), library);
    expect(tran.ir?.analysis).toEqual({ type: 'tran', tstep: 5e-6, tstop: 5e-3, tstart: 0, tmax: 5e-6, uic: false });
    expect(renderSpice(tran.ir!)).toContain('V1 N_R1_1 0 DC 0 PULSE(0 5 0 1e-9 1e-9 1 2)');
  });

  it('rejects an invalid DC sweep source', () => {
    const doc = EXAMPLES[0]!.build(library);
    const bad = { ...doc, simulation: { ...doc.simulation, activeAnalysis: 'dc' as const, dc: { source: 'R1', start: '0', stop: '1', step: '0.1' } } };
    const { diagnostics, ir } = buildCircuitIR(bad, buildConnectivity(bad, library), library);
    expect(ir).toBeNull();
    expect(diagnostics.map((d) => d.code)).toEqual(['INVALID_ANALYSIS']);
  });

  it('maps a battery to V + internal R with a private node', () => {
    const c = new TestCircuit();
    c.part('battery', 0, 0);
    c.part('resistor', 100, 0, 90);
    c.part('ground', 0, 60);
    c.wire([0, -30], [0, -60], [100, -60], [100, -30]);
    c.wire([0, 30], [0, 60], [100, 60], [100, 30]);
    const { ir } = build(c);
    expect(renderSpice(ir!).split('\n').slice(1, 4)).toEqual(['V_BT1 X_BT1_int 0 DC 9', 'R_BT1 X_BT1_int N_BT1_1 0.1', 'R1 N_BT1_1 0 1000']);
  });
});
