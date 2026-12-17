import { createEmptyDocument, defaultFirmware, type FirmwareProject, type Point, type ProjectDocument, type Rotation } from '@circuitforge/core-model';
import type { ComponentLibrary } from '@circuitforge/component-library';
import { produce } from 'immer';
import { addLabel, addProbe, addWirePath, placeComponent } from './operations';

/**
 * Bundled demonstration projects (docs/STATUS.md, "Required demonstration
 * projects"). They are built through the same editing operations the UI uses,
 * so their geometry is canonical.
 */

export interface ExampleProject {
  id: string;
  name: string;
  description: string;
  /** What the simulation should show, for documentation and tests. */
  expected: string;
  build(library: ComponentLibrary): ProjectDocument;
}

class Builder {
  doc: ProjectDocument;
  readonly sheetId: string;

  constructor(
    private readonly library: ComponentLibrary,
    name: string,
    description: string,
  ) {
    this.doc = createEmptyDocument(name, description);
    this.sheetId = this.doc.schematic.activeSheetId;
  }

  part(type: string, x: number, y: number, rotation: Rotation = 0, properties: Record<string, string> = {}): this {
    this.doc = placeComponent(this.doc, this.library, this.sheetId, type, { x, y }, { rotation, properties }).doc;
    return this;
  }

  wire(...points: [number, number][]): this {
    this.doc = addWirePath(this.doc, this.sheetId, points.map(([x, y]): Point => ({ x, y }))).doc;
    return this;
  }

  label(name: string, x: number, y: number): this {
    this.doc = addLabel(this.doc, this.sheetId, name, { x, y }).doc;
    return this;
  }

  probe(kind: 'voltage' | 'current', x: number, y: number): this {
    this.doc = addProbe(this.doc, this.sheetId, kind, { x, y }).doc;
    return this;
  }

  /** Firmware for the microcontroller with this reference (defaults to the Blink sketch). */
  firmware(reference: string, patch: Partial<Omit<FirmwareProject, 'componentId'>> = {}): this {
    const component = this.doc.schematic.sheets.flatMap((s) => s.components).find((c) => c.reference === reference);
    if (!component) throw new Error(`No component ${reference}`);
    this.doc = { ...this.doc, firmware: [...this.doc.firmware, { ...defaultFirmware(component.id), ...patch }] };
    return this;
  }

  simulation(patch: (sim: ProjectDocument['simulation']) => void): this {
    this.doc = produce(this.doc, (d) => {
      patch(d.simulation);
    });
    return this;
  }
}

/** Example G's sketch: North–South and East–West take turns, with yellow and an all-red clearance. */
export const TRAFFIC_LIGHTS_SKETCH = `// Four-way intersection: North-South and East-West take turns.
// Every street has its own red, yellow and green LED: pin -> 220 ohm -> LED -> GND.

const int RED = 0, YELLOW = 1, GREEN = 2;

// Pins of each street's lights: red, yellow, green.
const int NORTH[3] = {2, 3, 4};
const int EAST[3] = {5, 6, 7};
const int SOUTH[3] = {8, 9, 10};
const int WEST[3] = {11, 12, 13};

// Phase lengths in milliseconds.
const unsigned long GREEN_MS = 5000;
const unsigned long YELLOW_MS = 2000;
const unsigned long ALL_RED_MS = 1000;

// Light one lamp of a street and switch its other two off.
void show(const int street[3], int light) {
  for (int i = 0; i < 3; i++) {
    digitalWrite(street[i], i == light ? HIGH : LOW);
  }
}

void phase(const char *name, int northSouth, int eastWest, unsigned long ms) {
  show(NORTH, northSouth);
  show(SOUTH, northSouth);
  show(EAST, eastWest);
  show(WEST, eastWest);
  Serial.println(name);
  delay(ms);
}

void setup() {
  for (int pin = 2; pin <= 13; pin++) {
    pinMode(pin, OUTPUT);
  }
  Serial.begin(9600);
  Serial.println("Traffic lights started");
}

void loop() {
  phase("North-South green, East-West red", GREEN, RED, GREEN_MS);
  phase("North-South yellow, East-West red", YELLOW, RED, YELLOW_MS);
  phase("All red", RED, RED, ALL_RED_MS);
  phase("East-West green, North-South red", RED, GREEN, GREEN_MS);
  phase("East-West yellow, North-South red", RED, YELLOW, YELLOW_MS);
  phase("All red", RED, RED, ALL_RED_MS);
}
`;

/** Example G's streets and the Uno pins of their red, yellow and green lights (as in the sketch). */
export const TRAFFIC_LIGHTS_STREETS = [
  { street: 'NORTH', pins: ['D2', 'D3', 'D4'] },
  { street: 'EAST', pins: ['D5', 'D6', 'D7'] },
  { street: 'SOUTH', pins: ['D8', 'D9', 'D10'] },
  { street: 'WEST', pins: ['D11', 'D12', 'D13'] },
] as const;
const LIGHTS = [
  { name: 'RED', color: 'red' },
  { name: 'YELLOW', color: 'yellow' },
  { name: 'GREEN', color: 'green' },
] as const;

/**
 * Example G: an Uno drives twelve LEDs, red / yellow / green for each street
 * of a four-way intersection. Each pin gets a net label (alternating stub
 * lengths keep the labels apart); each street is a row of three
 * label → 220 Ω → LED → ground chains, labelled the same.
 */
function buildTrafficLights(lib: ComponentLibrary): ProjectDocument {
  const b = new Builder(lib, 'Example G — Four-way traffic lights', 'An Arduino Uno runs the traffic lights of a four-way intersection: a red, yellow and green LED per street.');
  b.part('arduino_uno', 0, 0).part('ground', -120, -50).wire([-100, -70], [-120, -70], [-120, -50]);
  TRAFFIC_LIGHTS_STREETS.forEach(({ street, pins }, row) => {
    pins.forEach((pin, i) => {
      const n = Number(pin.slice(1));
      const y = -100 + n * 10; // the Uno's digital header: D0 at y = -100, 10 units apart
      const end = n % 2 === 0 ? 140 : 240;
      b.wire([100, y], [end, y]).label(`${street}_${LIGHTS[i]!.name}`, end, y);
      const x0 = 440 + i * 200;
      const y0 = -150 + row * 120;
      b.wire([x0 - 80, y0], [x0, y0])
        .label(`${street}_${LIGHTS[i]!.name}`, x0 - 80, y0)
        .part('resistor', x0 + 30, y0, 0, { resistance: '220' })
        .wire([x0 + 60, y0], [x0 + 90, y0])
        .part('led', x0 + 90, y0 + 30, 90, { color: LIGHTS[i]!.color })
        .part('ground', x0 + 90, y0 + 60);
    });
  });
  return b.firmware('U1', { files: [{ name: 'traffic_lights.ino', content: TRAFFIC_LIGHTS_SKETCH }], mainFile: 'traffic_lights.ino' }).simulation((s) => {
    s.activeAnalysis = 'digital';
    s.digital.stopTime = '17';
  }).doc;
}

export const EXAMPLES: ExampleProject[] = [
  {
    id: 'dc-resistor',
    name: 'Example A — 5 V across 1 kΩ',
    description: 'A 5 V DC source driving a 1 kΩ resistor. Run the operating point analysis.',
    expected: 'V(R1) = 5 V, I(R1) = 5 mA, P(R1) = 25 mW',
    build: (lib) =>
      new Builder(lib, 'Example A — 5 V across 1 kΩ', 'A 5 V DC source driving a 1 kΩ resistor.')
        .part('dc_voltage_source', 0, 0, 0, { voltage: '5' })
        .part('resistor', 120, 0, 90, { resistance: '1k' })
        .part('ground', 0, 60)
        .wire([0, -30], [0, -60], [120, -60], [120, -30])
        .wire([0, 30], [0, 60], [120, 60], [120, 30])
        .probe('voltage', 60, -60)
        .probe('current', 120, -30).doc,
  },
  {
    id: 'rc-charging',
    name: 'Example B — RC charging',
    description: 'A 0→5 V step charges a 1 µF capacitor through 1 kΩ (τ = 1 ms). Run the transient analysis.',
    expected: 'V(C1) reaches 63.2 % of 5 V (3.16 V) at t = τ = 1 ms and 99.3 % at 5 ms',
    build: (lib) =>
      new Builder(lib, 'Example B — RC charging', 'A 0→5 V step charges 1 µF through 1 kΩ (τ = 1 ms).')
        .part('pulse_voltage_source', 0, 0, 0, { v1: '0', v2: '5', delay: '0', rise: '1n', fall: '1n', width: '1', period: '2' })
        .part('resistor', 60, -60, 0, { resistance: '1k' })
        .part('capacitor', 140, 0, 90, { capacitance: '1u' })
        .part('ground', 0, 60)
        .wire([0, -30], [0, -60], [30, -60])
        .wire([90, -60], [140, -60], [140, -20])
        .wire([140, 20], [140, 60], [0, 60], [0, 30])
        .label('VOUT', 100, -60)
        .probe('voltage', 0, -30)
        .probe('voltage', 140, -30)
        .simulation((s) => {
          s.activeAnalysis = 'tran';
          s.tran = { tstop: '5m', tstep: '5u', tstart: '0', uic: false };
        }).doc,
  },
  {
    id: 'voltage-divider',
    name: 'Example C — Voltage divider',
    description: 'Two equal 10 kΩ resistors divide 10 V. Run the operating point analysis.',
    expected: 'V(VMID) = 5 V, I = 0.5 mA',
    build: (lib) =>
      new Builder(lib, 'Example C — Voltage divider', 'Two equal 10 kΩ resistors divide 10 V.')
        .part('dc_voltage_source', 0, 0, 0, { voltage: '10' })
        .part('resistor', 120, -40, 90, { resistance: '10k' })
        .part('resistor', 120, 40, 90, { resistance: '10k' })
        .part('ground', 0, 100)
        .wire([0, -30], [0, -100], [120, -100], [120, -70])
        .wire([120, -10], [120, 10])
        .wire([120, 70], [120, 100], [0, 100], [0, 30])
        .label('VMID', 120, 0)
        .probe('voltage', 120, 0).doc,
  },
  {
    id: 'led-current',
    name: 'LED with current-limiting resistor',
    description: '5 V drives a red LED through 220 Ω. Try the DC sweep of V1 to see the diode knee.',
    expected: 'I(D1) ≈ 14 mA, V(D1) ≈ 1.9 V; the LED is drawn lit',
    build: (lib) =>
      new Builder(lib, 'LED with current-limiting resistor', '5 V drives a red LED through 220 Ω.')
        .part('dc_voltage_source', 0, 0, 0, { voltage: '5' })
        .part('resistor', 70, -60, 0, { resistance: '220' })
        .part('led', 160, 0, 90, { color: 'red' })
        .part('ground', 0, 60)
        .wire([0, -30], [0, -60], [40, -60])
        .wire([100, -60], [160, -60], [160, -30])
        .wire([160, 30], [160, 60], [0, 60], [0, 30])
        .probe('voltage', 160, -60)
        .probe('current', 160, -30)
        .simulation((s) => {
          s.dc = { source: 'V1', start: '0', stop: '5', step: '0.05' };
        }).doc,
  },
];

EXAMPLES.push(
  {
    id: 'and-gate-led',
    name: 'Example D — AND gate truth table',
    description:
      'Two logic switches drive an AND gate. The output lights a logic indicator and, through the digital→analog interface, a real LED with a 330 Ω resistor. Run the Logic analysis (live mode lets you click the switches), or the operating point to see the LED current from ngspice.',
    expected: 'Output and LED are on only for A = 1, B = 1 (LED ≈ 8 mA from 5 V through 50 Ω + 330 Ω)',
    build: (lib) =>
      new Builder(lib, 'Example D — AND gate truth table', 'Two switches, an AND gate, a logic indicator and an LED.')
        .part('logic_switch', -100, -40)
        .part('logic_switch', -100, 40)
        .part('and_gate', 0, 0)
        .part('logic_indicator', 110, -40, 0, { color: 'green' })
        .part('resistor', 110, 0, 0, { resistance: '330' })
        .part('led', 170, 30, 90, { color: 'red' })
        .part('ground', 170, 60)
        .wire([-70, -40], [-50, -40], [-50, -10], [-30, -10])
        .wire([-70, 40], [-50, 40], [-50, 10], [-30, 10])
        .wire([30, 0], [80, 0])
        .wire([80, 0], [80, -40])
        .wire([140, 0], [170, 0])
        .label('Y', 50, 0)
        .simulation((s) => {
          s.activeAnalysis = 'digital';
          s.digital.stopTime = '1';
        }).doc,
  },
  {
    id: 'arduino-blink',
    name: 'Example F — ATmega328P blinking LED',
    description:
      'An Arduino Uno runs the Blink sketch: D13 drives a 220 Ω resistor and a red LED. Open the Firmware tab and press Run: the sketch is compiled by the real Arduino toolchain and executed by the ATmega328P emulator; the board’s L LED and the external LED follow D13, and the serial monitor shows the sketch’s output.',
    expected: 'D13 toggles every 500 ms (delay() on Timer0); while high the LED carries ≈ 11 mA (ngspice operating point, 5 V behind 50 Ω + 220 Ω); serial prints "Blink started"',
    build: (lib) =>
      new Builder(lib, 'Example F — ATmega328P blinking LED', 'Arduino Uno blinking an LED on D13 through 220 Ω.')
        .part('arduino_uno', 0, 0)
        .part('resistor', 260, 30, 0, { resistance: '220' })
        .part('led', 320, 60, 90, { color: 'red' })
        .part('ground', 320, 90)
        .part('ground', -120, -50)
        .wire([100, 30], [230, 30])
        .wire([290, 30], [320, 30])
        .wire([-100, -70], [-120, -70], [-120, -50])
        .label('LED_DRIVE', 120, 30)
        .firmware('U1')
        .simulation((s) => {
          s.activeAnalysis = 'digital';
          s.digital.stopTime = '3';
        }).doc,
  },
  {
    id: 'traffic-lights',
    name: 'Example G — Four-way traffic lights',
    description:
      'An Arduino Uno runs the traffic lights of a four-way intersection: each street has a red, yellow and green LED with a 220 Ω resistor, on D2–D13. North–South and East–West take turns (green 5 s, yellow 2 s, then 1 s all red). Open the Firmware tab and press Run: the sketch is compiled and executed by the ATmega328P emulator, the LEDs follow it, and the serial monitor names each phase.',
    expected:
      'North–South green with East–West red for 5 s, North–South yellow for 2 s, all red for 1 s, then the same for East–West (a 16 s cycle); each lit LED carries ≈ 11 mA (5 V behind 50 Ω + 220 Ω); serial prints "Traffic lights started" and each phase',
    build: buildTrafficLights,
  },
  {
    id: 'binary-counter',
    name: 'Binary counter (clock + counter)',
    description: 'A 2 Hz clock drives a 4-bit counter whose outputs light four indicators. Start the live logic simulation to watch it count, or run it and read the timing diagram.',
    expected: 'Q0 toggles every 0.5 s, Q1 every 1 s, Q2 every 2 s, Q3 every 4 s',
    build: (lib) =>
      new Builder(lib, 'Binary counter (clock + counter)', 'A clocked 4-bit counter with indicators.')
        .part('clock_source', -100, -20, 0, { frequency: '2' })
        .part('counter_4bit', 0, 0)
        .part('logic_indicator', 150, -50, 0, { color: 'yellow' })
        .part('logic_indicator', 150, -20, 0, { color: 'yellow' })
        .part('logic_indicator', 150, 10, 0, { color: 'yellow' })
        .part('logic_indicator', 150, 40, 0, { color: 'yellow' })
        .wire([-70, -20], [-40, -20])
        .wire([40, -20], [60, -20], [60, -50], [120, -50])
        .wire([40, -10], [80, -10], [80, -20], [120, -20])
        .wire([40, 0], [100, 0], [100, 10], [120, 10])
        .wire([40, 10], [50, 10], [50, 40], [120, 40])
        .simulation((s) => {
          s.activeAnalysis = 'digital';
          s.digital.stopTime = '8';
        }).doc,
  },
);

export function getExample(id: string): ExampleProject | undefined {
  return EXAMPLES.find((e) => e.id === id);
}
