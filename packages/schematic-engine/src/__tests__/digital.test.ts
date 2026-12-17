import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { DigitalSimulator, toChar, HIGH } from '@circuitforge/digital-simulator';
import { buildConnectivity } from '../connectivity';
import { buildDigitalCircuit, pwlPoints } from '../digital';
import { buildCircuitIR } from '../netlist';
import { renderSpice } from '../spice';
import { runErc } from '../erc';
import { getExample } from '../examples';
import { updateComponent } from '../operations';
import { TestCircuit, library } from './helpers';

const exampleD = () => getExample('and-gate-led')!.build(library);
const switchIds = (doc: ReturnType<typeof exampleD>) => doc.schematic.sheets[0]!.components.filter((c) => c.type === 'logic_switch').map((c) => c.id);

function withSwitches(a: '0' | '1', b: '0' | '1') {
  let doc = exampleD();
  const [s1, s2] = switchIds(doc) as [string, string];
  doc = updateComponent(doc, library, s1, { properties: { state: a } });
  doc = updateComponent(doc, library, s2, { properties: { state: b } });
  return doc;
}

describe('Example D — AND gate truth table', () => {
  it('builds with no errors or ERC warnings', () => {
    const doc = exampleD();
    const conn = buildConnectivity(doc, library);
    const build = buildDigitalCircuit(doc, conn, library);
    expect(build.diagnostics).toEqual([]);
    expect(runErc(doc, conn, library)).toEqual([]);
    expect(build.bridges.map((b) => b.name)).toEqual(['Y']);
    expect(Object.keys(build.interactive)).toHaveLength(2);
  });

  it.each([
    ['0', '0', '0'],
    ['0', '1', '0'],
    ['1', '0', '0'],
    ['1', '1', '1'],
  ] as const)('logic simulation: %s AND %s = %s', (a, b, y) => {
    const doc = withSwitches(a, b);
    const build = buildDigitalCircuit(doc, buildConnectivity(doc, library), library);
    const sim = new DigitalSimulator(build.spec!);
    sim.runUntil(1e6);
    expect(toChar(sim.value(build.netIndex['net:Y']!))).toBe(y);
  });

  it.each([
    ['0', '0', 0],
    ['0', '1', 0],
    ['1', '0', 0],
    ['1', '1', 5],
  ] as const)('operating point: %s AND %s bridges the LED driver at %d V behind 50 Ω', (a, b, volts) => {
    const doc = produce(withSwitches(a, b), (d) => {
      d.simulation.activeAnalysis = 'op';
    });
    const { ir, diagnostics } = buildCircuitIR(doc, buildConnectivity(doc, library), library);
    expect(diagnostics).toEqual([]);
    const text = renderSpice(ir!);
    expect(text).toContain(`V_DA1 X_DA1 0 DC ${volts}`);
    expect(text).toContain('R_DA1 X_DA1 Y 50');
    expect(text).toContain('R1 Y N_D1_1 330');
  });

  it('the server-side digital interface can be toggled live via setInput', () => {
    const doc = exampleD();
    const build = buildDigitalCircuit(doc, buildConnectivity(doc, library), library);
    const sim = new DigitalSimulator(build.spec!);
    const [sw1, sw2] = Object.values(build.interactive) as [string, string];
    sim.runUntil(1e6);
    sim.setInput(sw1, HIGH);
    sim.setInput(sw2, HIGH);
    sim.runUntil(2e6);
    expect(toChar(sim.value(build.netIndex['net:Y']!))).toBe('1');
  });
});

describe('binary counter example', () => {
  it('counts 0..15 on a 2 Hz clock', () => {
    const doc = getExample('binary-counter')!.build(library);
    const conn = buildConnectivity(doc, library);
    expect(runErc(doc, conn, library)).toEqual([]);
    const build = buildDigitalCircuit(doc, conn, library);
    expect(build.diagnostics).toEqual([]);
    const sim = new DigitalSimulator(build.spec!);
    const u1 = doc.schematic.sheets[0]!.components.find((c) => c.reference === 'U1')!;
    const bits = ['Q0', 'Q1', 'Q2', 'Q3'].map((q) => build.netIndex[conn.pinNet.get(u1.pins.find((p) => p.number === q)!.id)!]!);
    expect(bits.every((b) => b !== undefined)).toBe(true);
    const count = () => bits.reduce((n, i, bit) => n + (sim.value(i) === HIGH ? 1 << bit : 0), 0);
    // Rising edges at 0, 0.5, 1.0 ... s (the clock starts high at t = 0).
    for (let k = 1; k <= 20; k++) {
      sim.runUntil(Math.round((k * 0.5 - 0.25) * 1e12));
      expect(count(), `after ${k} edges`).toBe(k % 16);
    }
  });
});

describe('digital/analog interface rules', () => {
  it('a digital input fed only by analog parts is an error (no A→D interface yet)', () => {
    const c = new TestCircuit();
    c.part('dc_voltage_source', 0, 0);
    c.part('ground', 0, 60);
    c.part('not_gate', 100, -60); // A at (70,-60)
    c.wire([0, -30], [0, -60], [70, -60]);
    c.wire([0, 30], [0, 60]);
    const build = buildDigitalCircuit(c.doc, c.connectivity(), library);
    expect(build.diagnostics.map((d) => d.code)).toContain('ANALOG_TO_DIGITAL');
  });

  it('undriven gate inputs are warnings (they read X)', () => {
    const c = new TestCircuit();
    c.part('and_gate', 0, 0);
    const build = buildDigitalCircuit(c.doc, c.connectivity(), library);
    expect(build.diagnostics.filter((d) => d.code === 'UNDRIVEN_INPUT').map((d) => d.message)).toEqual(['U1.A is not driven and will read X', 'U1.B is not driven and will read X']);
    const sim = new DigitalSimulator(build.spec!);
    sim.runUntil(1e6);
    expect(toChar(sim.value(build.netIndex['net:N_U1_Y']!))).toBe('X');
  });

  it('ground and power ports are logic 0 and 1', () => {
    const c = new TestCircuit();
    c.part('and_gate', 0, 0); // A (-30,-10), B (-30,10)
    c.part('power_port', -30, -10, 0, { net: 'VCC' });
    c.part('ground', -30, 10);
    const build = buildDigitalCircuit(c.doc, c.connectivity(), library);
    const sim = new DigitalSimulator(build.spec!);
    sim.runUntil(1e6);
    expect(toChar(sim.value(build.netIndex['net:N_U1_Y']!))).toBe('0');
    expect(toChar(sim.value(build.netIndex['net:VCC']!))).toBe('1');
  });

  it('a clocked bridge needs a transient analysis; .tran gets a PWL source', () => {
    const c = new TestCircuit();
    c.part('clock_source', 0, 0, 0, { frequency: '1k' }); // Y at (30,0)
    c.part('resistor', 60, 0); // pins (30,0) (90,0)
    c.part('ground', 90, 0);
    let ir = buildCircuitIR(c.doc, c.connectivity(), library);
    expect(ir.diagnostics.map((d) => d.code)).toEqual(['CLOCK_NEEDS_TRAN']);
    c.doc = produce(c.doc, (d) => {
      d.simulation.activeAnalysis = 'tran';
      d.simulation.tran = { tstop: '2m', tstep: '10u', tstart: '0', uic: false };
    });
    ir = buildCircuitIR(c.doc, c.connectivity(), library);
    expect(ir.diagnostics).toEqual([]);
    const v = ir.ir!.elements.find((e) => e.name === 'V_DA1')!;
    expect(v.kind === 'V' && v.waveform?.type).toBe('pwl');
    expect(ir.bindings.digital?.nets.length).toBeGreaterThan(0);
  });

  it('a bridged output that powers up unknown is an error, not a guessed voltage', () => {
    const c = new TestCircuit();
    c.part('d_flipflop', 0, 0, 0, { initial: 'X' }); // Q at (40,-20)
    c.part('resistor', 70, -20); // pins (40,-20) (100,-20)
    c.part('ground', 100, -20);
    const { diagnostics } = buildCircuitIR(c.doc, c.connectivity(), library);
    expect(diagnostics.map((d) => d.code)).toContain('BRIDGE_UNKNOWN');
  });

  it('a digital-only schematic points to the Logic analysis', () => {
    const doc = produce(getExample('binary-counter')!.build(library), (d) => {
      d.simulation.activeAnalysis = 'op';
    });
    const { diagnostics } = buildCircuitIR(doc, buildConnectivity(doc, library), library);
    expect(diagnostics.map((d) => d.message)).toEqual(['This circuit is digital only: choose the Logic analysis (analog analyses need analog parts)']);
  });
});

describe('pwlPoints', () => {
  it('ramps each change over the edge time and holds to tstop', () => {
    expect(pwlPoints([0, 1e9, 3e9], [0, 5, 0], 1e-6, 0.01)).toEqual([0, 0, 0.001, 0, 0.001001, 5, 0.003, 5, 0.003001, 0, 0.01, 0]);
  });

  it('keeps times strictly increasing when changes come faster than the edge', () => {
    const p = pwlPoints([0, 1000, 1500], [0, 5, 0], 1e-9, 1e-6);
    const times = p.filter((_, i) => i % 2 === 0);
    for (let i = 1; i < times.length; i++) expect(times[i]!).toBeGreaterThan(times[i - 1]!);
  });
});
