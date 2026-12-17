/** Library messages for packages/component-library/src/devices.ts (same shape as `library.components`). */
const ledColors = { red: 'Red (Vf ≈ 1.9 V @ 10 mA)', yellow: 'Yellow (Vf ≈ 2.0 V @ 10 mA)', green: 'Green (Vf ≈ 2.1 V @ 10 mA)', blue: 'Blue (Vf ≈ 3.0 V @ 10 mA)', white: 'White (Vf ≈ 3.1 V @ 10 mA)' };

export const devices = {
  schottky: {
    name: 'Schottky diode',
    description: 'Generic small Schottky diode (1N5819 / BAT54 class): low forward voltage, ≈0.3 V at 10 mA and ≈0.37 V at 100 mA; 40 V breakdown.',
    simulationModel: 'SPICE D element, generic Schottky model',
  },
  push_button: {
    name: 'Push button',
    description:
      'Momentary push button (normally open, like a 6 mm tactile switch). Modeled as a resistor: on-resistance while pressed, off-resistance when released. Choose Pressed or Released and re-run the simulation.',
    simulationModel: 'SPICE R element (Ron while pressed, Roff when released)',
    params: {
      state: { label: 'State' },
      ron: { label: 'On resistance', description: 'Contact resistance while pressed (tactile switches: ≤ 100 mΩ).' },
      roff: { label: 'Off resistance', description: 'Insulation resistance when released (tactile switches: ≥ 100 MΩ).' },
    },
    options: {
      state: { released: 'Released (open)', pressed: 'Pressed (closed)' },
    },
  },
  switch_spdt: {
    name: 'Switch (SPDT)',
    description:
      'Single-pole double-throw (changeover) switch: COM connects to throw A or throw B. Modeled as two resistors: on-resistance to the selected throw, off-resistance to the other. Change the position and re-run the simulation.',
    simulationModel: 'Two SPICE R elements from COM (Ron to the selected throw, Roff to the other) behind a 0 V source that measures the COM current',
    params: {
      position: { label: 'Position' },
      ron: { label: 'On resistance' },
      roff: { label: 'Off resistance' },
    },
    options: {
      position: { A: 'A (COM–A closed)', B: 'B (COM–B closed)' },
    },
  },
  seven_segment_cc: {
    name: 'Common-cathode 7-segment LED display',
    description:
      'Single-digit 0.56" LED seven-segment display, common cathode: eight LEDs (a–g, dp) whose cathodes join at CC (pins 3 and 8). Drive a segment high through a resistor, with CC to ground. Each segment is a generic LED model of the chosen color.',
    simulationModel:
      'Eight SPICE D elements (generic LED model of the chosen color) from the segment pins to the common cathode, behind a 0 V source that measures the common current',
    params: {
      color: { label: 'Color' },
    },
    options: {
      color: ledColors,
    },
  },
  seven_segment_ca: {
    name: 'Common-anode 7-segment LED display',
    description:
      'Single-digit 0.56" LED seven-segment display, common anode: eight LEDs (a–g, dp) whose anodes join at CA (pins 3 and 8). Connect CA to the supply and pull a segment low through a resistor. Each segment is a generic LED model of the chosen color.',
    simulationModel:
      'Eight SPICE D elements (generic LED model of the chosen color) from the common anode to the segment pins, behind a 0 V source that measures the common current',
    params: {
      color: { label: 'Color' },
    },
    options: {
      color: ledColors,
    },
  },
};
