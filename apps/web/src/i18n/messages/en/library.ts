import { analogIcs } from './library-parts/analog-ics';
import { devices } from './library-parts/devices';
import { logicIcs } from './library-parts/logic-ics';
/**
 * The component library, its categories and the example projects in the
 * interface language (read through the helpers in i18n/domain.ts). English is
 * the library's own text: library.test.ts checks it against
 * packages/component-library and the examples, and that every component,
 * parameter, option, category and example has an entry in every language.
 *
 * Per component: name, description, the model descriptions shown in the
 * library and properties panels (`simulationModel` for ngspice,
 * `logicModel` for the logic simulator), parameter labels / descriptions and
 * enum option labels (`options[param][value]`).
 */
export const library = {
  categories: {
    passive: 'Passive',
    sources: 'Sources',
    semiconductors: 'Semiconductors',
    'analog-ics': 'Analog ICs',
    control: 'Switches',
    connectors: 'Connectors',
    logic: 'Logic gates',
    'logic-ics': 'Logic ICs',
    sequential: 'Flip-flops & counters',
    'digital-io': 'Digital I/O',
    microcontrollers: 'Microcontrollers',
    'power-symbols': 'Power & Ground',
    imported: 'Imported parts',
  },
  components: {
    resistor: {
      name: 'Resistor',
      description: 'Ideal linear resistor.',
      simulationModel: 'SPICE R element',
      params: {
        resistance: { label: 'Resistance' },
        tolerance: { label: 'Tolerance' },
      },
    },
    potentiometer: {
      name: 'Potentiometer',
      description: 'Three-terminal variable resistor. Wiper position 0 = at pin 1, 1 = at pin 2.',
      simulationModel: 'Two SPICE R elements split at the wiper (minimum 1 mΩ each)',
      params: {
        resistance: { label: 'Total resistance' },
        position: { label: 'Wiper position (0–1)' },
      },
    },
    capacitor: {
      name: 'Capacitor',
      description: 'Ideal non-polarized capacitor.',
      simulationModel: 'SPICE C element',
      params: {
        capacitance: { label: 'Capacitance' },
        ic: { label: 'Initial voltage', description: 'Used by transient analysis when "Use initial conditions" is enabled.' },
      },
    },
    capacitor_polarized: {
      name: 'Polarized capacitor',
      description: 'Electrolytic/tantalum capacitor. Pin 1 is positive. Modeled as an ideal capacitor (no polarity effects).',
      simulationModel: 'SPICE C element',
      params: {
        capacitance: { label: 'Capacitance' },
        ic: { label: 'Initial voltage', description: 'Used by transient analysis when "Use initial conditions" is enabled.' },
      },
    },
    inductor: {
      name: 'Inductor',
      description: 'Ideal inductor.',
      simulationModel: 'SPICE L element',
      params: {
        inductance: { label: 'Inductance' },
        ic: { label: 'Initial current' },
      },
    },
    dc_voltage_source: {
      name: 'DC voltage source',
      description: 'Ideal DC voltage source. Pin 1 (+) is positive.',
      simulationModel: 'SPICE V element (DC)',
      params: {
        voltage: { label: 'Voltage' },
      },
    },
    battery: {
      name: 'Battery',
      description: 'DC voltage source with series internal resistance. Pin 1 (+) is positive.',
      simulationModel: 'SPICE V element in series with an R element',
      params: {
        voltage: { label: 'Voltage' },
        resistance: { label: 'Internal resistance' },
      },
    },
    sine_voltage_source: {
      name: 'Sine voltage source',
      description: 'Sinusoidal voltage source: V(t) = offset + amplitude·sin(2π·f·(t−delay) + phase). DC value equals the offset.',
      simulationModel: 'SPICE V element with SIN() waveform',
      params: {
        amplitude: { label: 'Amplitude' },
        frequency: { label: 'Frequency' },
        offset: { label: 'DC offset' },
        delay: { label: 'Delay' },
        damping: { label: 'Damping factor' },
        phase: { label: 'Phase' },
        acMagnitude: { label: 'AC magnitude', description: 'Small-signal magnitude for AC analysis (planned).' },
      },
    },
    pulse_voltage_source: {
      name: 'Pulse voltage source',
      description: 'Periodic pulse/square-wave source. DC value equals the initial level.',
      simulationModel: 'SPICE V element with PULSE() waveform',
      params: {
        v1: { label: 'Initial level' },
        v2: { label: 'Pulsed level' },
        delay: { label: 'Delay' },
        rise: { label: 'Rise time' },
        fall: { label: 'Fall time' },
        width: { label: 'Pulse width' },
        period: { label: 'Period' },
      },
    },
    dc_current_source: {
      name: 'DC current source',
      description: 'Ideal DC current source. The arrow shows conventional current: it leaves the source at pin 1.',
      simulationModel: 'SPICE I element (DC)',
      params: {
        current: { label: 'Current' },
      },
    },
    diode: {
      name: 'Diode',
      description: 'Generic small-signal silicon diode (≈0.7 V at 10 mA).',
      simulationModel: 'SPICE D element, generic silicon model',
      params: {
        model: { label: 'Model' },
      },
      options: {
        model: { generic: 'Generic silicon' },
      },
    },
    zener: {
      name: 'Zener diode',
      description: 'Zener diode with configurable breakdown voltage (generic model).',
      simulationModel: 'SPICE D element with BV set to the Zener voltage',
      params: {
        breakdown: { label: 'Zener voltage' },
      },
    },
    led: {
      name: 'LED',
      description: 'Light-emitting diode (generic model per color). Lights up when the simulated forward current exceeds 0.5 mA.',
      simulationModel: 'SPICE D element, generic LED model for the chosen color',
      params: {
        color: { label: 'Color' },
      },
      options: {
        color: { red: 'Red (Vf ≈ 1.9 V @ 10 mA)', yellow: 'Yellow (Vf ≈ 2.0 V @ 10 mA)', green: 'Green (Vf ≈ 2.1 V @ 10 mA)', blue: 'Blue (Vf ≈ 3.0 V @ 10 mA)', white: 'White (Vf ≈ 3.1 V @ 10 mA)' },
      },
    },
    npn: {
      name: 'NPN transistor',
      description: 'Generic small-signal NPN bipolar transistor (Gummel–Poon).',
      simulationModel: 'SPICE Q element, generic NPN model',
      params: {
        beta: { label: 'Current gain (BF)' },
      },
    },
    pnp: {
      name: 'PNP transistor',
      description: 'Generic small-signal PNP bipolar transistor (Gummel–Poon).',
      simulationModel: 'SPICE Q element, generic PNP model',
      params: {
        beta: { label: 'Current gain (BF)' },
      },
    },
    switch_spst: {
      name: 'Switch (SPST)',
      description: 'Single-pole single-throw switch. Modeled as a resistor: on-resistance when closed, off-resistance when open. Toggle the state and re-run the simulation.',
      simulationModel: 'SPICE R element (Ron when closed, Roff when open)',
      params: {
        state: { label: 'State' },
        ron: { label: 'On resistance' },
        roff: { label: 'Off resistance' },
      },
      options: {
        state: { open: 'Open', closed: 'Closed' },
      },
    },
    connector_1x02: {
      name: 'Connector 1×2',
      description: '2-pin connector (pin header or terminal block). Only a connection point in simulation: add a source to power the circuit.',
      simulationModel: 'Connection only (no electrical element)',
    },
    connector_1x03: {
      name: 'Connector 1×3',
      description: '3-pin connector (pin header). Only a connection point in simulation: add a source to power the circuit.',
      simulationModel: 'Connection only (no electrical element)',
    },
    connector_1x04: {
      name: 'Connector 1×4',
      description: '4-pin connector (pin header). Only a connection point in simulation: add a source to power the circuit.',
      simulationModel: 'Connection only (no electrical element)',
    },
    ground: {
      name: 'Ground',
      description: 'Circuit ground (0 V reference, SPICE node 0). Every simulated circuit needs one.',
    },
    power_port: {
      name: 'Power port',
      description: 'Names a global power net (e.g. VCC, +5V). It does not supply voltage — connect a source to the net.',
      params: {
        net: { label: 'Net name' },
      },
    },
    and_gate: {
      name: 'AND gate',
      description: 'Two-input AND gate.',
      logicModel: '4-state AND with inertial delay',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
      },
    },
    nand_gate: {
      name: 'NAND gate',
      description: 'Two-input NAND gate.',
      logicModel: '4-state NAND with inertial delay',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
      },
    },
    or_gate: {
      name: 'OR gate',
      description: 'Two-input OR gate.',
      logicModel: '4-state OR with inertial delay',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
      },
    },
    nor_gate: {
      name: 'NOR gate',
      description: 'Two-input NOR gate.',
      logicModel: '4-state NOR with inertial delay',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
      },
    },
    xor_gate: {
      name: 'XOR gate',
      description: 'Two-input XOR gate.',
      logicModel: '4-state XOR with inertial delay',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
      },
    },
    xnor_gate: {
      name: 'XNOR gate',
      description: 'Two-input XNOR gate.',
      logicModel: '4-state XNOR with inertial delay',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
      },
    },
    not_gate: {
      name: 'NOT gate (inverter)',
      description: 'Logic inverter.',
      logicModel: '4-state inverter with inertial delay',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
      },
    },
    buffer_gate: {
      name: 'Buffer',
      description: 'Non-inverting logic buffer.',
      logicModel: '4-state buffer with inertial delay',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
      },
    },
    tristate_buffer: {
      name: 'Tri-state buffer',
      description: 'Buffer with active-high enable; the output is high-impedance (Z) when disabled. Several can share a bus.',
      logicModel: '4-state tri-state buffer (Z when disabled, X when enable is unknown)',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
      },
    },
    d_flipflop: {
      name: 'D flip-flop',
      description: 'Rising-edge D flip-flop with active-low asynchronous preset and clear (like one half of a 74HC74). Unconnected PRE/CLR are inactive.',
      logicModel: '4-state D flip-flop, rising edge, async PRE/CLR',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
        initial: { label: 'Power-up state' },
      },
      options: {
        initial: { '0': '0 (cleared)', '1': '1 (set)', X: 'Unknown (X) until clocked or reset' },
      },
    },
    jk_flipflop: {
      name: 'JK flip-flop',
      description: 'Rising-edge JK flip-flop (00 hold, 01 reset, 10 set, 11 toggle) with active-low asynchronous preset and clear.',
      logicModel: '4-state JK flip-flop, rising edge, async PRE/CLR',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
        initial: { label: 'Power-up state' },
      },
      options: {
        initial: { '0': '0 (cleared)', '1': '1 (set)', X: 'Unknown (X) until clocked or reset' },
      },
    },
    counter_4bit: {
      name: '4-bit counter',
      description: 'Synchronous 4-bit binary up-counter: counts on rising CLK edges while EN is high; active-low asynchronous clear; TC is high while the count is 15. Unconnected EN counts, unconnected CLR is inactive.',
      logicModel: '4-state synchronous 4-bit counter',
      params: {
        delay: { label: 'Propagation delay', description: 'Inertial delay: input pulses shorter than this are filtered out.' },
        initial: { label: 'Power-up state' },
      },
      options: {
        initial: { '0': '0', X: 'Unknown (X) until cleared' },
      },
    },
    clock_source: {
      name: 'Clock generator',
      description: 'Digital clock: low until the start delay, then high for duty × period and low for the rest of each period.',
      logicModel: 'Ideal digital clock',
      params: {
        frequency: { label: 'Frequency' },
        duty: { label: 'Duty cycle (0–1)' },
        delay: { label: 'Start delay' },
      },
    },
    logic_switch: {
      name: 'Logic switch',
      description: 'Toggle switch that drives a solid 0 or 1. Click it while a live logic simulation runs to flip it.',
      logicModel: 'Interactive logic source',
      params: {
        state: { label: 'State' },
      },
      options: {
        state: { '0': '0 (low)', '1': '1 (high)' },
      },
    },
    logic_button: {
      name: 'Push button (logic)',
      description: 'Momentary button: outputs the released level, and the opposite level while you hold it down during a live logic simulation. "Open" makes it a button to ground that floats when released — use it with a pull-up (a microcontroller INPUT_PULLUP pin or a pull-up part).',
      logicModel: 'Interactive momentary logic source',
      params: {
        released: { label: 'Level when released' },
      },
      options: {
        released: { '0': '0 (pressed = 1)', '1': '1 (pressed = 0)', Z: 'Open (pressed = 0, to ground)' },
      },
    },
    logic_high: {
      name: 'Logic HIGH',
      description: 'Ties a net to logic 1.',
      logicModel: 'Constant logic level',
    },
    logic_low: {
      name: 'Logic LOW',
      description: 'Ties a net to logic 0.',
      logicModel: 'Constant logic level',
    },
    pull_up: {
      name: 'Pull-up resistor (logic)',
      description: 'Weakly pulls a net high; any active output overrides it. Keeps released buses and open inputs at a defined level.',
      logicModel: 'Weak (resistive) logic driver',
    },
    pull_down: {
      name: 'Pull-down resistor (logic)',
      description: 'Weakly pulls a net low; any active output overrides it. Keeps released buses and open inputs at a defined level.',
      logicModel: 'Weak (resistive) logic driver',
    },
    logic_indicator: {
      name: 'Logic indicator',
      description: 'Lights when its input is 1 during logic simulation (an ideal logic probe: it draws no current). Shows X in red and Z hollow.',
      logicModel: 'Logic probe (input only)',
      params: {
        color: { label: 'Color' },
      },
      options: {
        color: { red: 'Red', green: 'Green', yellow: 'Yellow', blue: 'Blue' },
      },
    },
    seven_segment: {
      name: 'Seven-segment display',
      description: 'Logic-level seven-segment display: a segment lights when its input is 1 (ideal, draws no current).',
      logicModel: 'Logic display (inputs only)',
      params: {
        color: { label: 'Color' },
      },
      options: {
        color: { red: 'Red', green: 'Green', yellow: 'Yellow', blue: 'Blue' },
      },
    },
    arduino_uno: {
      name: 'Arduino Uno (ATmega328P)',
      description: 'Arduino Uno R3 board. Its ATmega328P runs your firmware (Arduino sketch or AVR C, compiled by the real toolchain) in an AVR emulator, driving and reading the circuit through D0–D13 and A0–A5. The on-board L LED follows D13.',
      simulationModel: 'Board supplies: ideal 5 V and 3.3 V sources referenced to GND (GPIO pins are simulated by the AVR emulator)',
      logicModel: 'ATmega328P running its firmware in the AVR emulator (avr8js); supplies are ideal rails',
      params: {
        ledColor: { label: 'L LED color' },
      },
      options: {
        ledColor: { red: 'Red', green: 'Green', yellow: 'Yellow', blue: 'Blue' },
      },
    },
    ...analogIcs,
    ...devices,
    ...logicIcs,
  },
  /** Example projects and the other templates of /api/v1/templates (`expected`: what the simulation shows). */
  examples: {
    blank: { name: 'Blank project', description: 'An empty schematic sheet.' },
    'dc-resistor': {
      name: 'Example A — 5 V across 1 kΩ',
      description: 'A 5 V DC source driving a 1 kΩ resistor. Run the operating point analysis.',
      expected: 'V(R1) = 5 V, I(R1) = 5 mA, P(R1) = 25 mW',
    },
    'rc-charging': {
      name: 'Example B — RC charging',
      description: 'A 0→5 V step charges a 1 µF capacitor through 1 kΩ (τ = 1 ms). Run the transient analysis.',
      expected: 'V(C1) reaches 63.2 % of 5 V (3.16 V) at t = τ = 1 ms and 99.3 % at 5 ms',
    },
    'voltage-divider': {
      name: 'Example C — Voltage divider',
      description: 'Two equal 10 kΩ resistors divide 10 V. Run the operating point analysis.',
      expected: 'V(VMID) = 5 V, I = 0.5 mA',
    },
    'led-current': {
      name: 'LED with current-limiting resistor',
      description: '5 V drives a red LED through 220 Ω. Try the DC sweep of V1 to see the diode knee.',
      expected: 'I(D1) ≈ 14 mA, V(D1) ≈ 1.9 V; the LED is drawn lit',
    },
    'and-gate-led': {
      name: 'Example D — AND gate truth table',
      description: 'Two logic switches drive an AND gate. The output lights a logic indicator and, through the digital→analog interface, a real LED with a 330 Ω resistor. Run the Logic analysis (live mode lets you click the switches), or the operating point to see the LED current from ngspice.',
      expected: 'Output and LED are on only for A = 1, B = 1 (LED ≈ 8 mA from 5 V through 50 Ω + 330 Ω)',
    },
    'arduino-blink': {
      name: 'Example F — ATmega328P blinking LED',
      description: 'An Arduino Uno runs the Blink sketch: D13 drives a 220 Ω resistor and a red LED. Open the Firmware tab and press Run: the sketch is compiled by the real Arduino toolchain and executed by the ATmega328P emulator; the board’s L LED and the external LED follow D13, and the serial monitor shows the sketch’s output.',
      expected: 'D13 toggles every 500 ms (delay() on Timer0); while high the LED carries ≈ 11 mA (ngspice operating point, 5 V behind 50 Ω + 220 Ω); serial prints "Blink started"',
    },
    'traffic-lights': {
      name: 'Example G — Four-way traffic lights',
      description: 'An Arduino Uno runs the traffic lights of a four-way intersection: each street has a red, yellow and green LED with a 220 Ω resistor, on D2–D13. North–South and East–West take turns (green 5 s, yellow 2 s, then 1 s all red). Open the Firmware tab and press Run: the sketch is compiled and executed by the ATmega328P emulator, the LEDs follow it, and the serial monitor names each phase.',
      expected: 'North–South green with East–West red for 5 s, North–South yellow for 2 s, all red for 1 s, then the same for East–West (a 16 s cycle); each lit LED carries ≈ 11 mA (5 V behind 50 Ω + 220 Ω); serial prints "Traffic lights started" and each phase',
    },
    'binary-counter': {
      name: 'Binary counter (clock + counter)',
      description: 'A 2 Hz clock drives a 4-bit counter whose outputs light four indicators. Start the live logic simulation to watch it count, or run it and read the timing diagram.',
      expected: 'Q0 toggles every 0.5 s, Q1 every 1 s, Q2 every 2 s, Q3 every 4 s',
    },
    'led-pcb': {
      name: 'Example E — LED PCB',
      description: 'J1 power input, R1 330 Ω and D1 LED placed and routed on a 30 × 20 mm two-layer board. Open the PCB tab and run DRC.',
      expected: 'DRC: 0 errors, 0 unrouted connections; the schematic simulates with V1 (≈ 9 mA LED current)',
    },
  },
  /** Model source notes (metadata.modelSource), keyed by the library's English text. */
  modelSources: {
    'None: an imported part has no simulation model': 'None: an imported part has no simulation model',
    'Generic approximate model by CircuitForge (not a vendor model)': 'Generic approximate model by CircuitForge (not a vendor model)',
    'ATmega328P instruction-level emulation by avr8js (MIT, Wokwi); firmware compiled with arduino-cli / avr-gcc': 'ATmega328P instruction-level emulation by avr8js (MIT, Wokwi); firmware compiled with arduino-cli / avr-gcc',
    'CircuitForge 4-state logic model (ideal timing, no setup/hold checks)': 'CircuitForge 4-state logic model (ideal timing, no setup/hold checks)',
    'Ideal SPICE primitive': 'Ideal SPICE primitive',
    'None: a connector is a connection point': 'None: a connector is a connection point',
  },
};
