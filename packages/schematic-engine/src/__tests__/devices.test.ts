import { describe, expect, it } from 'vitest';
import type { CircuitElement, CircuitIR, ModelCard } from '@circuitforge/shared-types';
import { buildCircuitIR } from '../netlist';
import { runErc } from '../erc';
import { renderSpice } from '../spice';
import { TestCircuit, library } from './helpers';

/**
 * The extra discrete parts (component-library/src/devices.ts) through the
 * real connectivity → circuit IR → SPICE path: the elements, nodes, models
 * and pin-current mappings each part produces, and closed-form checks of the
 * models where they have one.
 */

const VT = 0.025852; // kT/q at 27 °C (ngspice TNOM)

function build(c: TestCircuit) {
  const result = buildCircuitIR(c.doc, c.connectivity(), library);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { ...result, ir: result.ir as CircuitIR };
}

const binding = (b: ReturnType<typeof build>, c: TestCircuit, ref: string) => b.bindings.components[c.ref(ref).id]!;
const element = (ir: CircuitIR, name: string) => ir.elements.find((e) => e.name === name) as CircuitElement;
const model = (ir: CircuitIR, name: string) => ir.models.find((m) => m.name === name) as ModelCard;

/** Forward voltage of a SPICE diode model at current I (DC, no breakdown): N·Vt·ln(I/IS + 1) + I·RS. */
function forwardVoltage(m: ModelCard, current: number): number {
  const { IS, N = 1, RS = 0 } = m.params as { IS: number; N?: number; RS?: number };
  return N * VT * Math.log(current / IS + 1) + current * RS;
}

/** A 10 mA current source into the diode-like part's pin 1, its pin 2 to ground. */
function driveDiode(type: string) {
  const c = new TestCircuit();
  c.part('dc_current_source', 0, 0, 0, { current: '10m' }); // out (0,-30), in (0,30)
  c.part('ground', 0, 30);
  c.part(type, 30, -60); // A (0,-60), K (60,-60)
  c.wire([0, -30], [0, -60]);
  c.part('ground', 60, -60);
  return c;
}

describe('Schottky diode', () => {
  it('is a SPICE D element with the generic Schottky model, anode on pin 1', () => {
    const c = driveDiode('schottky');
    const b = build(c);
    const d = binding(b, c, 'D1');
    expect(element(b.ir, 'D1')).toEqual({ kind: 'D', name: 'D1', nodes: [d.pinNodes['1'], '0'], model: 'D_GENERIC_SCHOTTKY' });
    expect(b.ir.saves).toContainEqual({ device: 'D1', quantity: 'id' });
    expect(d.pinCurrents).toEqual({ '1': { vector: 'i(@d1[id])', scale: 1 }, '2': { vector: 'i(@d1[id])', scale: -1 } });
    expect(renderSpice(b.ir)).toContain('D1 N_D1_1 0 D_GENERIC_SCHOTTKY\n.model D_GENERIC_SCHOTTKY D(BV=40 CJO=5e-11 EG=0.69 IBV=1e-5 IS=2e-7 M=0.5 N=1.05 RS=0.15 VJ=0.35 XTI=2)\n');
  });

  it('has a Schottky forward voltage (0.25–0.45 V at 10–100 mA), well below the silicon diode', () => {
    const schottky = model(build(driveDiode('schottky')).ir, 'D_GENERIC_SCHOTTKY');
    const silicon = model(build(driveDiode('diode')).ir, 'D_GENERIC_SI');
    const vf10 = forwardVoltage(schottky, 10e-3);
    const vf100 = forwardVoltage(schottky, 100e-3);
    expect(vf10).toBeGreaterThan(0.25);
    expect(vf10).toBeLessThan(0.35);
    expect(vf100).toBeGreaterThan(0.33);
    expect(vf100).toBeLessThan(0.45);
    // 1N5819-class: ≤ 0.6 V at 1 A.
    expect(forwardVoltage(schottky, 1)).toBeLessThan(0.6);
    expect(forwardVoltage(silicon, 10e-3) - vf10).toBeGreaterThan(0.3);
    // Realistic reverse rating and capacitance; no stored charge.
    expect(schottky.params.BV).toBe(40);
    expect(schottky.params.CJO).toBeGreaterThanOrEqual(10e-12);
    expect(schottky.params.CJO).toBeLessThanOrEqual(150e-12);
    expect(schottky.params.TT ?? 0).toBe(0);
  });
});

describe('Push button', () => {
  function circuit(properties: Record<string, string> = {}) {
    const c = new TestCircuit();
    c.part('dc_voltage_source', 0, 0); // + (0,-30), - (0,30)
    c.part('ground', 0, 30);
    c.part('push_button', 30, -30, 0, properties); // 1 (0,-30), 2 (60,-30)
    c.part('resistor', 90, -30); // (60,-30) (120,-30)
    c.part('ground', 120, -30);
    return c;
  }

  it('is released (open) by default: Roff = 100 MΩ', () => {
    const c = circuit();
    const b = build(c);
    expect(element(b.ir, 'R_SW1')).toMatchObject({ kind: 'R', resistance: 100e6 });
    expect(binding(b, c, 'SW1').pinCurrents).toEqual({ '1': { vector: 'i(@r_sw1[i])', scale: 1 }, '2': { vector: 'i(@r_sw1[i])', scale: -1 } });
  });

  it('pressed: Ron = 100 mΩ, and custom resistances are used', () => {
    expect(element(build(circuit({ state: 'pressed' })).ir, 'R_SW1')).toMatchObject({ resistance: 0.1 });
    expect(element(build(circuit({ state: 'pressed', ron: '1' })).ir, 'R_SW1')).toMatchObject({ resistance: 1 });
    expect(element(build(circuit({ roff: '10M' })).ir, 'R_SW1')).toMatchObject({ resistance: 10e6 });
  });

  it('rejects a zero on-resistance', () => {
    const c = circuit({ state: 'pressed', ron: '0' });
    expect(buildCircuitIR(c.doc, c.connectivity(), library).diagnostics.map((d) => d.code)).toContain('INVALID_PARAMETER');
  });
});

describe('SPDT switch', () => {
  /** V1 → COM; A → R1 → GND; B → R2 → GND (B optional). */
  function circuit(properties: Record<string, string> = {}, withB = true) {
    const c = new TestCircuit();
    c.part('dc_voltage_source', 0, 0);
    c.part('ground', 0, 30);
    c.part('switch_spdt', 30, -30, 0, properties); // COM (0,-30), A (60,-40), B (60,-20)
    c.part('resistor', 90, -40); // (60,-40) (120,-40)
    c.part('ground', 120, -40);
    if (withB) {
      c.part('resistor', 130, -20); // (100,-20) (160,-20)
      c.wire([60, -20], [100, -20]);
      c.part('ground', 160, -20);
    }
    return c;
  }

  it('routes COM to throw A by default: 0 V COM ammeter, Ron to A, Roff to B', () => {
    const c = circuit();
    const b = build(c);
    const sw = binding(b, c, 'SW1');
    const inner = (element(b.ir, 'V_SW1') as Extract<CircuitElement, { kind: 'V' }>).nodes[1];
    expect(element(b.ir, 'V_SW1')).toEqual({ kind: 'V', name: 'V_SW1', nodes: [sw.pinNodes['2'], inner], dc: 0 });
    expect(inner).toMatch(/^X_SW1_com$/);
    expect(element(b.ir, 'R_SW1_A')).toEqual({ kind: 'R', name: 'R_SW1_A', nodes: [inner, sw.pinNodes['1']], resistance: 0.01 });
    expect(element(b.ir, 'R_SW1_B')).toEqual({ kind: 'R', name: 'R_SW1_B', nodes: [inner, sw.pinNodes['3']], resistance: 1e9 });
    expect(sw.pinCurrents).toEqual({
      '1': { vector: 'i(@r_sw1_a[i])', scale: -1 },
      '2': { vector: 'i(v_sw1)', scale: 1 },
      '3': { vector: 'i(@r_sw1_b[i])', scale: -1 },
    });
    expect(b.diagnostics).toEqual([]);
    expect(runErc(c.doc, c.connectivity(), library)).toEqual([]);
  });

  it('position B swaps the resistances', () => {
    const b = build(circuit({ position: 'B' }));
    expect(element(b.ir, 'R_SW1_A')).toMatchObject({ resistance: 1e9 });
    expect(element(b.ir, 'R_SW1_B')).toMatchObject({ resistance: 0.01 });
  });

  it('an unconnected throw gets no resistor (no floating node)', () => {
    const c = circuit({}, false);
    const b = build(c);
    expect(b.ir.elements.map((e) => e.name).sort()).toEqual(['R1', 'R_SW1_A', 'V1', 'V_SW1']);
    expect(binding(b, c, 'SW1').pinCurrents['3']).toBeUndefined();
    expect(b.diagnostics).toEqual([]);
  });
});

describe('LED seven-segment display', () => {
  /**
   * Segments a and g through resistors R1 / R2. Common cathode: 5 V → R → segment, common (3 = 8) to ground.
   * Common anode: common to 5 V, segment → R → ground.
   */
  function circuit(type: 'seven_segment_cc' | 'seven_segment_ca', color = 'red') {
    const cathode = type === 'seven_segment_cc';
    const c = new TestCircuit();
    c.part('dc_voltage_source', -200, 0);
    c.part('ground', -200, 30);
    c.part('power_port', -200, -30, 0, { net: 'VCC' });
    c.part(type, 0, 0, 0, { color }); // a (-40,-30) … g (-40,30), dp (-40,40), common (0,60)
    c.part('resistor', -70, -30); // (-100,-30) (-40,-30)
    c.part('resistor', -70, 30); // (-100,30) (-40,30)
    for (const y of [-30, 30]) {
      if (cathode) c.part('power_port', -100, y, 0, { net: 'VCC' });
      else c.part('ground', -100, y);
    }
    if (cathode) c.part('ground', 0, 60);
    else c.part('power_port', 0, 60, 0, { net: 'VCC' });
    return c;
  }

  it('has the SC56-11 pin numbers and both common pins on one net', () => {
    const def = library.require('seven_segment_cc');
    expect(def.pins.map((p) => `${p.number}:${p.name}`)).toEqual(['7:a', '6:b', '4:c', '2:d', '1:e', '9:f', '10:g', '5:dp', '3:CC', '8:CC2']);
    const c = circuit('seven_segment_cc');
    expect(c.net('DS1.3')).toBe(c.net('DS1.8'));
    expect(c.net('DS1.3')).toBe('GND');
    expect(library.require('seven_segment_ca').pins.slice(8).map((p) => p.name)).toEqual(['CA', 'CA2']);
  });

  it('common cathode: one LED per driven segment, anode on the segment pin, cathode behind the 0 V common ammeter', () => {
    const c = circuit('seven_segment_cc');
    const b = build(c);
    const ds = binding(b, c, 'DS1');
    const common = (element(b.ir, 'V_DS1') as Extract<CircuitElement, { kind: 'V' }>).nodes[1];
    expect(element(b.ir, 'V_DS1')).toEqual({ kind: 'V', name: 'V_DS1', nodes: ['0', common], dc: 0 });
    // Only the two driven segments (a = pin 7, g = pin 10) become diodes.
    expect(b.ir.elements.filter((e) => e.kind === 'D')).toEqual([
      { kind: 'D', name: 'DS1_A', nodes: [ds.pinNodes['7'], common], model: 'D_LED_RED' },
      { kind: 'D', name: 'DS1_G', nodes: [ds.pinNodes['10'], common], model: 'D_LED_RED' },
    ]);
    expect(ds.pinCurrents).toEqual({
      '3': { vector: 'i(v_ds1)', scale: 1 },
      '7': { vector: 'i(@ds1_a[id])', scale: 1 },
      '10': { vector: 'i(@ds1_g[id])', scale: 1 },
    });
    // The segments use the same generic model card as the LED part.
    const ledCircuit = driveDiode('led');
    expect(model(b.ir, 'D_LED_RED')).toEqual(model(build(ledCircuit).ir, 'D_LED_RED'));
    // Unused segments are optional: no ERC warning, no floating node.
    expect(runErc(c.doc, c.connectivity(), library)).toEqual([]);
    expect(b.diagnostics).toEqual([]);
  });

  it('common anode: LEDs from the common anode to the segment pins', () => {
    const c = circuit('seven_segment_ca', 'green');
    const b = build(c);
    const ds = binding(b, c, 'DS1');
    const common = (element(b.ir, 'V_DS1') as Extract<CircuitElement, { kind: 'V' }>).nodes[1];
    expect(element(b.ir, 'DS1_A')).toEqual({ kind: 'D', name: 'DS1_A', nodes: [common, ds.pinNodes['7']], model: 'D_LED_GREEN' });
    expect(ds.pinCurrents['7']).toEqual({ vector: 'i(@ds1_a[id])', scale: -1 });
    expect(ds.pinCurrents['3']).toEqual({ vector: 'i(v_ds1)', scale: 1 });
  });

  it('each segment LED has the LED forward voltage: ≈1.9 V at 10 mA for red', () => {
    const b = build(circuit('seven_segment_cc'));
    expect(forwardVoltage(model(b.ir, 'D_LED_RED'), 10e-3)).toBeCloseTo(1.9, 1);
  });

  it('a display with no driven segment adds nothing to the netlist', () => {
    const c = new TestCircuit();
    c.part('dc_voltage_source', -200, 0);
    c.part('ground', -200, 30);
    c.part('resistor', -170, -30); // (-200,-30) (-140,-30)
    c.part('ground', -140, -30);
    c.part('seven_segment_cc', 0, 0);
    c.part('ground', 0, 60);
    const b = build(c);
    expect(b.ir.elements.map((e) => e.name).sort()).toEqual(['R1', 'V1']);
  });
});
