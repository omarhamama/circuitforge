import { describe, expect, it } from 'vitest';
import { createEmptyDocument, type ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { aiOperation as op, applyAiOperations, type AiOperation } from '../ai-edits';
import { buildConnectivity } from '../connectivity';
import { runErc } from '../erc';
import { getExample } from '../examples';
import { buildCircuitIR } from '../netlist';
import { placeComponent } from '../operations';

const apply = (doc: ProjectDocument, ops: AiOperation[]) => applyAiOperations(doc, library, ops);
const pinIdOf = (doc: ProjectDocument, pin: string) => {
  const [ref, n] = pin.split('.');
  const c = doc.schematic.sheets.flatMap((s) => s.components).find((x) => x.reference === ref)!;
  return c.pins.find((p) => p.number === n || p.name === n)!.id;
};
const netOf = (doc: ProjectDocument, pin: string) => {
  const conn = buildConnectivity(doc, library);
  return conn.netById.get(conn.pinNet.get(pinIdOf(doc, pin))!)!;
};
const sheet = (doc: ProjectDocument) => doc.schematic.sheets[0]!;

/** An LED with its resistor from a 9 V source, as a model would propose it. */
const LED_OPS: AiOperation[] = [
  op({ type: 'add_component', component: 'dc_voltage_source', reference: 'V1', parameters: [{ name: 'voltage', value: '9' }] }),
  op({ type: 'add_component', component: 'resistor', reference: 'R1', parameters: [{ name: 'resistance', value: '680' }] }),
  op({ type: 'add_component', component: 'led', reference: 'D1', parameters: [] }),
  op({ type: 'connect', from: 'V1.1', to: 'R1.1' }),
  op({ type: 'connect', from: 'R1.2', to: 'D1.2' }),
  op({ type: 'connect', from: 'D1.1', to: 'GND' }),
  op({ type: 'connect', from: 'V1.2', to: 'GND' }),
  op({ type: 'set_analysis', analysis: 'op' }),
];

describe('assistant connections are drawn as wires', () => {
  it('pin-to-pin connections become wires between the pins, not labels', () => {
    const r = apply(createEmptyDocument('AI'), LED_OPS);
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(r.verification).toEqual({ ok: true, problems: [] });
    expect(sheet(r.doc).labels).toEqual([]);
    for (const [a, b] of [
      ['V1.1', 'R1.1'],
      ['R1.2', 'D1.2'],
    ]) {
      const net = netOf(r.doc, a!);
      expect(net.id).toBe(netOf(r.doc, b!).id);
      expect(net.wireIds.length).toBeGreaterThan(0);
      expect(net.labelIds).toEqual([]);
    }
    // Every wire is horizontal or vertical, and nothing is shorted or left dangling.
    for (const w of sheet(r.doc).wires) expect(w.start.x === w.end.x || w.start.y === w.end.y).toBe(true);
    expect(runErc(r.doc, buildConnectivity(r.doc, library), library).filter((d) => d.severity !== 'info')).toEqual([]);
    expect(buildCircuitIR(r.doc, buildConnectivity(r.doc, library), library).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('a busier circuit: every connection wired, no unintended connection, and wires never cross a part', () => {
    const ops: AiOperation[] = [
      op({ type: 'add_component', component: 'dc_voltage_source', reference: 'V1', parameters: [{ name: 'voltage', value: '5' }] }),
      ...['R1', 'R2', 'R3', 'R4'].map((ref) => op({ type: 'add_component', component: 'resistor', reference: ref, parameters: [{ name: 'resistance', value: '1k' }] })),
      op({ type: 'add_component', component: 'capacitor', reference: 'C1', parameters: [{ name: 'capacitance', value: '100n' }] }),
      op({ type: 'connect', from: 'V1.1', to: 'R1.1' }),
      op({ type: 'connect', from: 'R1.2', to: 'R2.1' }),
      op({ type: 'connect', from: 'R2.2', to: 'R3.1' }),
      op({ type: 'connect', from: 'R3.2', to: 'R4.1' }),
      op({ type: 'connect', from: 'R2.1', to: 'C1.1' }),
      op({ type: 'connect', from: 'C1.2', to: 'GND' }),
      op({ type: 'connect', from: 'R4.2', to: 'GND' }),
      op({ type: 'connect', from: 'V1.2', to: 'GND' }),
    ];
    const r = apply(createEmptyDocument('AI'), ops);
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(r.verification).toEqual({ ok: true, problems: [] });
    expect(sheet(r.doc).labels).toEqual([]);
    expect(netOf(r.doc, 'R1.2').id).toBe(netOf(r.doc, 'C1.1').id);
    expect(netOf(r.doc, 'R1.2').pins.map((p) => `${p.reference}.${p.pinNumber}`).sort()).toEqual(['C1.1', 'R1.2', 'R2.1']);
    // No wire passes through a part's body.
    const conn = buildConnectivity(r.doc, library);
    expect(runErc(r.doc, conn, library).filter((d) => d.severity !== 'info')).toEqual([]);
  });

  it('wires into a net that is already drawn (adding a part to Example A)', () => {
    const base = getExample('dc-resistor')!.build(library);
    const r = apply(base, [
      op({ type: 'add_component', component: 'resistor', reference: 'R2', parameters: [{ name: 'resistance', value: '2k' }] }),
      op({ type: 'connect', from: 'R2.1', to: 'R1.1' }),
      op({ type: 'connect', from: 'R2.2', to: 'GND' }),
    ]);
    expect(r.verification).toEqual({ ok: true, problems: [] });
    expect(sheet(r.doc).labels.length).toBe(sheet(base).labels.length);
    expect(netOf(r.doc, 'R2.1').id).toBe(netOf(r.doc, 'V1.1').id);
  });

  it('"net:<automatic name>" joins that existing net (it is not a new label)', () => {
    const base = getExample('dc-resistor')!.build(library);
    const auto = buildConnectivity(base, library).nets.find((n) => n.nameSource === 'auto')!;
    expect(auto).toBeDefined();
    const r = apply(base, [op({ type: 'add_component', component: 'resistor', reference: 'R2', parameters: [] }), op({ type: 'connect', from: 'R2.1', to: `net:${auto.name}` })]);
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(r.verification).toEqual({ ok: true, problems: [] });
    expect(netOf(r.doc, 'R2.1').pins.map((p) => p.pinId)).toEqual(expect.arrayContaining(auto.pins.map((p) => p.pinId)));
    expect(sheet(r.doc).labels.length).toBe(sheet(base).labels.length);
  });

  it('falls back to matching labels when a pin is off the grid (no clean route)', () => {
    let doc = createEmptyDocument('AI');
    doc = placeComponent(doc, library, doc.schematic.activeSheetId, 'resistor', { x: 5, y: 3 }).doc; // off-grid R1
    const r = apply(doc, [op({ type: 'add_component', component: 'resistor', reference: 'R2', parameters: [] }), op({ type: 'connect', from: 'R1.1', to: 'R2.1' })]);
    expect(r.verification).toEqual({ ok: true, problems: [] });
    expect(netOf(r.doc, 'R1.1').id).toBe(netOf(r.doc, 'R2.1').id);
    expect(sheet(r.doc).labels.length).toBe(2);
  });

  it('a ground symbol added as a part but never connected is taken out again', () => {
    const r = apply(createEmptyDocument('AI'), [...LED_OPS.slice(0, 3), op({ type: 'add_component', component: 'ground', reference: 'GND' }), ...LED_OPS.slice(3)]);
    expect(r.verification).toEqual({ ok: true, problems: [] });
    expect(r.results[3]!.summary).toMatch(/^Skip GND\S* — Ground: not connected to anything/);
    const grounds = sheet(r.doc).components.filter((c) => c.type === 'ground');
    expect(grounds.length).toBe(2); // one per grounded pin (D1.K, V1.-), none left floating
    const conn = buildConnectivity(r.doc, library);
    for (const g of grounds) expect(conn.netById.get(conn.pinNet.get(g.pins[0]!.id)!)!.pins.length).toBeGreaterThan(1);
  });

  it('still refuses to join two differently named nets through a chain of connections', () => {
    const r = apply(createEmptyDocument('AI'), [
      op({ type: 'add_component', component: 'resistor', reference: 'R1', parameters: [] }),
      op({ type: 'add_component', component: 'resistor', reference: 'R2', parameters: [] }),
      op({ type: 'connect', from: 'R1.1', to: 'R2.1' }),
      op({ type: 'connect', from: 'R1.1', to: 'GND' }),
      op({ type: 'connect', from: 'R2.1', to: 'power:VCC' }),
    ]);
    expect(r.results.map((x) => x.ok)).toEqual([true, true, true, true, false]);
    expect(r.results[4]!.error).toMatch(/already on net GND/);
    expect(r.verification.ok).toBe(true);
  });
});
