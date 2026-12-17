import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ARDUINO_BLINK_SKETCH, type ProjectDocument } from '@circuitforge/core-model';
import { library, UNO_GPIO } from '@circuitforge/component-library';
import { HIGH, LOW, toChar } from '@circuitforge/digital-simulator';
import { buildCircuitIR, buildConnectivity, buildDigitalCircuit, getExample, placeComponent, addWirePath } from '@circuitforge/schematic-engine';
import { ARDUINO_UNO } from './boards';
import { MixedSimulator } from './cosim';

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../../../tests/fixtures/firmware/${name}`, import.meta.url)), 'utf8');
const MS = 1e9;

const exampleF = () => getExample('arduino-blink')!.build(library);
const withAnalysis = (doc: ProjectDocument, a: ProjectDocument['simulation']['activeAnalysis']) => ({ ...doc, simulation: { ...doc.simulation, activeAnalysis: a } });

describe('Example F — ATmega328P blinking LED, end to end', () => {
  it('the bundled sketch is the one the fixture was compiled from', () => {
    expect(fixture('example_f.ino')).toBe(ARDUINO_BLINK_SKETCH);
    expect(exampleF().firmware[0]!.files[0]!.content).toBe(ARDUINO_BLINK_SKETCH);
  });

  it('the board pin order matches the emulator board definition', () => {
    expect([...UNO_GPIO]).toEqual(ARDUINO_UNO.pins.map((p) => p.name));
  });

  it('the schematic becomes an emulated Uno whose D13 net is a digital → analog interface', () => {
    const doc = exampleF();
    const build = buildDigitalCircuit(doc, buildConnectivity(doc, library), library);
    expect(build.diagnostics).toEqual([]);
    expect(build.mcus.map((m) => [m.reference, m.board, m.target])).toEqual([['U1', 'uno', 'atmega328p']]);
    expect(build.bridges.map((b) => [b.name, b.mcuPins])).toEqual([['LED_DRIVE', ['U1.D13']]]);
    const device = build.spec!.devices.find((d) => d.kind === 'external')!;
    expect(device.kind === 'external' && device.pins.length).toBe(20);
  });

  it('runs the compiled sketch against the circuit: LED_DRIVE toggles every 500 ms, serial says "Blink started"', () => {
    const doc = exampleF();
    const build = buildDigitalCircuit(doc, buildConnectivity(doc, library), library);
    const sim = new MixedSimulator(build.spec!, [{ device: 'U1', board: 'uno', hex: fixture('example_f.hex') }]);
    sim.runUntil(1600 * MS);
    const h = sim.digital.netHistory(build.bridges[0]!.index);
    expect(h.values.map(toChar).join('')).toBe('Z01010');
    expect((h.times[3]! - h.times[2]!) / MS).toBeCloseTo(500, 0);
    expect((h.times[4]! - h.times[3]!) / MS).toBeCloseTo(500, 0);
    expect(sim.takeSerial('U1').chunks.map((c) => c.text).join('')).toBe('Blink started\r\n');
  });

  it('an analog analysis refuses firmware-driven pins unless live levels are given', () => {
    const doc = withAnalysis(exampleF(), 'op');
    const conn = buildConnectivity(doc, library);
    expect(buildCircuitIR(doc, conn, library).diagnostics.map((d) => d.code)).toEqual(['MCU_ANALOG']);
    const netId = buildDigitalCircuit(doc, conn, library).bridges[0]!.netId;
    for (const [level, volts] of [[1, 5], [0, 0]] as const) {
      const build = buildCircuitIR(doc, conn, library, { bridgeLevels: { [netId]: level } });
      expect(build.diagnostics).toEqual([]);
      const source = build.ir!.elements.find((e) => e.name === build.bindings.bridges![netId]);
      expect(source && source.kind === 'V' && source.dc).toBe(volts);
    }
    expect(buildCircuitIR(doc, conn, library, { bridgeLevels: {} }).diagnostics.map((d) => d.code)).toEqual(['BRIDGE_LEVEL_MISSING']);
    expect(buildCircuitIR(doc, conn, library, { bridgeLevels: { [netId]: 1, 'net:nope': 0 } }).diagnostics.map((d) => d.code)).toEqual(['BRIDGE_LEVEL_UNKNOWN']);
    expect(buildCircuitIR(withAnalysis(doc, 'tran'), conn, library, { bridgeLevels: { [netId]: 1 } }).diagnostics.map((d) => d.code)).toContain('INVALID_ANALYSIS');
  });

  it('the board 5V pin powers analog parts as a 5 V source; a switch on an input pin is not a driver conflict', () => {
    let doc = withAnalysis(exampleF(), 'op');
    const sheet = doc.schematic.activeSheetId;
    // R2 from 5V (-100,-100) to ground; SW1 on D2 (100,-80).
    doc = placeComponent(doc, library, sheet, 'resistor', { x: -170, y: -100 }, { properties: { resistance: '1k' } }).doc;
    doc = addWirePath(doc, sheet, [{ x: -140, y: -100 }, { x: -100, y: -100 }]).doc;
    doc = placeComponent(doc, library, sheet, 'ground', { x: -220, y: -80 }).doc;
    doc = addWirePath(doc, sheet, [{ x: -200, y: -100 }, { x: -220, y: -100 }, { x: -220, y: -80 }]).doc;
    doc = placeComponent(doc, library, sheet, 'logic_switch', { x: 150, y: -120 }).doc;
    doc = addWirePath(doc, sheet, [{ x: 180, y: -120 }, { x: 190, y: -120 }, { x: 190, y: -80 }, { x: 100, y: -80 }]).doc;
    const conn = buildConnectivity(doc, library);
    const digital = buildDigitalCircuit(doc, conn, library);
    expect(digital.diagnostics).toEqual([]);
    const ir = buildCircuitIR(doc, conn, library, { bridgeLevels: { [digital.bridges[0]!.netId]: 0 } });
    expect(ir.diagnostics).toEqual([]);
    expect(ir.ir!.elements.find((e) => e.name === 'V_U1_5V')).toMatchObject({ kind: 'V', dc: 5 });
    void HIGH;
    void LOW;
  });
});
