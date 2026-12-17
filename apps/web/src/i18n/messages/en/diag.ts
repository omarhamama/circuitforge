import { plural } from '../types';

/**
 * Diagnostics by engine code: ERC, netlist and logic checks
 * (packages/schematic-engine), logic-simulator errors and PCB DRC
 * (packages/pcb-engine). An entry is a template, a plural, or variants keyed
 * by the diagnostic's `params.variant` (`default` when it has none).
 * Placeholders are the engine's `params`. English must give exactly the
 * engine's message (diag.test.ts runs the engines to check).
 *
 * Some codes have many variants built from shared phrases (a field × a
 * parse error, a pair of copper items); the helpers below build them the
 * same way in every language.
 */

type Texts = Record<string, string>;

/** `${prefix}${key}` → fill(text), for every entry of `texts`. */
export const variants = (prefix: string, texts: Texts, fill: (text: string) => string): Texts =>
  Object.fromEntries(Object.entries(texts).map(([key, text]) => [`${prefix}${key}`, fill(text)]));

/** `${prefix}${field}.${reason}` → fill(field label, reason text), for every field and reason. */
export const crossVariants = (prefix: string, fields: Texts, reasons: Texts, fill: (field: string, reason: string) => string): Texts =>
  Object.fromEntries(Object.entries(fields).flatMap(([field, label]) => Object.entries(reasons).map(([reason, text]) => [`${prefix}${field}.${reason}`, fill(label, text)])));

/**
 * How DRC messages name a copper item, by shape ("trackNoNet": a track
 * without a net). `{#Pad}` and `{#Net}` become `{aPad}`/`{aNet}` for the
 * first item and `{bPad}`/`{bNet}` for the second.
 */
export type ItemLabels = Record<'pad' | 'track' | 'trackNoNet' | 'via' | 'viaNoNet' | 'hole' | 'holeNoNet', string>;

const side = (labels: ItemLabels, s: 'a' | 'b'): Texts => Object.fromEntries(Object.entries(labels).map(([shape, text]) => [shape, text.replace(/#/g, s)]));

/** One variant per item shape (`pad`, `track`, …). */
export const itemVariants = (labels: ItemLabels, fill: (item: string) => string): Texts => variants('', side(labels, 'a'), fill);

/** One variant per pair of item shapes: `${prefix}.<shape a>.<shape b>`. */
export const pairVariants = (prefix: string, labels: ItemLabels, fill: (a: string, b: string) => string): Texts =>
  crossVariants(`${prefix}.`, side(labels, 'a'), side(labels, 'b'), fill);

/** Why a number was rejected (core-model parseEngineering; reasons from parseErrorDetail). */
const parse: Texts = {
  empty: 'Value is empty',
  tooLong: 'Value is too long',
  unknownPrefix: 'Unknown prefix "{prefix}"',
  notNumber: '"{input}" is not a number',
  unexpected: 'Unexpected "{rest}" in "{input}"',
  unexpectedUnit: 'Unexpected "{rest}" in "{input}" (unit: {unit})',
  outOfRange: '"{input}" is out of range',
  other: '{error}',
};

/** Why a parameter value was rejected in the editor (component-library checkParameterValue). */
const check: Texts = {
  ...parse,
  netName: 'Net names may contain letters, digits and _ + - . / (max 48)',
  chooseOne: 'Choose one of: {options}',
  required: '{label} is required',
  greaterThan: '{label} must be greater than {min}',
  atLeast: '{label} must be at least {min}',
  atMost: '{label} must be at most {max}',
};

/** Why a simulator rejected a parameter (ParameterError), after its label. */
const run: Texts = {
  ...parse,
  required: 'is required',
  greaterThan: 'must be greater than {min}',
  atLeast: 'must be at least {min}',
  atMost: 'must be at most {max}',
  notOption: '"{value}" is not a valid option',
  ledColor: 'Unknown LED color "{value}"',
};

/** Analysis settings that report parse errors as "<label>: <error>". */
const analysisFields: Texts = {
  sweepStart: 'Sweep start',
  sweepStop: 'Sweep stop',
  sweepStep: 'Sweep step',
  stopTime: 'Stop time',
  timeStep: 'Time step',
  startTime: 'Start time',
};

/** Digital → analog interface settings ("Digital interface: <label> <error>"). */
const interfaceFields: Texts = {
  vdd: 'logic-high voltage',
  outputResistance: 'output resistance',
  edgeTime: 'edge time',
};

const items: ItemLabels = {
  pad: 'pad {#Pad}',
  track: 'track ({#Net})',
  trackNoNet: 'track',
  via: 'via ({#Net})',
  viaNoNet: 'via',
  hole: 'hole ({#Net})',
  holeNoNet: 'hole',
};

export const diag = {
  // --- Schematic (ERC) ---
  UNKNOWN_COMPONENT: '{ref}: unknown component type "{type}"',
  PIN_GEOMETRY_MISMATCH: '{ref}: stored pin positions do not match the symbol',
  INVALID_PARAMETER: {
    // ERC: "R1: Resistance: <problem>"
    ...variants('', check, (text) => `{ref}: {label}: ${text}`),
    // Netlist / logic build: "R1: Resistance <problem>"
    ...variants('sim.', run, (text) => `{ref}: {label} ${text}`),
  },
  UNCONNECTED_PIN: {
    port: '{name} {ref} is not connected',
    pin: 'Pin {pin} is unconnected',
    namedPin: 'Pin {pin} ({pinName}) is unconnected',
  },
  UNUSED_JUNCTION: 'Junction is not on two or more wires',
  PROBE_UNCONNECTED: {
    voltage: 'Probe {probe} is not on a wire or pin',
    current: 'Current probe {probe} must sit on a component pin',
  },
  DUPLICATE_REFERENCE: {
    default: plural({ other: 'Duplicate reference {ref} ({count} components)' }),
    digital: 'Two digital parts are named {name}',
  },
  DANGLING_WIRE: 'Wire end is not connected to anything',
  NET_NAME_CONFLICT: plural({ other: 'Net {net} is also labeled {names}' }),
  SINGLE_PIN_NET: 'Net {net} connects to only one pin ({pin})',

  // --- Simulation netlist ---
  UNSUPPORTED_COMPONENT: '{ref} ({name}) has no simulation model',
  NOT_SIMULATED: '{ref} ({name}) is an imported part without a simulation model: it is left out of the simulation',
  DUPLICATE_ELEMENT: {
    shared: '{ref} and {other} map to the same SPICE element name "{element}" (references must differ case-insensitively)',
    invalid: '{ref}: "{element}" is not a valid SPICE element name',
  },
  MODEL_CONFLICT: 'Two different models are named {model}',
  MCU_ANALOG: plural({
    one: "{pins} drives analog parts. Firmware-driven pins can't feed an analog analysis yet: run the firmware live instead — the analog parts then follow it through DC operating points.",
    other: "{pins} drive analog parts. Firmware-driven pins can't feed an analog analysis yet: run the firmware live instead — the analog parts then follow it through DC operating points.",
  }),
  EMPTY_CIRCUIT: {
    default: 'The schematic has no simulatable components',
    digitalOnly: 'This circuit is digital only: choose the Logic analysis (analog analyses need analog parts)',
  },
  MISSING_GROUND: {
    default: 'No ground reference: place a Ground symbol and connect it to the circuit',
    unconnected: 'The ground symbol is not connected to any simulated component',
  },
  FLOATING_NODE: 'Floating node: net {net} connects to only one terminal ({pins})',
  VOLTAGE_LOOP: '{ref} closes a loop of voltage sources and/or inductors (singular circuit)',
  NO_DC_PATH: {
    default: 'Net {net} has no DC path to ground (only capacitors or current sources connect it). Add a path to ground or use initial conditions in transient analysis',
    initialConditions: 'Net {net} has no DC path to ground (only capacitors or current sources connect it)',
  },
  TOO_LARGE: plural({ other: 'The circuit has {count} SPICE elements (limit {limit})' }),
  INVALID_ANALYSIS: {
    ...crossVariants('', analysisFields, parse, (field, text) => `${field}: ${text}`),
    ...crossVariants('interface.', interfaceFields, { ...parse, positive: 'must be greater than 0' }, (field, text) => `Digital interface: ${field} ${text}`),
    'stopTime.positive': 'Stop time: must be greater than zero',
    logicInNgspice: 'Logic simulation runs in the logic simulator, not ngspice',
    sweepSource: 'DC sweep source "{source}" is not a voltage or current source in this circuit',
    sweepSourceMissing: 'Choose a source to sweep for the DC sweep analysis',
    sweepDirection: 'Sweep step must be non-zero and point from start toward stop',
    sweepPoints: plural({ other: 'DC sweep has {count} points (limit {limit}); increase the step' }),
    tranPositive: 'Stop time and time step must be greater than zero',
    tranStart: 'Start time must be between 0 and the stop time',
    tranPoints: plural({ other: 'Transient analysis would produce {count} points (limit {limit}); increase the time step' }),
    liveLevels: 'Live bridge levels can only be solved as a DC operating point',
  },
  BRIDGE_LEVEL_UNKNOWN: 'Net {net} is not a digital → analog interface in this circuit',
  BRIDGE_LEVEL_MISSING: 'No logic level given for net {net}',

  // --- Logic (digital parts and the digital → analog interface) ---
  SUPPLY_SHORT: plural({ other: 'Net {net} connects {pins} to a supply at a different level: that is a short circuit' }),
  ANALOG_TO_DIGITAL: plural({
    one: '{inputs} reads net {net}, which only analog parts drive. Analog → digital interfaces are not supported yet; drive the input from a logic part.',
    other: '{inputs} read net {net}, which only analog parts drive. Analog → digital interfaces are not supported yet; drive the input from a logic part.',
  }),
  UNDRIVEN_INPUT: plural({ one: '{inputs} is not driven and will read X', other: '{inputs} are not driven and will read X' }),
  MULTIPLE_DRIVERS: {
    default: plural({ other: 'Net {net} is driven by {drivers}; disagreeing drivers resolve to X' }),
    supply: plural({ other: 'Net {net} is driven by {drivers}, a supply rail; disagreeing drivers resolve to X' }),
  },
  CLOCK_NEEDS_TRAN: 'Clock generators drive analog parts here: use a transient analysis (an operating point needs a circuit that settles)',
  DIGITAL_OSCILLATION: 'Logic simulation stopped: Combinational loop does not settle: more than {limit} zero-delay updates at t = {time}',
  DIGITAL_EVENT_LIMIT: 'Logic simulation stopped: Event budget of {limit} exceeded at t = {time} (runaway oscillation or a very fast clock)',
  DIGITAL_NOT_STATIC: 'The digital circuit keeps changing, so it has no DC operating point; use a transient analysis',
  BRIDGE_UNKNOWN: {
    default: 'Digital output on net {net} is {value} at t = {time}, which has no defined voltage (set a power-up state or reset)',
    static: 'Digital output on net {net} settles at {value}, which has no defined voltage',
  },
  BRIDGE_TOO_BUSY: 'Net {net} switches too often to bridge into the analog simulation (shorten the analysis or slow the clock)',
  /** Logic-simulator run errors (DigitalSimulator `error.code` / `error.params`). */
  OSCILLATION: 'Combinational loop does not settle: more than {limit} zero-delay updates at t = {time}',
  EVENT_LIMIT: 'Event budget of {limit} exceeded at t = {time} (runaway oscillation or a very fast clock)',
  /**
   * A parameter value rejected in the properties panel, on its own
   * (component-library checkParameterValue: variant = `reason`, plus `params`).
   */
  PARAMETER_VALUE: variants('', check, (text) => text),

  // --- PCB design-rule check ---
  BOARD_OUTLINE: 'The board outline is not a valid closed shape',
  MISSING_FOOTPRINT: '{ref}: footprint "{footprint}" is not in the library',
  OUTSIDE_BOARD: '{ref} is not entirely on the board',
  COURTYARD_OVERLAP: '{a} and {b} courtyards overlap',
  TRACK_WIDTH: 'Track width {width} is below the minimum {min}',
  VIA_DIAMETER: 'Via diameter {diameter} is below {min}',
  VIA_DRILL: 'Via drill {drill} is below {min}',
  ANNULAR_RING: 'Via annular ring {ring} is below {min}',
  CLEARANCE: {
    ...pairVariants('touch', items, (a, b) => `${a} and ${b} touch, but one of them has no net`),
    ...pairVariants('gap', items, (a, b) => `Clearance {gap} between ${a} and ${b} is below {min}`),
  },
  SHORT: {
    ...pairVariants('items', items, (a, b) => `Short circuit: ${a} ({aNet}) touches ${b} ({bNet})`),
    nets: 'Copper connects nets {nets}',
  },
  HOLE_CLEARANCE: 'Holes are {gap} apart (minimum {min})',
  COPPER_OUTSIDE: {
    ...itemVariants(items, (item) => `${item} extends outside the board`),
    drill: 'A drilled hole is outside the board',
  },
  EDGE_CLEARANCE: itemVariants(items, (item) => `${item} is {gap} from the board edge (minimum {min})`),
  UNROUTED: plural({ one: 'Net {net}: {count} unrouted connection', other: 'Net {net}: {count} unrouted connections' }),
  DANGLING_TRACK: {
    default: 'Track end is not connected ({net})',
    noNet: 'Track end is not connected (no net)',
  },
  SILK_OVER_PAD: 'Silkscreen overlaps pad {pad}',
};
