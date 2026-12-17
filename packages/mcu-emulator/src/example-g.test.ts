import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { library } from '@circuitforge/component-library';
import { toChar } from '@circuitforge/digital-simulator';
import { buildCircuitIR, buildConnectivity, buildDigitalCircuit, getExample, TRAFFIC_LIGHTS_SKETCH, TRAFFIC_LIGHTS_STREETS } from '@circuitforge/schematic-engine';
import { MixedSimulator } from './cosim';

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../../../tests/fixtures/firmware/${name}`, import.meta.url)), 'utf8');
const MS = 1e9;
const exampleG = () => getExample('traffic-lights')!.build(library);

describe('Example G — four-way traffic lights, end to end', () => {
  it('the bundled sketch is the one the fixture was compiled from', () => {
    expect(fixture('traffic_lights.ino')).toBe(TRAFFIC_LIGHTS_SKETCH);
    expect(exampleG().firmware[0]!.files[0]!.content).toBe(TRAFFIC_LIGHTS_SKETCH);
  });

  it('every street has a red, yellow and green LED, each on its own Uno pin through 220 Ω', () => {
    const doc = exampleG();
    const conn = buildConnectivity(doc, library);
    const build = buildDigitalCircuit(doc, conn, library);
    expect(build.diagnostics).toEqual([]);
    expect(build.bridges.map((b) => [b.name, b.mcuPins])).toEqual(
      TRAFFIC_LIGHTS_STREETS.flatMap(({ street, pins }) => ['RED', 'YELLOW', 'GREEN'].map((light, i) => [`${street}_${light}`, [`U1.${pins[i]}`]])),
    );
    const components = doc.schematic.sheets[0]!.components;
    const ref = (id: string) => components.find((c) => c.id === id)!;
    for (const net of conn.nets.filter((n) => /^(NORTH|EAST|SOUTH|WEST)_/.test(n.name))) {
      // Pin → resistor → LED anode; the cathode is on ground.
      const resistor = ref(net.pins.find((p) => p.reference.startsWith('R'))!.componentId);
      expect(resistor.properties.resistance).toBe('220');
      const anodeNet = conn.nets.find((n) => n.pins.some((p) => p.componentId === resistor.id && p.pinNumber === '2'))!;
      const led = ref(anodeNet.pins.find((p) => p.reference.startsWith('D'))!.componentId);
      expect(led.properties.color).toBe(net.name.split('_')[1]!.toLowerCase());
      const cathodeNet = conn.nets.find((n) => n.pins.some((p) => p.componentId === led.id && p.pinName === 'K'))!;
      expect(cathodeNet.name).toBe('GND');
    }
  });

  it('runs the compiled sketch: North–South and East–West take turns with yellow and an all-red clearance', { timeout: 60_000 }, () => {
    const doc = exampleG();
    const build = buildDigitalCircuit(doc, buildConnectivity(doc, library), library);
    const sim = new MixedSimulator(build.spec!, [{ device: 'U1', board: 'uno', hex: fixture('traffic_lights.hex') }]);
    sim.runUntil(16_500 * MS);
    const level = (name: string, ms: number) => {
      const h = sim.digital.netHistory(build.bridges.find((b) => b.name === name)!.index);
      let value = h.values[0]!;
      for (let i = 0; i < h.times.length && h.times[i]! <= ms * MS; i++) value = h.values[i]!;
      return toChar(value);
    };
    /** The lit lamp of each street at a moment: "G", "Y", "R" (or "-" when none, "!" when several). */
    const lights = (ms: number) =>
      TRAFFIC_LIGHTS_STREETS.map(({ street }) => {
        const on = (['RED', 'YELLOW', 'GREEN'] as const).filter((l) => level(`${street}_${l}`, ms) === '1');
        return on.length === 1 ? on[0]![0] : on.length === 0 ? '-' : '!';
      }).join('');
    // Streets in order North, East, South, West.
    expect([500, 4_900, 5_500, 6_900, 7_500, 8_500, 12_900, 13_500, 14_900, 15_500, 16_200].map((t) => [t, lights(t)])).toEqual([
      [500, 'GRGR'],
      [4_900, 'GRGR'],
      [5_500, 'YRYR'],
      [6_900, 'YRYR'],
      [7_500, 'RRRR'],
      [8_500, 'RGRG'],
      [12_900, 'RGRG'],
      [13_500, 'RYRY'],
      [14_900, 'RYRY'],
      [15_500, 'RRRR'],
      [16_200, 'GRGR'],
    ]);
    expect(sim.takeSerial('U1').chunks.map((c) => c.text).join('')).toBe(
      [
        'Traffic lights started',
        'North-South green, East-West red',
        'North-South yellow, East-West red',
        'All red',
        'East-West green, North-South red',
        'East-West yellow, North-South red',
        'All red',
        'North-South green, East-West red',
        '',
      ].join('\r\n'),
    );
  });

  it('with the firmware’s levels, the analog side drives exactly the lit LEDs from 5 V', () => {
    // Live runs solve the analog side as DC operating points for the current levels.
    const example = exampleG();
    const doc = { ...example, simulation: { ...example.simulation, activeAnalysis: 'op' as const } };
    const conn = buildConnectivity(doc, library);
    const bridges = buildDigitalCircuit(doc, conn, library).bridges;
    // North–South green, East–West red.
    const lit = new Set(['NORTH_GREEN', 'SOUTH_GREEN', 'EAST_RED', 'WEST_RED']);
    const levels = Object.fromEntries(bridges.map((b) => [b.netId, lit.has(b.name) ? 1 : 0] as const));
    const build = buildCircuitIR(doc, conn, library, { bridgeLevels: levels });
    expect(build.diagnostics).toEqual([]);
    for (const b of bridges) {
      const source = build.ir!.elements.find((e) => e.name === build.bindings.bridges![b.netId]);
      expect(source && source.kind === 'V' && source.dc, b.name).toBe(lit.has(b.name) ? 5 : 0);
    }
  });
});
