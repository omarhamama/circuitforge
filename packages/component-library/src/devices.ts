import type { ModelCard } from '@circuitforge/shared-types';
import { LED_MODELS } from './definitions';
import { ParameterError } from './types';
import type { ComponentDefinition, ComponentMetadata, PinDefinition, SpiceContext, SpiceContribution, SymbolPrimitive } from './types';

/**
 * More discrete parts: Schottky diode, push button, SPDT switch and LED
 * seven-segment displays (common cathode / common anode).
 *
 * Symbols are original CircuitForge drawings. The Schottky and LED models are
 * generic approximations chosen by CircuitForge (not vendor models); the
 * switches are ideal resistors (on / off resistance).
 */

const ORIGINAL: ComponentMetadata = {
  symbolSource: 'CircuitForge original symbol',
  modelSource: 'Ideal SPICE primitive',
};

const GENERIC_MODEL = 'Generic approximate model by CircuitForge (not a vendor model)';

// ---------------------------------------------------------------------------
// Helpers (same conventions as definitions.ts)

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
const text = (x: number, y: number, value: string, size: number, align: 'left' | 'center' | 'right' = 'center'): SymbolPrimitive => ({ type: 'text', x, y, text: value, size, align });

/** Vector name of a saved device quantity, as ngspice reports it. */
const deviceVector = (element: string, quantity: string) => `i(@${element.toLowerCase()}[${quantity}])`;
/** ngspice i(vX): the current flowing into the source's + terminal from the circuit. */
const sourceVector = (element: string) => `i(${element.toLowerCase()})`;

// ---------------------------------------------------------------------------
// Schottky diode

/**
 * Generic small Schottky diode (1N5819 / BAT54 class). Chosen so that
 * Vf ≈ N·Vt·ln(I/IS) + I·RS gives ≈ 0.30 V at 10 mA, ≈ 0.37 V at 100 mA and
 * ≈ 0.57 V at 1 A (vs. ≈ 0.73 V at 10 mA for the generic silicon diode);
 * 40 V breakdown, ≈ 0.2 µA reverse leakage, 50 pF zero-bias junction
 * capacitance, no stored charge (TT = 0), Schottky barrier EG / XTI.
 */
export const SCHOTTKY_MODEL: ModelCard = {
  name: 'D_GENERIC_SCHOTTKY',
  type: 'D',
  params: { IS: 2e-7, N: 1.05, RS: 0.15, BV: 40, IBV: 1e-5, CJO: 50e-12, VJ: 0.35, M: 0.5, EG: 0.69, XTI: 2 },
};

const schottky: ComponentDefinition = {
  id: 'schottky',
  name: 'Schottky diode',
  category: 'semiconductors',
  description: 'Generic small Schottky diode (1N5819 / BAT54 class): low forward voltage, ≈0.3 V at 10 mA and ≈0.37 V at 100 mA; 40 V breakdown.',
  keywords: ['schottky', 'diode', 'rectifier', 'd', 'low drop', '1n5819', 'bat54', 'sb140'],
  kind: 'device',
  referencePrefix: 'D',
  symbol: {
    primitives: [
      { type: 'polyline', points: [[-8, -9], [-8, 9], [8, 0]], closed: true, fill: 'stroke' },
      // Cathode bar with the Schottky hooks.
      line([12, -6], [12, -9], [8, -9], [8, 9], [4, 9], [4, 6]),
    ],
    referencePosition: { x: 0, y: -16 },
    valuePosition: { x: 0, y: 18 },
  },
  pins: [pin('1', 'A', -30, 0, 'right', 22), pin('2', 'K', 30, 0, 'left', 22)],
  parameters: [],
  primaryParameter: null,
  simulation: {
    description: 'SPICE D element, generic Schottky model',
    build: (ctx) => {
      const name = ctx.elementName('D');
      const vector = deviceVector(name, 'id');
      return {
        elements: [{ kind: 'D', name, nodes: [ctx.node('1'), ctx.node('2')], model: SCHOTTKY_MODEL.name }],
        models: [SCHOTTKY_MODEL],
        saves: [{ device: name, quantity: 'id' }],
        pinCurrents: { '1': { vector, scale: 1 }, '2': { vector, scale: -1 } },
      };
    },
  },
  footprint: {
    default: 'D_SOD-123',
    alternatives: ['D_DO-41_SOD81_P10.16mm_Horizontal'],
    // Pad 1 is the cathode on diode footprints.
    pinMap: { 'D_SOD-123': { '1': '2', '2': '1' }, 'D_DO-41_SOD81_P10.16mm_Horizontal': { '1': '2', '2': '1' } },
  },
  metadata: { ...ORIGINAL, modelSource: GENERIC_MODEL },
};

// ---------------------------------------------------------------------------
// Push button (momentary SPST, normally open)

const pushButton: ComponentDefinition = {
  id: 'push_button',
  name: 'Push button',
  category: 'control',
  description:
    'Momentary push button (normally open, like a 6 mm tactile switch). Modeled as a resistor: on-resistance while pressed, off-resistance when released. Choose Pressed or Released and re-run the simulation.',
  keywords: ['push button', 'button', 'pushbutton', 'tactile', 'tact switch', 'momentary', 'switch', 'sw', 'no'],
  kind: 'device',
  referencePrefix: 'SW',
  symbol: {
    primitives: [
      { type: 'circle', cx: -14, cy: 0, r: 2 },
      { type: 'circle', cx: 14, cy: 0, r: 2 },
    ],
    conditional: [
      // Released: the contact bar is lifted off the contacts.
      { param: 'state', value: 'released', primitives: [line([-16, -8], [16, -8]), line([0, -8], [0, -15]), line([-6, -15], [6, -15])] },
      // Pressed: the bar rests on both contacts.
      { param: 'state', value: 'pressed', primitives: [line([-16, -3], [16, -3]), line([0, -3], [0, -10]), line([-6, -10], [6, -10])] },
    ],
    referencePosition: { x: 0, y: -23 },
    valuePosition: { x: 0, y: 14 },
  },
  pins: [pin('1', '1', -30, 0, 'right', 14), pin('2', '2', 30, 0, 'left', 14)],
  parameters: [
    {
      key: 'state',
      label: 'State',
      kind: 'enum',
      default: 'released',
      options: [
        { value: 'released', label: 'Released (open)' },
        { value: 'pressed', label: 'Pressed (closed)' },
      ],
      affectsSimulation: true,
    },
    { key: 'ron', label: 'On resistance', kind: 'quantity', unit: 'Ω', default: '100m', min: 0, minExclusive: true, description: 'Contact resistance while pressed (tactile switches: ≤ 100 mΩ).', affectsSimulation: true },
    { key: 'roff', label: 'Off resistance', kind: 'quantity', unit: 'Ω', default: '100M', min: 0, minExclusive: true, description: 'Insulation resistance when released (tactile switches: ≥ 100 MΩ).', affectsSimulation: true },
  ],
  primaryParameter: 'state',
  simulation: {
    description: 'SPICE R element (Ron while pressed, Roff when released)',
    build: (ctx) => {
      const name = ctx.elementName('R');
      const vector = deviceVector(name, 'i');
      const resistance = ctx.text('state') === 'pressed' ? ctx.quantity('ron') : ctx.quantity('roff');
      return {
        elements: [{ kind: 'R', name, nodes: [ctx.node('1'), ctx.node('2')], resistance }],
        models: [],
        saves: [{ device: name, quantity: 'i' }],
        pinCurrents: { '1': { vector, scale: 1 }, '2': { vector, scale: -1 } },
      };
    },
  },
  footprint: {
    default: 'SW_Tactile_6x6mm_THT',
    alternatives: [],
    pinoutNote: '6 × 6 mm tactile switch: the two legs 6.5 mm apart (across the body) are one terminal, so each terminal has two pads; pressing joins pads 1 and 2',
  },
  metadata: ORIGINAL,
};

// ---------------------------------------------------------------------------
// SPDT switch

const spdtThrows = [
  { pin: '1', position: 'A' },
  { pin: '3', position: 'B' },
] as const;

const switchSpdt: ComponentDefinition = {
  id: 'switch_spdt',
  name: 'Switch (SPDT)',
  category: 'control',
  description:
    'Single-pole double-throw (changeover) switch: COM connects to throw A or throw B. Modeled as two resistors: on-resistance to the selected throw, off-resistance to the other. Change the position and re-run the simulation.',
  keywords: ['switch', 'spdt', 'changeover', 'selector', 'toggle', 'slide switch', 'sw', 'two-way'],
  kind: 'device',
  referencePrefix: 'SW',
  symbol: {
    primitives: [
      { type: 'circle', cx: -14, cy: 0, r: 2 },
      { type: 'circle', cx: 14, cy: -10, r: 2 },
      { type: 'circle', cx: 14, cy: 10, r: 2 },
      text(23, -14, 'A', 6),
      text(23, 6, 'B', 6),
    ],
    conditional: [
      { param: 'position', value: 'A', primitives: [line([-12, -1], [12, -9])] },
      { param: 'position', value: 'B', primitives: [line([-12, 1], [12, 9])] },
    ],
    referencePosition: { x: 0, y: -20 },
    valuePosition: { x: 0, y: 22 },
  },
  pins: [pin('1', 'A', 30, -10, 'left', 14), pin('2', 'COM', -30, 0, 'right', 14), pin('3', 'B', 30, 10, 'left', 14)],
  parameters: [
    {
      key: 'position',
      label: 'Position',
      kind: 'enum',
      default: 'A',
      options: [
        { value: 'A', label: 'A (COM–A closed)' },
        { value: 'B', label: 'B (COM–B closed)' },
      ],
      affectsSimulation: true,
    },
    { key: 'ron', label: 'On resistance', kind: 'quantity', unit: 'Ω', default: '10m', min: 0, minExclusive: true, affectsSimulation: true },
    { key: 'roff', label: 'Off resistance', kind: 'quantity', unit: 'Ω', default: '1G', min: 0, minExclusive: true, affectsSimulation: true },
  ],
  primaryParameter: 'position',
  simulation: {
    description: 'Two SPICE R elements from COM (Ron to the selected throw, Roff to the other) behind a 0 V source that measures the COM current',
    build: (ctx) => {
      const position = ctx.text('position');
      const ron = ctx.quantity('ron');
      const roff = ctx.quantity('roff');
      // An unconnected throw carries no current: leave its resistor out (it would be a floating node).
      const connected = spdtThrows.filter((t) => ctx.connected(t.pin));
      const used = connected.length > 0 ? connected : spdtThrows;
      const out: SpiceContribution = { elements: [], models: [], saves: [], pinCurrents: {} };
      let common = ctx.node('2');
      if (ctx.connected('2')) {
        // 0 V ammeter in the COM lead: its branch current is the current into COM.
        const sense = ctx.elementName('V');
        const inner = ctx.internalNode('com');
        out.elements.push({ kind: 'V', name: sense, nodes: [common, inner], dc: 0 });
        out.pinCurrents['2'] = { vector: sourceVector(sense), scale: 1 };
        common = inner;
      }
      for (const t of used) {
        const name = ctx.elementName('R', t.position);
        out.elements.push({ kind: 'R', name, nodes: [common, ctx.node(t.pin)], resistance: position === t.position ? ron : roff });
        out.saves.push({ device: name, quantity: 'i' });
        // R current flows from COM toward the throw, i.e. out of the throw pin.
        out.pinCurrents[t.pin] = { vector: deviceVector(name, 'i'), scale: -1 };
      }
      return out;
    },
  },
  footprint: {
    default: 'SW_Slide_SPDT_P2.54mm',
    alternatives: [],
    pinMap: { 'SW_Slide_SPDT_P2.54mm': { '1': '1', '2': '2', '3': '3' } },
    pinoutNote: 'SPDT slide switch (SS12D00 style): pad 2 (centre) = COM, pad 1 = A, pad 3 = B',
  },
  metadata: ORIGINAL,
};

// ---------------------------------------------------------------------------
// LED seven-segment displays (0.56", SC56-11 / SA56-11 pinout)

/** Segment → pin number on the standard 0.56" single-digit 10-pin package. */
const SEGMENT_PINS: [segment: string, pin: string][] = [
  ['a', '7'],
  ['b', '6'],
  ['c', '4'],
  ['d', '2'],
  ['e', '1'],
  ['f', '9'],
  ['g', '10'],
  ['dp', '5'],
];

/** The digit drawn inside the symbol (thin, unlit segments). */
const segment = (...points: [number, number][]): SymbolPrimitive => ({ type: 'polyline', points, width: 1.6 });
const DIGIT: SymbolPrimitive[] = [
  segment([-1, -22], [13, -22]),
  segment([15, -20], [15, -2]),
  segment([15, 2], [15, 20]),
  segment([-1, 22], [13, 22]),
  segment([-3, 2], [-3, 20]),
  segment([-3, -20], [-3, -2]),
  segment([-1, 0], [13, 0]),
  { type: 'circle', cx: 19, cy: 23, r: 1.2 },
];

function sevenSegment(common: 'cathode' | 'anode'): ComponentDefinition {
  const cathode = common === 'cathode';
  const tag = cathode ? 'CC' : 'CA';
  const part = cathode ? 'SC56-11' : 'SA56-11';
  return {
    id: cathode ? 'seven_segment_cc' : 'seven_segment_ca',
    name: `Common-${common} 7-segment LED display`,
    category: 'semiconductors',
    description: cathode
      ? 'Single-digit 0.56" LED seven-segment display, common cathode: eight LEDs (a–g, dp) whose cathodes join at CC (pins 3 and 8). Drive a segment high through a resistor, with CC to ground. Each segment is a generic LED model of the chosen color.'
      : 'Single-digit 0.56" LED seven-segment display, common anode: eight LEDs (a–g, dp) whose anodes join at CA (pins 3 and 8). Connect CA to the supply and pull a segment low through a resistor. Each segment is a generic LED model of the chosen color.',
    keywords: ['seven segment', '7-segment', '7 segment', 'display', 'digit', 'led', cathode ? 'common cathode' : 'common anode', tag.toLowerCase(), part.toLowerCase(), 'ds'],
    kind: 'device',
    referencePrefix: 'DS',
    symbol: {
      primitives: [
        { type: 'rect', x: -20, y: -35, w: 44, h: 80, fill: 'body' },
        ...DIGIT,
        ...SEGMENT_PINS.map(([segment], i) => text(-17, -30 + i * 10, segment, 6, 'left')),
        text(0, 40, tag, 6),
      ],
      referencePosition: { x: 2, y: -51 },
      valuePosition: { x: 2, y: -41 },
    },
    pins: [
      ...SEGMENT_PINS.map(([segment, number], i) => ({ ...pin(number, segment, -40, -30 + i * 10, 'right', 20), optional: true })),
      // Both common pins sit at the same point: one wire connects pins 3 and 8 (as inside the part).
      pin('3', tag, 0, 60, 'up', 15),
      pin('8', `${tag}2`, 0, 60, 'up', 15),
    ],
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
      description: cathode
        ? 'Eight SPICE D elements (generic LED model of the chosen color) from the segment pins to the common cathode, behind a 0 V source that measures the common current'
        : 'Eight SPICE D elements (generic LED model of the chosen color) from the common anode to the segment pins, behind a 0 V source that measures the common current',
      build: (ctx) => buildSevenSegment(ctx, cathode),
    },
    // After a simulation, a segment lights while its LED conducts (drawn over DIGIT, same order as SEGMENT_PINS).
    indicator: {
      kind: 'segments',
      colorParam: 'color',
      segments: SEGMENT_PINS.map(([, number], i) => {
        const p = DIGIT[i]!;
        return { pin: number, primitives: [p.type === 'circle' ? { ...p, r: 1.8, fill: 'stroke' as const } : { ...p, width: 2.6 }] };
      }),
    },
    footprint: {
      default: 'Display_7Segment_0.56in_P2.54mm_W15.24mm',
      alternatives: [],
      pinoutNote: `${part} (0.56" common ${common}) pinout: 1 e, 2 d, 3 ${tag}, 4 c, 5 dp, 6 b, 7 a, 8 ${tag}, 9 f, 10 g`,
    },
    metadata: { ...ORIGINAL, modelSource: GENERIC_MODEL },
  };
}

function buildSevenSegment(ctx: SpiceContext, cathode: boolean): SpiceContribution {
  const color = ctx.text('color');
  const led = LED_MODELS[color];
  if (!led) throw new ParameterError('color', `Unknown LED color "${color}"`, 'ledColor', { value: color });
  const out: SpiceContribution = { elements: [], models: [], saves: [], pinCurrents: {} };
  // Unused segments are left out (an open LED carries no current).
  const segments = SEGMENT_PINS.filter(([, number]) => ctx.connected(number));
  if (segments.length === 0) return out;
  const model: ModelCard = { name: `D_LED_${color.toUpperCase()}`, type: 'D', params: led.params };
  out.models.push(model);
  // 0 V ammeter between the common pins (3 = 8) and the joined LED terminals.
  const sense = ctx.elementName('V');
  const common = ctx.internalNode('common');
  out.elements.push({ kind: 'V', name: sense, nodes: [ctx.node('3'), common], dc: 0 });
  out.pinCurrents['3'] = { vector: sourceVector(sense), scale: 1 };
  for (const [segment, number] of segments) {
    const name = ctx.elementName('D', segment.toUpperCase());
    const nodes: [string, string] = cathode ? [ctx.node(number), common] : [common, ctx.node(number)];
    out.elements.push({ kind: 'D', name, nodes, model: model.name });
    out.saves.push({ device: name, quantity: 'id' });
    // Diode current flows anode → cathode: into a segment pin (CC), out of it (CA).
    out.pinCurrents[number] = { vector: deviceVector(name, 'id'), scale: cathode ? 1 : -1 };
  }
  return out;
}

export const DEVICE_COMPONENTS: ComponentDefinition[] = [schottky, pushButton, switchSpdt, sevenSegment('cathode'), sevenSegment('anode')];
