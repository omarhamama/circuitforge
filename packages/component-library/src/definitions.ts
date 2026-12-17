import type { ModelCard } from '@circuitforge/shared-types';
import { ParameterError } from './types';
import type {
  ComponentDefinition,
  ComponentMetadata,
  PinDefinition,
  SpiceContext,
  SpiceContribution,
  SymbolPrimitive,
} from './types';

/**
 * Built-in component definitions.
 *
 * Symbols are original CircuitForge drawings. SPICE model parameters are
 * generic approximations chosen by CircuitForge (not vendor models); each
 * definition states this in `metadata.modelSource`.
 */

const ORIGINAL: ComponentMetadata = {
  symbolSource: 'CircuitForge original symbol',
  modelSource: 'Ideal SPICE primitive',
};

const GENERIC_MODEL = 'Generic approximate model by CircuitForge (not a vendor model)';

// ---------------------------------------------------------------------------
// Helpers

const pin = (
  number: string,
  name: string,
  x: number,
  y: number,
  toward: PinDefinition['toward'],
  length: number,
  electrical: PinDefinition['electrical'] = 'passive',
): PinDefinition => ({ number, name, position: { x, y }, toward, length, electrical });

const line = (...points: [number, number][]): SymbolPrimitive => ({ type: 'polyline', points });

function current(vector: string, scale: 1 | -1 = 1) {
  return { vector, scale };
}

/** Vector name of a saved device quantity, as ngspice reports it. */
function deviceCurrentVector(element: string, quantity: string): string {
  return `i(@${element.toLowerCase()}[${quantity}])`;
}

function twoTerminal(
  ctx: SpiceContext,
  kind: 'R' | 'C' | 'L',
  value: number,
  ic?: number,
  pins: [string, string] = ['1', '2'],
): SpiceContribution {
  const name = ctx.elementName(kind);
  const nodes: [string, string] = [ctx.node(pins[0]), ctx.node(pins[1])];
  const element =
    kind === 'R'
      ? { kind, name, nodes, resistance: value }
      : kind === 'C'
        ? { kind, name, nodes, capacitance: value, ...(ic !== undefined ? { ic } : {}) }
        : { kind, name, nodes, inductance: value, ...(ic !== undefined ? { ic } : {}) };
  const vector = deviceCurrentVector(name, 'i');
  return {
    elements: [element],
    models: [],
    saves: [{ device: name, quantity: 'i' }],
    pinCurrents: { [pins[0]]: current(vector, 1), [pins[1]]: current(vector, -1) },
  };
}

function diode(ctx: SpiceContext, model: ModelCard): SpiceContribution {
  const name = ctx.elementName('D');
  const vector = deviceCurrentVector(name, 'id');
  return {
    elements: [{ kind: 'D', name, nodes: [ctx.node('1'), ctx.node('2')], model: model.name }],
    models: [model],
    saves: [{ device: name, quantity: 'id' }],
    pinCurrents: { '1': current(vector, 1), '2': current(vector, -1) },
  };
}

function voltageSource(ctx: SpiceContext, element: Omit<Extract<SpiceContribution['elements'][number], { kind: 'V' }>, 'kind' | 'name' | 'nodes'>): SpiceContribution {
  const name = ctx.elementName('V');
  // ngspice i(vX) is the current flowing into the + terminal from the circuit.
  const vector = `i(${name.toLowerCase()})`;
  return {
    elements: [{ kind: 'V', name, nodes: [ctx.node('1'), ctx.node('2')], ...element }],
    models: [],
    saves: [],
    pinCurrents: { '1': current(vector, 1), '2': current(vector, -1) },
  };
}

const zigzag: SymbolPrimitive = line([-20, 0], [-17, -6], [-10, 6], [-3, -6], [3, 6], [10, -6], [17, 6], [20, 0]);
const sourceCircle: SymbolPrimitive = { type: 'circle', cx: 0, cy: 0, r: 16, fill: 'body' };
/**
 * Ideal sources are simulation parts. On a real board they become an input
 * connector for the external supply or signal, placed only when the user
 * chooses one (properties → Footprint).
 */
const SOURCE_CONNECTOR = {
  default: 'TerminalBlock_1x02_P5.08mm',
  alternatives: ['PinHeader_1x02_P2.54mm_Vertical'],
  optional: true,
  pinoutNote: 'Input connector for the external supply or signal: pad 1 = pin 1 (+), pad 2 = pin 2 (−)',
};

const verticalSourcePins = [
  pin('1', '+', 0, -30, 'down', 14, 'power_out'),
  pin('2', '-', 0, 30, 'up', 14, 'power_out'),
];

// ---------------------------------------------------------------------------
// Passive

const resistor: ComponentDefinition = {
  id: 'resistor',
  name: 'Resistor',
  category: 'passive',
  description: 'Ideal linear resistor.',
  keywords: ['resistor', 'r', 'ohm', 'passive'],
  kind: 'device',
  referencePrefix: 'R',
  symbol: { primitives: [zigzag], referencePosition: { x: 0, y: -14 }, valuePosition: { x: 0, y: 16 } },
  pins: [pin('1', '1', -30, 0, 'right', 10), pin('2', '2', 30, 0, 'left', 10)],
  parameters: [
    { key: 'resistance', label: 'Resistance', kind: 'quantity', unit: 'Ω', default: '1k', min: 0, minExclusive: true, affectsSimulation: true },
    { key: 'tolerance', label: 'Tolerance', kind: 'text', default: '5%', affectsSimulation: false },
  ],
  primaryParameter: 'resistance',
  simulation: {
    description: 'SPICE R element',
    build: (ctx) => twoTerminal(ctx, 'R', ctx.quantity('resistance')),
  },
  footprint: { default: 'R_0805_2012Metric', alternatives: ['R_0603_1608Metric', 'R_Axial_DIN0207_P10.16mm'] },
  metadata: ORIGINAL,
};

const potentiometer: ComponentDefinition = {
  id: 'potentiometer',
  name: 'Potentiometer',
  category: 'passive',
  description: 'Three-terminal variable resistor. Wiper position 0 = at pin 1, 1 = at pin 2.',
  keywords: ['potentiometer', 'pot', 'trimmer', 'variable resistor', 'rv'],
  kind: 'device',
  referencePrefix: 'RV',
  symbol: {
    primitives: [
      zigzag,
      line([0, -14], [0, -12]),
      { type: 'polyline', points: [[0, -7], [-3, -13], [3, -13]], closed: true, fill: 'stroke' },
    ],
    referencePosition: { x: -22, y: -14 },
    valuePosition: { x: 0, y: 16 },
  },
  pins: [pin('1', '1', -30, 0, 'right', 10), pin('2', '2', 30, 0, 'left', 10), pin('3', 'W', 0, -20, 'down', 6)],
  parameters: [
    { key: 'resistance', label: 'Total resistance', kind: 'quantity', unit: 'Ω', default: '10k', min: 0, minExclusive: true, affectsSimulation: true },
    { key: 'position', label: 'Wiper position (0–1)', kind: 'quantity', unit: '', default: '0.5', min: 0, max: 1, affectsSimulation: true },
  ],
  primaryParameter: 'resistance',
  simulation: {
    description: 'Two SPICE R elements split at the wiper (minimum 1 mΩ each)',
    build: (ctx) => {
      const total = ctx.quantity('resistance');
      const position = ctx.quantity('position');
      const a = Math.max(total * position, 1e-3);
      const b = Math.max(total * (1 - position), 1e-3);
      const nameA = ctx.elementName('R', 'A');
      const nameB = ctx.elementName('R', 'B');
      return {
        elements: [
          { kind: 'R', name: nameA, nodes: [ctx.node('1'), ctx.node('3')], resistance: a },
          { kind: 'R', name: nameB, nodes: [ctx.node('3'), ctx.node('2')], resistance: b },
        ],
        models: [],
        saves: [
          { device: nameA, quantity: 'i' },
          { device: nameB, quantity: 'i' },
        ],
        // Wiper current is a difference of two vectors and is not mapped yet.
        pinCurrents: {
          '1': current(deviceCurrentVector(nameA, 'i'), 1),
          '2': current(deviceCurrentVector(nameB, 'i'), -1),
        },
      };
    },
  },
  footprint: { default: 'Potentiometer_Bourns_3386P_Vertical', alternatives: [], pinMap: { Potentiometer_Bourns_3386P_Vertical: { '3': '2', '2': '3' } } },
  metadata: ORIGINAL,
};

const capacitorPins = [pin('1', '1', -20, 0, 'right', 16), pin('2', '2', 20, 0, 'left', 16)];
const capacitorParams: ComponentDefinition['parameters'] = [
  { key: 'capacitance', label: 'Capacitance', kind: 'quantity', unit: 'F', default: '1u', min: 0, minExclusive: true, affectsSimulation: true },
  {
    key: 'ic',
    label: 'Initial voltage',
    kind: 'quantity',
    unit: 'V',
    default: '',
    optional: true,
    description: 'Used by transient analysis when "Use initial conditions" is enabled.',
    affectsSimulation: true,
  },
];

const capacitor: ComponentDefinition = {
  id: 'capacitor',
  name: 'Capacitor',
  category: 'passive',
  description: 'Ideal non-polarized capacitor.',
  keywords: ['capacitor', 'c', 'farad', 'ceramic'],
  kind: 'device',
  referencePrefix: 'C',
  symbol: {
    primitives: [line([-4, -12], [-4, 12]), line([4, -12], [4, 12])],
    referencePosition: { x: 0, y: -18 },
    valuePosition: { x: 0, y: 20 },
  },
  pins: capacitorPins,
  parameters: capacitorParams,
  primaryParameter: 'capacitance',
  simulation: {
    description: 'SPICE C element',
    build: (ctx) => twoTerminal(ctx, 'C', ctx.quantity('capacitance'), ctx.optionalQuantity('ic')),
  },
  footprint: { default: 'C_0805_2012Metric', alternatives: ['C_0603_1608Metric', 'C_Disc_D5.0mm_W2.5mm_P5.00mm'] },
  metadata: ORIGINAL,
};

const capacitorPolarized: ComponentDefinition = {
  ...capacitor,
  id: 'capacitor_polarized',
  name: 'Polarized capacitor',
  description: 'Electrolytic/tantalum capacitor. Pin 1 is positive. Modeled as an ideal capacitor (no polarity effects).',
  keywords: ['electrolytic', 'polarized capacitor', 'tantalum', 'c'],
  symbol: {
    primitives: [
      line([-4, -12], [-4, 12]),
      { type: 'arc', cx: 16, cy: 0, r: 13, start: 157, end: 203 },
      { type: 'text', x: -11, y: -10, text: '+', size: 9 },
    ],
    referencePosition: { x: 0, y: -18 },
    valuePosition: { x: 0, y: 20 },
  },
  pins: [pin('1', '+', -20, 0, 'right', 16), pin('2', '-', 20, 0, 'left', 17)],
  footprint: { default: 'CP_Radial_D5.0mm_P2.00mm', alternatives: [] },
};

const inductor: ComponentDefinition = {
  id: 'inductor',
  name: 'Inductor',
  category: 'passive',
  description: 'Ideal inductor.',
  keywords: ['inductor', 'coil', 'choke', 'l', 'henry'],
  kind: 'device',
  referencePrefix: 'L',
  symbol: {
    primitives: [-15, -5, 5, 15].map((cx) => ({ type: 'arc', cx, cy: 0, r: 5, start: 180, end: 360 }) as SymbolPrimitive),
    referencePosition: { x: 0, y: -14 },
    valuePosition: { x: 0, y: 12 },
  },
  pins: [pin('1', '1', -30, 0, 'right', 10), pin('2', '2', 30, 0, 'left', 10)],
  parameters: [
    { key: 'inductance', label: 'Inductance', kind: 'quantity', unit: 'H', default: '10m', min: 0, minExclusive: true, affectsSimulation: true },
    { key: 'ic', label: 'Initial current', kind: 'quantity', unit: 'A', default: '', optional: true, affectsSimulation: true },
  ],
  primaryParameter: 'inductance',
  simulation: {
    description: 'SPICE L element',
    build: (ctx) => twoTerminal(ctx, 'L', ctx.quantity('inductance'), ctx.optionalQuantity('ic')),
  },
  footprint: { default: 'L_1210_3225Metric', alternatives: [] },
  metadata: ORIGINAL,
};

// ---------------------------------------------------------------------------
// Sources

const dcVoltageSource: ComponentDefinition = {
  id: 'dc_voltage_source',
  name: 'DC voltage source',
  category: 'sources',
  description: 'Ideal DC voltage source. Pin 1 (+) is positive.',
  keywords: ['voltage source', 'dc', 'supply', 'v', 'vdc'],
  kind: 'device',
  referencePrefix: 'V',
  symbol: {
    primitives: [
      sourceCircle,
      { type: 'text', x: 0, y: -6, text: '+', size: 11 },
      { type: 'text', x: 0, y: 8, text: '−', size: 11 },
    ],
    referencePosition: { x: 26, y: -6 },
    valuePosition: { x: 26, y: 8 },
  },
  pins: verticalSourcePins,
  parameters: [{ key: 'voltage', label: 'Voltage', kind: 'quantity', unit: 'V', default: '5', affectsSimulation: true }],
  primaryParameter: 'voltage',
  simulation: {
    description: 'SPICE V element (DC)',
    build: (ctx) => voltageSource(ctx, { dc: ctx.quantity('voltage') }),
  },
  footprint: SOURCE_CONNECTOR,
  metadata: ORIGINAL,
};

const battery: ComponentDefinition = {
  id: 'battery',
  name: 'Battery',
  category: 'sources',
  description: 'DC voltage source with series internal resistance. Pin 1 (+) is positive.',
  keywords: ['battery', 'cell', 'dc', 'bt'],
  kind: 'device',
  referencePrefix: 'BT',
  symbol: {
    primitives: [
      line([-12, -8], [12, -8]),
      line([-6, -3], [6, -3]),
      line([-12, 3], [12, 3]),
      line([-6, 8], [6, 8]),
      { type: 'text', x: -16, y: -14, text: '+', size: 9 },
    ],
    referencePosition: { x: 24, y: -6 },
    valuePosition: { x: 24, y: 8 },
  },
  pins: [pin('1', '+', 0, -30, 'down', 22, 'power_out'), pin('2', '-', 0, 30, 'up', 22, 'power_out')],
  parameters: [
    { key: 'voltage', label: 'Voltage', kind: 'quantity', unit: 'V', default: '9', affectsSimulation: true },
    { key: 'resistance', label: 'Internal resistance', kind: 'quantity', unit: 'Ω', default: '0.1', min: 0, minExclusive: true, affectsSimulation: true },
  ],
  primaryParameter: 'voltage',
  simulation: {
    description: 'SPICE V element in series with an R element',
    build: (ctx) => {
      const vName = ctx.elementName('V');
      const rName = ctx.elementName('R');
      const internal = ctx.internalNode('int');
      const vector = `i(${vName.toLowerCase()})`;
      return {
        elements: [
          { kind: 'V', name: vName, nodes: [internal, ctx.node('2')], dc: ctx.quantity('voltage') },
          { kind: 'R', name: rName, nodes: [internal, ctx.node('1')], resistance: ctx.quantity('resistance') },
        ],
        models: [],
        saves: [],
        pinCurrents: { '1': current(vector, 1), '2': current(vector, -1) },
      };
    },
  },
  footprint: {
    // A battery is a real part: it goes on the board as the connector its leads or holder plug into.
    default: 'TerminalBlock_1x02_P5.08mm',
    alternatives: ['PinHeader_1x02_P2.54mm_Vertical'],
    pinoutNote: 'Battery connector (leads or a holder cable): pad 1 = +, pad 2 = −',
  },
  metadata: ORIGINAL,
};

const sineVoltageSource: ComponentDefinition = {
  id: 'sine_voltage_source',
  name: 'Sine voltage source',
  category: 'sources',
  description: 'Sinusoidal voltage source: V(t) = offset + amplitude·sin(2π·f·(t−delay) + phase). DC value equals the offset.',
  keywords: ['ac', 'sine', 'sinusoid', 'signal', 'voltage source', 'vsin'],
  kind: 'device',
  referencePrefix: 'V',
  symbol: {
    primitives: [
      sourceCircle,
      line([-9, 0], [-7, -3.5], [-4.5, -5], [-2, -3.5], [0, 0], [2, 3.5], [4.5, 5], [7, 3.5], [9, 0]),
    ],
    referencePosition: { x: 26, y: -6 },
    valuePosition: { x: 26, y: 8 },
  },
  pins: verticalSourcePins,
  parameters: [
    { key: 'amplitude', label: 'Amplitude', kind: 'quantity', unit: 'V', default: '1', affectsSimulation: true },
    { key: 'frequency', label: 'Frequency', kind: 'quantity', unit: 'Hz', default: '1k', min: 0, minExclusive: true, affectsSimulation: true },
    { key: 'offset', label: 'DC offset', kind: 'quantity', unit: 'V', default: '0', affectsSimulation: true },
    { key: 'delay', label: 'Delay', kind: 'quantity', unit: 's', default: '0', min: 0, affectsSimulation: true },
    { key: 'damping', label: 'Damping factor', kind: 'quantity', unit: '', default: '0', min: 0, affectsSimulation: true },
    { key: 'phase', label: 'Phase', kind: 'quantity', unit: '°', default: '0', affectsSimulation: true },
    { key: 'acMagnitude', label: 'AC magnitude', kind: 'quantity', unit: 'V', default: '1', description: 'Small-signal magnitude for AC analysis (planned).', affectsSimulation: true },
  ],
  primaryParameter: 'amplitude',
  simulation: {
    description: 'SPICE V element with SIN() waveform',
    build: (ctx) => {
      const offset = ctx.quantity('offset');
      return voltageSource(ctx, {
        dc: offset,
        ac: { magnitude: ctx.quantity('acMagnitude'), phase: 0 },
        waveform: {
          type: 'sin',
          vo: offset,
          va: ctx.quantity('amplitude'),
          freq: ctx.quantity('frequency'),
          td: ctx.quantity('delay'),
          theta: ctx.quantity('damping'),
          phase: ctx.quantity('phase'),
        },
      });
    },
  },
  footprint: SOURCE_CONNECTOR,
  metadata: ORIGINAL,
};

const pulseVoltageSource: ComponentDefinition = {
  id: 'pulse_voltage_source',
  name: 'Pulse voltage source',
  category: 'sources',
  description: 'Periodic pulse/square-wave source. DC value equals the initial level.',
  keywords: ['pulse', 'square', 'clock', 'step', 'voltage source', 'vpulse'],
  kind: 'device',
  referencePrefix: 'V',
  symbol: {
    primitives: [sourceCircle, line([-9, 4], [-5, 4], [-5, -5], [1, -5], [1, 4], [6, 4], [6, -5], [9, -5])],
    referencePosition: { x: 26, y: -6 },
    valuePosition: { x: 26, y: 8 },
  },
  pins: verticalSourcePins,
  parameters: [
    { key: 'v1', label: 'Initial level', kind: 'quantity', unit: 'V', default: '0', affectsSimulation: true },
    { key: 'v2', label: 'Pulsed level', kind: 'quantity', unit: 'V', default: '5', affectsSimulation: true },
    { key: 'delay', label: 'Delay', kind: 'quantity', unit: 's', default: '0', min: 0, affectsSimulation: true },
    { key: 'rise', label: 'Rise time', kind: 'quantity', unit: 's', default: '1u', min: 0, minExclusive: true, affectsSimulation: true },
    { key: 'fall', label: 'Fall time', kind: 'quantity', unit: 's', default: '1u', min: 0, minExclusive: true, affectsSimulation: true },
    { key: 'width', label: 'Pulse width', kind: 'quantity', unit: 's', default: '0.5m', min: 0, minExclusive: true, affectsSimulation: true },
    { key: 'period', label: 'Period', kind: 'quantity', unit: 's', default: '1m', min: 0, minExclusive: true, affectsSimulation: true },
  ],
  primaryParameter: 'v2',
  simulation: {
    description: 'SPICE V element with PULSE() waveform',
    build: (ctx) => {
      const v1 = ctx.quantity('v1');
      return voltageSource(ctx, {
        dc: v1,
        waveform: {
          type: 'pulse',
          v1,
          v2: ctx.quantity('v2'),
          td: ctx.quantity('delay'),
          tr: ctx.quantity('rise'),
          tf: ctx.quantity('fall'),
          pw: ctx.quantity('width'),
          per: ctx.quantity('period'),
        },
      });
    },
  },
  footprint: SOURCE_CONNECTOR,
  metadata: ORIGINAL,
};

const dcCurrentSource: ComponentDefinition = {
  id: 'dc_current_source',
  name: 'DC current source',
  category: 'sources',
  description: 'Ideal DC current source. The arrow shows conventional current: it leaves the source at pin 1.',
  keywords: ['current source', 'dc', 'i', 'idc'],
  kind: 'device',
  referencePrefix: 'I',
  symbol: {
    primitives: [
      sourceCircle,
      line([0, 9], [0, -6]),
      { type: 'polyline', points: [[0, -10], [-4, -3], [4, -3]], closed: true, fill: 'stroke' },
    ],
    referencePosition: { x: 26, y: -6 },
    valuePosition: { x: 26, y: 8 },
  },
  pins: [pin('1', 'out', 0, -30, 'down', 14, 'power_out'), pin('2', 'in', 0, 30, 'up', 14, 'power_out')],
  parameters: [{ key: 'current', label: 'Current', kind: 'quantity', unit: 'A', default: '1m', affectsSimulation: true }],
  primaryParameter: 'current',
  simulation: {
    description: 'SPICE I element (DC)',
    build: (ctx) => {
      const name = ctx.elementName('I');
      // SPICE: current flows from nodes[0] through the source to nodes[1],
      // so nodes = [pin 2, pin 1] makes it leave the source at pin 1.
      const vector = deviceCurrentVector(name, 'c');
      return {
        elements: [{ kind: 'I', name, nodes: [ctx.node('2'), ctx.node('1')], dc: ctx.quantity('current') }],
        models: [],
        saves: [{ device: name, quantity: 'c' }],
        pinCurrents: { '1': current(vector, -1), '2': current(vector, 1) },
      };
    },
  },
  footprint: { ...SOURCE_CONNECTOR, pinoutNote: 'Input connector for the external current source: pad 1 = pin 1 (out), pad 2 = pin 2 (in)' },
  metadata: ORIGINAL,
};

// ---------------------------------------------------------------------------
// Semiconductors

const diodePins = [pin('1', 'A', -30, 0, 'right', 22), pin('2', 'K', 30, 0, 'left', 22)];
const diodeTriangle: SymbolPrimitive = { type: 'polyline', points: [[-8, -9], [-8, 9], [8, 0]], closed: true, fill: 'stroke' };

const diodeGeneric: ComponentDefinition = {
  id: 'diode',
  name: 'Diode',
  category: 'semiconductors',
  description: 'Generic small-signal silicon diode (≈0.7 V at 10 mA).',
  keywords: ['diode', 'rectifier', 'd', 'silicon', '1n4148'],
  kind: 'device',
  referencePrefix: 'D',
  symbol: { primitives: [diodeTriangle, line([8, -9], [8, 9])], referencePosition: { x: 0, y: -16 }, valuePosition: { x: 0, y: 18 } },
  pins: diodePins,
  parameters: [{ key: 'model', label: 'Model', kind: 'enum', default: 'generic', options: [{ value: 'generic', label: 'Generic silicon' }], affectsSimulation: true }],
  primaryParameter: null,
  simulation: {
    description: 'SPICE D element, generic silicon model',
    build: (ctx) =>
      diode(ctx, {
        name: 'D_GENERIC_SI',
        type: 'D',
        params: { IS: 4e-9, N: 1.9, RS: 0.6, BV: 100, IBV: 1e-6, CJO: 4e-12, TT: 6e-9 },
      }),
  },
  footprint: {
    default: 'D_SOD-123',
    alternatives: ['D_DO-35_SOD27_P7.62mm_Horizontal'],
    // Pad 1 is the cathode on diode footprints.
    pinMap: { 'D_SOD-123': { '1': '2', '2': '1' }, 'D_DO-35_SOD27_P7.62mm_Horizontal': { '1': '2', '2': '1' } },
  },
  metadata: { ...ORIGINAL, modelSource: GENERIC_MODEL },
};

const zener: ComponentDefinition = {
  id: 'zener',
  name: 'Zener diode',
  category: 'semiconductors',
  description: 'Zener diode with configurable breakdown voltage (generic model).',
  keywords: ['zener', 'diode', 'regulator', 'dz'],
  kind: 'device',
  referencePrefix: 'D',
  symbol: {
    primitives: [diodeTriangle, line([4, -11], [8, -9], [8, 9], [12, 11])],
    referencePosition: { x: 0, y: -16 },
    valuePosition: { x: 0, y: 18 },
  },
  pins: diodePins,
  parameters: [
    { key: 'breakdown', label: 'Zener voltage', kind: 'quantity', unit: 'V', default: '5.1', min: 0, minExclusive: true, affectsSimulation: true },
  ],
  primaryParameter: 'breakdown',
  simulation: {
    description: 'SPICE D element with BV set to the Zener voltage',
    build: (ctx) =>
      diode(ctx, {
        name: ctx.instanceModelName('DZ'),
        type: 'D',
        params: { IS: 1e-12, N: 1.6, RS: 1, BV: ctx.quantity('breakdown'), IBV: 5e-3, CJO: 50e-12 },
      }),
  },
  footprint: { default: 'D_SOD-123', alternatives: [], pinMap: { 'D_SOD-123': { '1': '2', '2': '1' } } },
  metadata: { ...ORIGINAL, modelSource: GENERIC_MODEL },
};

/** Generic LED models tuned for the forward voltage at 10 mA. */
export const LED_MODELS: Record<string, { label: string; vf: string; color: string; params: Record<string, number> }> = {
  red: { label: 'Red', vf: '1.9 V', color: '#ff3b30', params: { IS: 1.65e-18, N: 2, RS: 2, BV: 5, IBV: 1e-5 } },
  yellow: { label: 'Yellow', vf: '2.0 V', color: '#ffcc00', params: { IS: 2.38e-19, N: 2, RS: 2, BV: 5, IBV: 1e-5 } },
  green: { label: 'Green', vf: '2.1 V', color: '#34c759', params: { IS: 3.45e-20, N: 2, RS: 2, BV: 5, IBV: 1e-5 } },
  blue: { label: 'Blue', vf: '3.0 V', color: '#0a84ff', params: { IS: 5.06e-17, N: 3.5, RS: 2, BV: 5, IBV: 1e-5 } },
  white: { label: 'White', vf: '3.1 V', color: '#f2f2f7', params: { IS: 1.68e-17, N: 3.5, RS: 2, BV: 5, IBV: 1e-5 } },
};

const led: ComponentDefinition = {
  id: 'led',
  name: 'LED',
  category: 'semiconductors',
  description: 'Light-emitting diode (generic model per color). Lights up when the simulated forward current exceeds 0.5 mA.',
  keywords: ['led', 'light', 'diode', 'indicator'],
  kind: 'device',
  referencePrefix: 'D',
  symbol: {
    primitives: [
      diodeTriangle,
      line([8, -9], [8, 9]),
      line([1, -11], [8, -18]),
      { type: 'polyline', points: [[10, -20], [4, -18], [8, -14]], closed: true, fill: 'stroke' },
      line([7, -7], [14, -14]),
      { type: 'polyline', points: [[16, -16], [10, -14], [14, -10]], closed: true, fill: 'stroke' },
    ],
    referencePosition: { x: -4, y: -16 },
    valuePosition: { x: 0, y: 18 },
  },
  pins: diodePins,
  parameters: [
    {
      key: 'color',
      label: 'Color',
      kind: 'enum',
      default: 'red',
      options: Object.entries(LED_MODELS).map(([value, m]) => ({ value, label: `${m.label} (Vf ≈ ${m.vf} @ 10 mA)` })),
      affectsSimulation: true,
    },
  ],
  primaryParameter: 'color',
  simulation: {
    description: 'SPICE D element, generic LED model for the chosen color',
    build: (ctx) => {
      const color = ctx.text('color');
      const model = LED_MODELS[color];
      if (!model) throw new ParameterError('color', `Unknown LED color "${color}"`, 'ledColor', { value: color });
      return diode(ctx, { name: `D_LED_${color.toUpperCase()}`, type: 'D', params: model.params });
    },
  },
  // A 5 mm through-hole LED by default: easy to see on the board and to solder by hand.
  footprint: { default: 'LED_D5.0mm', alternatives: ['LED_0805_2012Metric'], pinMap: { LED_0805_2012Metric: { '1': '2', '2': '1' }, 'LED_D5.0mm': { '1': '2', '2': '1' } } },
  metadata: { ...ORIGINAL, modelSource: GENERIC_MODEL },
};

function bjt(polarity: 'NPN' | 'PNP'): ComponentDefinition {
  const npn = polarity === 'NPN';
  // NPN: collector top, emitter bottom (arrow out). PNP: emitter top, collector bottom (arrow in).
  const arrow: SymbolPrimitive = npn
    ? { type: 'polyline', points: [[5.2, 17.2], [-2.9, 17.1], [1.2, 10.2]], closed: true, fill: 'stroke' }
    : { type: 'polyline', points: [[-5.6, -10.9], [2.5, -11], [-1.6, -17.9]], closed: true, fill: 'stroke' };
  const pins = npn
    ? [pin('1', 'C', 10, -30, 'down', 10), pin('2', 'B', -30, 0, 'right', 16, 'input'), pin('3', 'E', 10, 30, 'up', 10)]
    : [pin('1', 'C', 10, 30, 'up', 10), pin('2', 'B', -30, 0, 'right', 16, 'input'), pin('3', 'E', 10, -30, 'down', 10)];
  return {
    id: npn ? 'npn' : 'pnp',
    name: `${polarity} transistor`,
    category: 'semiconductors',
    description: `Generic small-signal ${polarity} bipolar transistor (Gummel–Poon).`,
    keywords: ['transistor', 'bjt', polarity.toLowerCase(), 'q', npn ? '2n3904' : '2n3906'],
    kind: 'device',
    referencePrefix: 'Q',
    symbol: {
      primitives: [
        { type: 'polyline', points: [[-14, -12], [-14, 12]], width: 2.5 },
        line([-14, -6], [10, -20]),
        line([-14, 6], [10, 20]),
        arrow,
      ],
      referencePosition: { x: 24, y: -6 },
      valuePosition: { x: 24, y: 8 },
    },
    pins,
    parameters: [
      { key: 'beta', label: 'Current gain (BF)', kind: 'quantity', unit: '', default: npn ? '200' : '150', min: 1, affectsSimulation: true },
    ],
    primaryParameter: 'beta',
    simulation: {
      description: `SPICE Q element, generic ${polarity} model`,
      build: (ctx) => {
        const name = ctx.elementName('Q');
        const model: ModelCard = {
          name: ctx.instanceModelName(npn ? 'QN' : 'QP'),
          type: polarity,
          params: npn
            ? { IS: 1e-14, BF: ctx.quantity('beta'), BR: 3, VAF: 100, IKF: 0.3, CJE: 8e-12, CJC: 4e-12, TF: 4e-10, TR: 5e-8, RB: 10 }
            : { IS: 1e-14, BF: ctx.quantity('beta'), BR: 4, VAF: 80, IKF: 0.3, CJE: 9e-12, CJC: 5e-12, TF: 5e-10, TR: 5e-8, RB: 10 },
        };
        return {
          elements: [{ kind: 'Q', name, nodes: [ctx.node('1'), ctx.node('2'), ctx.node('3')], model: model.name }],
          models: [model],
          saves: [
            { device: name, quantity: 'ic' },
            { device: name, quantity: 'ib' },
            { device: name, quantity: 'ie' },
          ],
          pinCurrents: {
            '1': current(deviceCurrentVector(name, 'ic')),
            '2': current(deviceCurrentVector(name, 'ib')),
            '3': current(deviceCurrentVector(name, 'ie')),
          },
        };
      },
    },
    footprint: {
      default: 'SOT-23',
      alternatives: ['TO-92_Inline'],
      // SOT-23 small-signal BJTs: 1 = B, 2 = E, 3 = C. TO-92 (2N3904/2N3906 style): 1 = E, 2 = B, 3 = C.
      pinMap: { 'SOT-23': { '1': '3', '2': '1', '3': '2' }, 'TO-92_Inline': { '1': '3', '2': '2', '3': '1' } },
      pinoutNote: npn ? 'MMBT3904 (SOT-23) / 2N3904 (TO-92) pinout' : 'MMBT3906 (SOT-23) / 2N3906 (TO-92) pinout',
    },
    metadata: { ...ORIGINAL, modelSource: GENERIC_MODEL },
  };
}

// ---------------------------------------------------------------------------
// Switches

const switchSpst: ComponentDefinition = {
  id: 'switch_spst',
  name: 'Switch (SPST)',
  category: 'control',
  description:
    'Single-pole single-throw switch. Modeled as a resistor: on-resistance when closed, off-resistance when open. Toggle the state and re-run the simulation.',
  keywords: ['switch', 'spst', 'toggle', 'sw'],
  kind: 'device',
  referencePrefix: 'SW',
  symbol: {
    primitives: [
      { type: 'circle', cx: -14, cy: 0, r: 2 },
      { type: 'circle', cx: 14, cy: 0, r: 2 },
    ],
    conditional: [
      { param: 'state', value: 'open', primitives: [line([-12, -1], [12, -12])] },
      { param: 'state', value: 'closed', primitives: [line([-12, -1], [13, -3])] },
    ],
    referencePosition: { x: 0, y: -18 },
    valuePosition: { x: 0, y: 14 },
  },
  pins: [pin('1', '1', -30, 0, 'right', 14), pin('2', '2', 30, 0, 'left', 14)],
  parameters: [
    {
      key: 'state',
      label: 'State',
      kind: 'enum',
      default: 'open',
      options: [
        { value: 'open', label: 'Open' },
        { value: 'closed', label: 'Closed' },
      ],
      affectsSimulation: true,
    },
    { key: 'ron', label: 'On resistance', kind: 'quantity', unit: 'Ω', default: '10m', min: 0, minExclusive: true, affectsSimulation: true },
    { key: 'roff', label: 'Off resistance', kind: 'quantity', unit: 'Ω', default: '1G', min: 0, minExclusive: true, affectsSimulation: true },
  ],
  primaryParameter: 'state',
  simulation: {
    description: 'SPICE R element (Ron when closed, Roff when open)',
    build: (ctx) => twoTerminal(ctx, 'R', ctx.text('state') === 'closed' ? ctx.quantity('ron') : ctx.quantity('roff')),
  },
  footprint: { default: 'SW_Slide_SPDT_P2.54mm', alternatives: [], pinoutNote: 'Slide switch: pads 1–2 used, pad 3 unconnected' },
  metadata: ORIGINAL,
};

// ---------------------------------------------------------------------------
// Power symbols

const ground: ComponentDefinition = {
  id: 'ground',
  name: 'Ground',
  category: 'power-symbols',
  description: 'Circuit ground (0 V reference, SPICE node 0). Every simulated circuit needs one.',
  keywords: ['ground', 'gnd', '0v', 'earth', 'reference'],
  kind: 'ground',
  referencePrefix: 'GND',
  symbol: {
    primitives: [line([-12, 10], [12, 10]), line([-7, 14], [7, 14]), line([-2, 18], [2, 18])],
    referencePosition: { x: 0, y: 30 },
    valuePosition: { x: 0, y: 30 },
    hideReference: true,
    hideValue: true,
  },
  pins: [pin('1', 'GND', 0, 0, 'down', 10, 'power_in')],
  parameters: [],
  primaryParameter: null,
  simulation: null,
  footprint: null,
  metadata: ORIGINAL,
};

const powerPort: ComponentDefinition = {
  id: 'power_port',
  name: 'Power port',
  category: 'power-symbols',
  description: 'Names a global power net (e.g. VCC, +5V). It does not supply voltage — connect a source to the net.',
  keywords: ['power', 'vcc', 'vdd', '+5v', '+3v3', 'rail', 'net'],
  kind: 'power',
  referencePrefix: 'PWR',
  symbol: {
    primitives: [line([-10, -10], [10, -10])],
    referencePosition: { x: 0, y: -30 },
    valuePosition: { x: 0, y: -17 },
    hideReference: true,
  },
  pins: [pin('1', 'PWR', 0, 0, 'up', 10, 'power_in')],
  parameters: [{ key: 'net', label: 'Net name', kind: 'text', default: 'VCC', affectsSimulation: true }],
  primaryParameter: 'net',
  simulation: null,
  footprint: null,
  metadata: ORIGINAL,
};

function connector(pins: number): ComponentDefinition {
  const h = pins * 10 + 10;
  const top = -Math.floor((pins - 1) / 2) * 10; // pins stay on the 10-unit grid
  const header = `PinHeader_1x0${pins}_P2.54mm_Vertical`;
  return {
    id: `connector_1x0${pins}`,
    name: `Connector 1×${pins}`,
    category: 'connectors',
    description: `${pins}-pin connector (pin header${pins === 2 ? ' or terminal block' : ''}). Only a connection point in simulation: add a source to power the circuit.`,
    keywords: ['connector', 'header', 'terminal', 'jack', 'pins', 'j', `1x${pins}`],
    kind: 'device',
    referencePrefix: 'J',
    symbol: {
      primitives: [
        { type: 'rect', x: -10, y: top - 10, w: 20, h, fill: 'body' },
        ...Array.from({ length: pins }, (_, i): SymbolPrimitive => ({ type: 'circle', cx: -4, cy: top + i * 10, r: 2, fill: 'stroke' })),
      ],
      referencePosition: { x: 0, y: top - 18 },
      valuePosition: { x: 0, y: top + h - 2 },
      hideValue: true,
    },
    pins: Array.from({ length: pins }, (_, i) => pin(String(i + 1), String(i + 1), -30, top + i * 10, 'right', 20)),
    parameters: [],
    primaryParameter: null,
    simulation: {
      description: 'Connection only (no electrical element)',
      build: () => ({ elements: [], models: [], saves: [], pinCurrents: {} }),
    },
    footprint: { default: header, alternatives: pins === 2 ? ['TerminalBlock_1x02_P5.08mm'] : [] },
    metadata: { ...ORIGINAL, modelSource: 'None: a connector is a connection point' },
  };
}

export const BUILTIN_COMPONENTS: ComponentDefinition[] = [
  resistor,
  potentiometer,
  capacitor,
  capacitorPolarized,
  inductor,
  dcVoltageSource,
  battery,
  sineVoltageSource,
  pulseVoltageSource,
  dcCurrentSource,
  diodeGeneric,
  zener,
  led,
  bjt('NPN'),
  bjt('PNP'),
  switchSpst,
  connector(2),
  connector(3),
  connector(4),
  ground,
  powerPort,
];
