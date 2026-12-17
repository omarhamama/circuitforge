import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createEmptyDocument, type ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { aiOperation as op, AiReplySchema, applyAiOperations, type AiOperation } from '../ai-edits';
import { componentCatalogForAi, describeCircuitForAi } from '../ai-context';
import { buildConnectivity } from '../connectivity';
import { buildDigitalCircuit } from '../digital';
import { runErc } from '../erc';
import { getExample } from '../examples';
import { buildCircuitIR } from '../netlist';
import { addWirePath } from '../operations';

const apply = (doc: ProjectDocument, ops: AiOperation[]) => applyAiOperations(doc, library, ops);
const netOf = (doc: ProjectDocument, pin: string) => {
  const conn = buildConnectivity(doc, library);
  const [ref, number] = pin.split('.');
  const c = doc.schematic.sheets.flatMap((s) => s.components).find((x) => x.reference === ref)!;
  const p = c.pins.find((x) => x.number === number || x.name === number)!;
  return conn.netById.get(conn.pinNet.get(p.id)!)!;
};

/** "A 5 V source across a 1 kΩ resistor" as the assistant would propose it. */
const DIVIDER_OPS: AiOperation[] = [
  op({ type: 'add_component', component: 'dc_voltage_source', reference: 'V1', parameters: [{ name: 'voltage', value: '5' }] }),
  op({ type: 'add_component', component: 'resistor', reference: 'R1', parameters: [{ name: 'resistance', value: '1k' }] }),
  op({ type: 'connect', from: 'V1.+', to: 'R1.1' }),
  op({ type: 'connect', from: 'R1.2', to: 'GND' }),
  op({ type: 'connect', from: 'V1.2', to: 'GND' }),
  op({ type: 'set_analysis', analysis: 'op' }),
];

describe('applyAiOperations', () => {
  it('builds a simulatable circuit from operations alone: parts laid out, nets made with stubs and labels', () => {
    const result = apply(createEmptyDocument('AI'), DIVIDER_OPS);
    expect(result.results.map((r) => [r.ok, r.error])).toEqual(DIVIDER_OPS.map(() => [true, null]));
    expect(result.verification).toEqual({ ok: true, problems: [] });
    const conn = buildConnectivity(result.doc, library);
    expect(runErc(result.doc, conn, library)).toEqual([]);
    expect(netOf(result.doc, 'V1.1').id).toBe(netOf(result.doc, 'R1.1').id);
    expect(netOf(result.doc, 'R1.2').isGround).toBe(true);
    expect(netOf(result.doc, 'V1.2').isGround).toBe(true);
    const build = buildCircuitIR(result.doc, conn, library);
    expect(build.diagnostics).toEqual([]);
    expect(build.ir!.elements.map((e) => `${e.kind}:${e.kind === 'V' ? e.dc : e.kind === 'R' ? e.resistance : ''}`).sort()).toEqual(['R:1000', 'V:5']);
    // No coordinates were given: the parts don't overlap.
    const [v1, r1] = result.doc.schematic.sheets[0]!.components.filter((c) => c.type !== 'ground');
    expect(v1!.position).not.toEqual(r1!.position);
  });

  it('parts go to the right of what is already drawn, and a taken reference is renamed for the rest of the batch', () => {
    const base = getExample('dc-resistor')!.build(library);
    const right = Math.max(...base.schematic.sheets[0]!.components.map((c) => c.position.x));
    const result = apply(base, [
      op({ type: 'add_component', component: 'resistor', reference: 'R1', parameters: [{ name: 'resistance', value: '4k7' }] }),
      op({ type: 'connect', from: 'R1.1', to: 'net:TAP' }),
    ]);
    expect(result.results.every((r) => r.ok)).toBe(true);
    expect(result.references).toEqual({ R1: 'R2' });
    expect(result.results[0]!.summary).toContain('R1 was taken');
    const r2 = result.doc.schematic.sheets[0]!.components.find((c) => c.reference === 'R2')!;
    expect(r2.properties.resistance).toBe('4k7');
    expect(r2.position.x).toBeGreaterThan(right);
    expect(netOf(result.doc, 'R2.1').name).toBe('TAP');
    expect(netOf(result.doc, 'R1.1').name).not.toBe('TAP'); // the original R1 is untouched
  });

  it('rejects invalid operations with reasons, skips dependent ones, and leaves the document untouched by them', () => {
    const base = createEmptyDocument('AI');
    const result = apply(base, [
      op({ type: 'add_component', component: 'ne555', reference: 'U1' }),
      op({ type: 'connect', from: 'U1.7', to: 'GND' }),
      op({ type: 'add_component', component: 'resistor', reference: 'R1', parameters: [{ name: 'ohms', value: '1k' }] }),
      op({ type: 'add_component', component: 'resistor', reference: 'R2', parameters: [{ name: 'resistance', value: 'banana' }] }),
      op({ type: 'add_component', component: 'led', reference: 'D1' }),
      op({ type: 'connect', from: 'D1.X', to: 'GND' }),
      op({ type: 'connect', from: 'D1.A', to: 'D1.1' }),
      op({ type: 'set_analysis', analysis: 'tran', parameters: [{ name: 'duration', value: '1' }] }),
      op({ type: 'set_parameter', reference: 'D1', name: 'color', value: 'ultraviolet' }),
      op({ type: 'set_firmware', reference: 'D1', name: 'sketch.ino', value: 'void setup(){}' }),
    ]);
    const errors = result.results.map((r) => r.error);
    expect(errors[0]).toMatch(/"ne555" is not in the component library/);
    expect(errors[1]).toMatch(/there is no part U1/);
    expect(errors[2]).toMatch(/no parameter "ohms".*resistance/);
    expect(errors[3]).toMatch(/resistance "banana"/);
    expect(errors[4]).toBeNull();
    expect(errors[5]).toMatch(/D1 has no pin "X"; its pins are 1 \(A\), 2 \(K\)/);
    expect(errors[6]).toMatch(/can't connect D1.A to itself/);
    expect(errors[7]).toMatch(/tran has no setting "duration"/);
    expect(errors[8]).toMatch(/Choose one of/);
    expect(errors[9]).toMatch(/not a microcontroller/);
    // Only the LED was added.
    expect(result.doc.schematic.sheets[0]!.components.map((c) => c.reference)).toEqual(['D1']);
    expect(result.doc.simulation).toEqual(base.simulation);
  });

  it('a ground symbol added as a part and wired to is ground, not an unintended connection', () => {
    const result = apply(createEmptyDocument('AI'), [
      op({ type: 'add_component', component: 'dc_voltage_source', reference: 'V1' }),
      op({ type: 'add_component', component: 'resistor', reference: 'R1' }),
      op({ type: 'add_component', component: 'ground', reference: 'GND1' }),
      op({ type: 'add_component', component: 'power_port', reference: 'P1', parameters: [{ name: 'net', value: 'VCC' }] }),
      op({ type: 'connect', from: 'V1.1', to: 'P1.1' }),
      op({ type: 'connect', from: 'R1.1', to: 'power:VCC' }),
      op({ type: 'connect', from: 'V1.2', to: 'GND1.1' }),
      op({ type: 'connect', from: 'R1.2', to: 'GND' }),
    ]);
    expect(result.results.filter((r) => !r.ok)).toEqual([]);
    expect(result.verification).toEqual({ ok: true, problems: [] });
    expect(netOf(result.doc, 'V1.1').id).toBe(netOf(result.doc, 'R1.1').id);
    expect(netOf(result.doc, 'V1.2').isGround).toBe(true);
  });

  it('refuses to merge two different named nets', () => {
    const result = apply(createEmptyDocument('AI'), [
      op({ type: 'add_component', component: 'resistor', reference: 'R1' }),
      op({ type: 'connect', from: 'R1.1', to: 'net:A' }),
      op({ type: 'connect', from: 'R1.2', to: 'net:B' }),
      op({ type: 'connect', from: 'R1.1', to: 'R1.2' }),
      op({ type: 'connect', from: 'R1.1', to: 'GND' }),
    ]);
    expect(result.results.map((r) => r.ok)).toEqual([true, true, true, false, false]);
    expect(result.results[3]!.error).toMatch(/already on different nets \(A, B\)/);
    expect(result.results[4]!.error).toMatch(/on net A, not ground/);
    expect(result.verification.ok).toBe(true);
  });

  it('a stub never lands on existing connection points (verification proves nothing else got joined)', () => {
    let doc = apply(createEmptyDocument('AI'), [op({ type: 'add_component', component: 'resistor', reference: 'R1' })]).doc;
    const r1 = doc.schematic.sheets[0]!.components[0]!;
    const pin1 = r1.pins.find((p) => p.number === '1')!.position;
    // A wire whose end sits exactly where the first stub would end (20 units out to the left).
    doc = addWirePath(doc, doc.schematic.activeSheetId, [{ x: pin1.x - 20, y: pin1.y }, { x: pin1.x - 20, y: pin1.y - 40 }]).doc;
    const result = apply(doc, [op({ type: 'connect', from: 'R1.1', to: 'net:IN' })]);
    expect(result.results[0]!.ok).toBe(true);
    expect(result.verification).toEqual({ ok: true, problems: [] });
    expect(netOf(result.doc, 'R1.1').name).toBe('IN');
    expect(netOf(result.doc, 'R1.1').wireIds).toHaveLength(1); // only its own stub, not the nearby wire
  });

  it('power ports, digital parts, and firmware for a microcontroller board', () => {
    const digital = apply(createEmptyDocument('AI'), [
      op({ type: 'add_component', component: 'logic_switch', reference: 'SW1' }),
      op({ type: 'add_component', component: 'logic_indicator', reference: 'L1', parameters: [{ name: 'color', value: 'green' }] }),
      op({ type: 'connect', from: 'SW1.Y', to: 'L1.A' }),
      op({ type: 'add_component', component: 'resistor', reference: 'R1' }),
      op({ type: 'connect', from: 'R1.1', to: 'power:VCC' }),
      op({ type: 'set_analysis', analysis: 'digital', parameters: [{ name: 'stopTime', value: '2' }] }),
    ]);
    expect(digital.results.every((r) => r.ok)).toBe(true);
    expect(digital.verification.ok).toBe(true);
    expect(netOf(digital.doc, 'R1.1').nameSource).toBe('power');
    const build = buildDigitalCircuit(digital.doc, buildConnectivity(digital.doc, library), library);
    expect(build.spec).not.toBeNull();
    expect(digital.doc.simulation.digital.stopTime).toBe('2');

    const sketch = 'void setup() { pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, millis() / 250 % 2); }\n';
    const exF = getExample('arduino-blink')!.build(library);
    const fw = apply(exF, [op({ type: 'set_firmware', reference: 'U1', name: 'fast_blink.ino', value: sketch })]);
    expect(fw.results[0]!.ok).toBe(true);
    expect(fw.doc.firmware[0]!.mainFile).toBe('fast_blink.ino');
    expect(fw.doc.firmware[0]!.files).toEqual([{ name: 'fast_blink.ino', content: sketch }]);
    // A board added by the assistant gets the Blink sketch, like one placed by hand.
    const board = apply(createEmptyDocument('AI'), [op({ type: 'add_component', component: 'arduino_uno', reference: 'U1' })]);
    expect(board.doc.firmware).toHaveLength(1);
  });

  it('the reply schema is strict JSON-schema friendly (flat, all fields required) and rejects junk', () => {
    const schema = z.toJSONSchema(AiReplySchema) as unknown as { properties: { operations: { items: { required: string[]; properties: object } } } };
    const item = schema.properties.operations.items;
    expect(item.required.sort()).toEqual(Object.keys(item.properties).sort());
    expect(AiReplySchema.safeParse({ message: 'ok', operations: [{ type: 'explode' }] }).success).toBe(false);
    expect(AiReplySchema.safeParse({ message: 'ok', operations: [op({ type: 'remove_component', reference: 'R1' })] }).success).toBe(true);
  });
});

describe('assistant context', () => {
  it('the catalog lists every placeable part with exact ids, parameter keys and pins', () => {
    const catalog = componentCatalogForAi(library);
    expect(catalog).toContain('- resistor — Resistor [ref R; analog (ngspice)] params: resistance Ω = 1k');
    expect(catalog).toContain('pins: 1 A, 2 K');
    expect(catalog).toContain('- arduino_uno —');
    expect(catalog).toContain('- ground —');
    expect(catalog).not.toMatch(/ne555/);
  });

  it('describes parts, pin nets and the analysis from real connectivity', () => {
    const doc = getExample('dc-resistor')!.build(library);
    const text = describeCircuitForAi(doc, buildConnectivity(doc, library), library, { results: 'I(R1) = 5 mA' });
    expect(text).toMatch(/- R1: resistor \(Resistor\) resistance=1k/);
    expect(text).toMatch(/- V1: dc_voltage_source .* pins 1\(\+\)→\w+, 2\(-\)→GND/);
    expect(text).toContain('Active analysis: DC operating point');
    expect(text).toContain('Latest results:\nI(R1) = 5 mA');
  });
});
