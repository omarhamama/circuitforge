import type { CircuitElement, ModelCard } from '@circuitforge/shared-types';
import type { ComponentDefinition, ComponentMetadata, PinDefinition, SpiceContext, SpiceContribution, SymbolPrimitive } from './types';

/**
 * MOSFETs, an op-amp and a 78xx linear regulator. Every model is built from
 * SPICE primitives (MOSFET level 1, VCVS, R, C, V, D, BJT); the parameters
 * are CircuitForge's own generic approximations of the named part classes,
 * not vendor models.
 *
 * Pin currents: each part maps every pin to an exact ngspice vector — a 0 V
 * source in series with the pin (the standard SPICE ammeter), a resistor's
 * @r[i], or @m[ig] (exact for a level-1 gate) — and its internal elements
 * only connect to its own pins, so the pin currents always sum to zero.
 * The 0 V sources also make an unconnected pin a single-element (floating)
 * node, which the netlist checks report.
 */

const META: ComponentMetadata = {
  symbolSource: 'CircuitForge original symbol',
  modelSource: 'Generic approximate model by CircuitForge (not a vendor model)',
};

const pin = (number: string, name: string, x: number, y: number, toward: PinDefinition['toward'], length: number, electrical: PinDefinition['electrical'] = 'passive'): PinDefinition => ({
  number,
  name,
  position: { x, y },
  toward,
  length,
  electrical,
});

const line = (...points: [number, number][]): SymbolPrimitive => ({ type: 'polyline', points });
const text = (t: string, x: number, y: number, size: number, align: 'left' | 'center' | 'right' = 'center'): SymbolPrimitive => ({ type: 'text', x, y, text: t, size, align });

/** ngspice vector of a 0 V sense source: the current flowing into its + node from the circuit. */
const senseVector = (name: string) => `i(${name.toLowerCase()})`;
/** ngspice vector of a saved device current, e.g. i(@r_u1_out[i]). */
const deviceVector = (name: string, quantity: string) => `i(@${name.toLowerCase()}[${quantity}])`;

/** A 0 V source from the pin's net to a private node: its current is the current into the pin. */
function senseSource(ctx: SpiceContext, pinNumber: string, suffix: string): { element: CircuitElement; inner: string; vector: string } {
  const name = ctx.elementName('V', suffix);
  const inner = ctx.internalNode(suffix.toLowerCase());
  return { element: { kind: 'V', name, nodes: [ctx.node(pinNumber), inner], dc: 0 }, inner, vector: senseVector(name) };
}

// ---------------------------------------------------------------------------
// MOSFETs

/**
 * Level-1 model with the simulator's default W = L = 100 µm, so KP is the
 * device's own transconductance parameter. Gate overlap capacitances are per
 * metre of width (CGSO = Cgs / 100 µm); the bulk–drain junction is the body
 * diode (the bulk is tied to the source, as in a discrete MOSFET).
 */
const MOSFET_CLASS = {
  NMOS: {
    // 2N7000 / 2N7002 class: Ciss ≈ 20 pF (Cgs 16 pF + Crss 4 pF), Coss ≈ 11 pF at 25 V.
    caps: { CGSO: 1.6e-7, CGDO: 4e-8, CBD: 4e-11 },
    vth: { default: '2', min: 0, max: 10 },
    kp: '0.1',
  },
  PMOS: {
    // BSS84 class: Ciss ≈ 25 pF (Cgs 20 pF + Crss 5 pF).
    caps: { CGSO: 2e-7, CGDO: 5e-8, CBD: 3e-11 },
    vth: { default: '-1.7', min: -10, max: 0 },
    kp: '0.05',
  },
} as const;

function mosfet(polarity: 'NMOS' | 'PMOS'): ComponentDefinition {
  const n = polarity === 'NMOS';
  const cls = MOSFET_CLASS[polarity];
  // N-channel: drain on top, source at the bottom. P-channel: source on top (to the positive rail).
  const drainY = n ? -1 : 1;
  const sourceY = -drainY;
  const arrow: SymbolPrimitive = n
    ? { type: 'polyline', points: [[-7, 0], [-1, -3.5], [-1, 3.5]], closed: true, fill: 'stroke' }
    : { type: 'polyline', points: [[4, 0], [-2, -3.5], [-2, 3.5]], closed: true, fill: 'stroke' };
  const channel = (y1: number, y2: number): SymbolPrimitive => ({ type: 'polyline', points: [[-8, y1], [-8, y2]], width: 2.5 });
  return {
    id: n ? 'nmos' : 'pmos',
    name: n ? 'N-channel MOSFET' : 'P-channel MOSFET',
    category: 'semiconductors',
    description: n
      ? 'Generic small-signal N-channel enhancement MOSFET (2N7000 / 2N7002 class): threshold ≈ 2 V, about 1.25 Ω on-resistance at VGS = 10 V. The body is tied to the source (body diode included).'
      : 'Generic small-signal P-channel enhancement MOSFET (BSS84 class): threshold ≈ −1.7 V, about 6 Ω on-resistance at VGS = −5 V. The body is tied to the source (body diode included).',
    keywords: n ? ['mosfet', 'nmos', 'n-channel', 'fet', 'transistor', 'q', '2n7000', '2n7002'] : ['mosfet', 'pmos', 'p-channel', 'fet', 'transistor', 'q', 'bss84'],
    kind: 'device',
    referencePrefix: 'Q',
    symbol: {
      primitives: [
        line([-14, -12], [-14, 12]),
        channel(-14, -6),
        channel(-4, 4),
        channel(6, 14),
        line([-8, 10 * drainY], [10, 10 * drainY]),
        line([-8, 10 * sourceY], [10, 10 * sourceY]),
        line([-8, 0], [10, 0], [10, 10 * sourceY]),
        arrow,
      ],
      referencePosition: { x: 24, y: -6 },
      valuePosition: { x: 24, y: 8 },
      hideValue: true,
    },
    pins: [pin('1', 'D', 10, 30 * drainY, n ? 'down' : 'up', 20), pin('2', 'G', -30, 0, 'right', 16, 'input'), pin('3', 'S', 10, 30 * sourceY, n ? 'up' : 'down', 20)],
    parameters: [
      {
        key: 'vth',
        label: 'Threshold voltage (VTO)',
        kind: 'quantity',
        unit: 'V',
        default: cls.vth.default,
        min: cls.vth.min,
        max: cls.vth.max,
        description: n ? 'Gate–source voltage at which the channel starts to conduct.' : 'Gate–source voltage at which the channel starts to conduct (negative for a P-channel MOSFET).',
        affectsSimulation: true,
      },
      {
        key: 'kp',
        label: 'Transconductance parameter (KP)',
        kind: 'quantity',
        unit: 'A/V²',
        default: cls.kp,
        min: 0,
        minExclusive: true,
        max: 1000,
        description: 'Saturation current ID = KP/2 · (VGS − VTO)² · (1 + λ·VDS).',
        affectsSimulation: true,
      },
      { key: 'lambda', label: 'Channel-length modulation (λ)', kind: 'quantity', unit: '1/V', default: '0.01', min: 0, max: 10, affectsSimulation: true },
    ],
    primaryParameter: null,
    simulation: {
      description: 'SPICE M element (level 1, body tied to the source), 0 V sources measuring the drain and source currents',
      build: (ctx) => {
        const name = ctx.elementName('M');
        const drain = senseSource(ctx, '1', 'D');
        const source = senseSource(ctx, '3', 'S');
        const model: ModelCard = {
          name: ctx.instanceModelName(n ? 'MN' : 'MP'),
          type: polarity,
          params: { VTO: ctx.quantity('vth'), KP: ctx.quantity('kp'), LAMBDA: ctx.quantity('lambda'), IS: 1e-14, ...cls.caps },
        };
        return {
          elements: [drain.element, source.element, { kind: 'M', name, nodes: [drain.inner, ctx.node('2'), source.inner, source.inner], model: model.name }],
          models: [model],
          saves: [{ device: name, quantity: 'ig' }],
          pinCurrents: {
            '1': { vector: drain.vector, scale: 1 },
            '2': { vector: deviceVector(name, 'ig'), scale: 1 },
            '3': { vector: source.vector, scale: 1 },
          },
        };
      },
    },
    footprint: n
      ? {
          default: 'SOT-23',
          alternatives: ['TO-92_Inline'],
          // 2N7002 (SOT-23): 1 = G, 2 = S, 3 = D. 2N7000 (TO-92): 1 = S, 2 = G, 3 = D.
          pinMap: { 'SOT-23': { '1': '3', '2': '1', '3': '2' }, 'TO-92_Inline': { '1': '3', '2': '2', '3': '1' } },
          pinoutNote: '2N7002 (SOT-23: 1 = G, 2 = S, 3 = D) / 2N7000 (TO-92: 1 = S, 2 = G, 3 = D) pinout',
        }
      : {
          default: 'SOT-23',
          alternatives: [],
          // BSS84 (SOT-23): 1 = G, 2 = S, 3 = D.
          pinMap: { 'SOT-23': { '1': '3', '2': '1', '3': '2' } },
          pinoutNote: 'BSS84 pinout (SOT-23: 1 = G, 2 = S, 3 = D)',
        },
    metadata: META,
  };
}

// ---------------------------------------------------------------------------
// Operational amplifier

/** Resistance of the dominant-pole RC (its capacitor sets the pole for the requested gain-bandwidth). */
const OPAMP_POLE_R = 1e6;
/**
 * Output-stage bias: 0.655 V across each D_OPAMP_OUT diode (IS = 1e-14 A at
 * 27 °C) gives the ≈ 1 mA class-AB quiescent current that flows from V+ to V−.
 */
const OPAMP_OUTPUT_BIAS = 0.655;
/** Sharp diodes (N = 0.01) clamp the gain node within a few mV of V+ − headroom / V− + headroom. */
const OPAMP_CLAMP_DIODE: ModelCard = { name: 'D_OPAMP_CLAMP', type: 'D', params: { IS: 1e-15, N: 0.01 } };
const OPAMP_OUTPUT_DIODE: ModelCard = { name: 'D_OPAMP_OUT', type: 'D', params: { IS: 1e-14, N: 1 } };

const opAmp: ComponentDefinition = {
  id: 'opamp',
  name: 'Operational amplifier',
  category: 'analog-ics',
  description:
    'Generic single op-amp macromodel: finite open-loop gain (default 100 dB), one dominant pole (default 1 MHz gain-bandwidth), input and output resistance, and an output that stays the headroom away from each supply rail. Draws about 1 mA from the supplies; the load current comes from V+ or V−. Slew rate, offset, bias currents, input common-mode limits and output current limiting are not modeled.',
  keywords: ['op-amp', 'opamp', 'operational amplifier', 'amplifier', 'comparator', 'u', '741', 'lm358', 'tl071'],
  kind: 'device',
  referencePrefix: 'U',
  symbol: {
    primitives: [
      { type: 'polyline', points: [[-20, -20], [20, 0], [-20, 20]], closed: true, fill: 'body' },
      text('−', -15, -10, 9, 'left'),
      text('+', -15, 10, 9, 'left'),
      text('V+', 3, -22, 6, 'left'),
      text('V−', 3, 22, 6, 'left'),
    ],
    referencePosition: { x: 22, y: -18 },
    valuePosition: { x: 22, y: 18 },
    hideValue: true,
  },
  // Pin numbers are id-safe (document ids allow no "+"). The results table shows the current into the first pin key, and
  // stored bindings come back with their keys in jsonb order (shortest first, then bytewise): these names keep OUT first.
  pins: [
    pin('OUT', 'OUT', 40, 0, 'left', 20, 'output'),
    pin('IN_N', 'IN−', -40, -10, 'right', 20, 'input'),
    pin('IN_P', 'IN+', -40, 10, 'right', 20, 'input'),
    pin('V_P', 'V+', 0, -30, 'down', 20, 'power_in'),
    pin('V_N', 'V−', 0, 30, 'up', 20, 'power_in'),
  ],
  parameters: [
    { key: 'gain', label: 'Open-loop gain', kind: 'quantity', unit: 'dB', default: '100', min: 40, max: 160, affectsSimulation: true },
    { key: 'gbw', label: 'Gain-bandwidth product', kind: 'quantity', unit: 'Hz', default: '1M', min: 1e3, max: 1e9, affectsSimulation: true },
    { key: 'rin', label: 'Input resistance', kind: 'quantity', unit: 'Ω', default: '10M', min: 1e3, max: 1e15, description: 'Differential resistance between IN+ and IN−.', affectsSimulation: true },
    { key: 'rout', label: 'Output resistance', kind: 'quantity', unit: 'Ω', default: '75', min: 1e-3, max: 1e6, description: 'Open-loop output resistance.', affectsSimulation: true },
    {
      key: 'headroom',
      label: 'Output headroom',
      kind: 'quantity',
      unit: 'V',
      default: '1.5',
      min: 0,
      max: 10,
      description: 'How close the output gets to each supply rail: it swings between V− + headroom and V+ − headroom (less under load).',
      affectsSimulation: true,
    },
  ],
  primaryParameter: null,
  simulation: {
    description:
      'Macromodel from SPICE primitives: input resistance, VCVS gain stage with one RC pole referenced to mid-supply, diode clamps at the supply rails minus the headroom, and a class-AB output stage powered from V+ and V−',
    build: (ctx) => {
      const gain = 10 ** (ctx.quantity('gain') / 20);
      const gbw = ctx.quantity('gbw');
      const headroom = ctx.quantity('headroom');
      const el = (kind: CircuitElement['kind'], suffix: string) => ctx.elementName(kind, suffix);
      const x = (suffix: string) => ctx.internalNode(suffix);
      const out = ctx.node('OUT');
      const inP = ctx.node('IN_P');
      const inN = ctx.node('IN_N');
      const vp = senseSource(ctx, 'V_P', 'VP');
      const vn = senseSource(ctx, 'V_N', 'VN');
      const [mid, a, p, hi, ch, lo, cl, s1, s2, k1, k2, o] = ['mid', 'a', 'p', 'hi', 'ch', 'lo', 'cl', 's1', 's2', 'k1', 'k2', 'o'].map(x) as [string, string, string, string, string, string, string, string, string, string, string, string];
      const rin = el('R', 'IN');
      const rout = el('R', 'OUT');
      const elements: CircuitElement[] = [
        vp.element,
        vn.element,
        { kind: 'R', name: rin, nodes: [inP, inN], resistance: ctx.quantity('rin') },
        // Mid-supply reference; every internal current loop closes through it, so it carries none.
        { kind: 'E', name: el('E', 'MID'), nodes: [mid, vn.inner, vp.inner, vn.inner], gain: 0.5 },
        // Gain stage and dominant pole: open-loop gain `gain`, pole at gbw / gain.
        { kind: 'E', name: el('E', 'A'), nodes: [a, mid, inP, inN], gain },
        { kind: 'R', name: el('R', 'P'), nodes: [a, p], resistance: OPAMP_POLE_R },
        { kind: 'C', name: el('C', 'P'), nodes: [p, mid], capacitance: gain / (2 * Math.PI * OPAMP_POLE_R * gbw) },
        // Clamps at V+ − headroom and V− + headroom (copies of the rails referenced to mid-supply).
        { kind: 'E', name: el('E', 'HI'), nodes: [hi, mid, vp.inner, mid], gain: 1 },
        { kind: 'V', name: el('V', 'HI'), nodes: [hi, ch], dc: headroom },
        { kind: 'D', name: el('D', 'HI'), nodes: [p, ch], model: OPAMP_CLAMP_DIODE.name },
        { kind: 'E', name: el('E', 'LO'), nodes: [lo, mid, vn.inner, mid], gain: 1 },
        { kind: 'V', name: el('V', 'LO'), nodes: [cl, lo], dc: headroom },
        { kind: 'D', name: el('D', 'LO'), nodes: [cl, p], model: OPAMP_CLAMP_DIODE.name },
        // Class-AB output: sourcing current comes from V+, sinking current goes to V−.
        { kind: 'E', name: el('E', 'SRC'), nodes: [s1, vp.inner, p, vp.inner], gain: 1 },
        { kind: 'V', name: el('V', 'SRC'), nodes: [s2, s1], dc: OPAMP_OUTPUT_BIAS },
        { kind: 'D', name: el('D', 'SRC'), nodes: [s2, o], model: OPAMP_OUTPUT_DIODE.name },
        { kind: 'E', name: el('E', 'SNK'), nodes: [k1, vn.inner, p, vn.inner], gain: 1 },
        { kind: 'V', name: el('V', 'SNK'), nodes: [k1, k2], dc: OPAMP_OUTPUT_BIAS },
        { kind: 'D', name: el('D', 'SNK'), nodes: [o, k2], model: OPAMP_OUTPUT_DIODE.name },
        { kind: 'R', name: rout, nodes: [o, out], resistance: ctx.quantity('rout') },
      ];
      return {
        elements,
        models: [OPAMP_CLAMP_DIODE, OPAMP_OUTPUT_DIODE],
        saves: [
          { device: rin, quantity: 'i' },
          { device: rout, quantity: 'i' },
        ],
        pinCurrents: {
          OUT: { vector: deviceVector(rout, 'i'), scale: -1 },
          IN_P: { vector: deviceVector(rin, 'i'), scale: 1 },
          IN_N: { vector: deviceVector(rin, 'i'), scale: -1 },
          V_P: { vector: vp.vector, scale: 1 },
          V_N: { vector: vn.vector, scale: 1 },
        },
      };
    },
  },
  footprint: {
    default: 'SOIC-8_3.9x4.9mm_P1.27mm',
    alternatives: ['DIP-8_W7.62mm'],
    pinMap: {
      'SOIC-8_3.9x4.9mm_P1.27mm': { IN_N: '2', IN_P: '3', V_N: '4', OUT: '6', V_P: '7' },
      'DIP-8_W7.62mm': { IN_N: '2', IN_P: '3', V_N: '4', OUT: '6', V_P: '7' },
    },
    pinoutNote: 'Standard single op-amp pinout (e.g. 741, TL071, OPA171): 2 = IN−, 3 = IN+, 4 = V−, 6 = OUT, 7 = V+; 1, 5, 8 not connected',
  },
  metadata: META,
};

// ---------------------------------------------------------------------------
// 78xx linear regulator

const REG_REFERENCE = 1.25;
/** Lower divider resistor: 1 mA through the divider (the regulator's internal minimum load). */
const REG_DIVIDER_LOW = 1250;
const REG_MODELS = {
  npn: { name: 'Q_REG_NPN', type: 'NPN', params: { IS: 1e-14, BF: 150, VAF: 100 } },
  pnp: { name: 'Q_REG_PNP', type: 'PNP', params: { IS: 1e-14, BF: 100, VAF: 80 } },
  power: { name: 'Q_REG_PWR', type: 'NPN', params: { IS: 1e-12, BF: 50, VAF: 100, IKF: 3, RB: 1, RE: 0.02 } },
} satisfies Record<string, ModelCard>;

const regulator78xx: ComponentDefinition = {
  id: 'regulator_78xx',
  name: 'Linear regulator (78xx)',
  category: 'analog-ics',
  description:
    'Fixed positive linear voltage regulator of the 78xx type (e.g. 7805). Needs about 2 V more at the input than the output voltage (dropout ≈ 2 V at 1 A); with less, the output follows the input minus the dropout. About 5 mA flows out of GND; the output current limits near 2.3 A. No thermal shutdown or temperature drift is modeled.',
  keywords: ['regulator', 'voltage regulator', 'linear regulator', 'ldo', '78xx', '7805', '7809', '7812', 'lm7805', 'u'],
  kind: 'device',
  referencePrefix: 'U',
  symbol: {
    primitives: [
      { type: 'rect', x: -30, y: -20, w: 60, h: 40, fill: 'body' },
      text('78xx', 0, -9, 8),
      text('IN', -26, 0, 7, 'left'),
      text('OUT', 26, 0, 7, 'right'),
      text('GND', 0, 14, 7),
    ],
    referencePosition: { x: 0, y: -28 },
    valuePosition: { x: 24, y: 30 },
  },
  pins: [pin('1', 'IN', -50, 0, 'right', 20, 'power_in'), pin('2', 'GND', 0, 40, 'up', 20, 'power_in'), pin('3', 'OUT', 50, 0, 'left', 20, 'power_out')],
  parameters: [
    {
      key: 'voltage',
      label: 'Output voltage',
      kind: 'enum',
      default: '5',
      options: [
        { value: '3.3', label: '3.3 V' },
        { value: '5', label: '5 V' },
        { value: '9', label: '9 V' },
        { value: '12', label: '12 V' },
      ],
      affectsSimulation: true,
    },
  ],
  primaryParameter: 'voltage',
  simulation: {
    description:
      'Macromodel from SPICE primitives: 1.25 V reference, VCVS error amplifier with a shunt transistor, PNP drive current source, NPN Darlington pass transistor with current limiting, output divider; 0 V sources measure the pin currents',
    build: (ctx) => {
      const vout = Number(ctx.text('voltage'));
      const el = (kind: CircuitElement['kind'], suffix: string) => ctx.elementName(kind, suffix);
      const x = (suffix: string) => ctx.internalNode(suffix);
      const input = senseSource(ctx, '1', 'IN');
      const ground = senseSource(ctx, '2', 'GND');
      const output = senseSource(ctx, '3', 'OUT');
      const [i, g, o] = [input.inner, ground.inner, output.inner];
      const [ref, fb, ea, bs, b2, b4, e4, b1, e1] = ['ref', 'fb', 'ea', 'bs', 'b2', 'b4', 'e4', 'b1', 'e1'].map(x) as [string, string, string, string, string, string, string, string, string];
      const elements: CircuitElement[] = [
        input.element,
        ground.element,
        output.element,
        // Reference, output divider (also the 1 mA minimum load) and error amplifier.
        { kind: 'V', name: el('V', 'REF'), nodes: [ref, g], dc: REG_REFERENCE },
        { kind: 'R', name: el('R', 'FB1'), nodes: [o, fb], resistance: Math.round(((vout - REG_REFERENCE) / REG_REFERENCE) * REG_DIVIDER_LOW * 1000) / 1000 },
        { kind: 'R', name: el('R', 'FB2'), nodes: [fb, g], resistance: REG_DIVIDER_LOW },
        { kind: 'E', name: el('E', 'EA'), nodes: [ea, g, fb, ref], gain: 2000 },
        { kind: 'R', name: el('R', 'EA'), nodes: [ea, bs], resistance: 10_000 },
        // The error amplifier shunts the base drive to GND when the output is too high.
        { kind: 'Q', name: el('Q', 'SH'), nodes: [b2, bs, g], model: REG_MODELS.npn.name },
        // ≈ 4 mA PNP current source from IN drives the pass transistor (its saturation sets part of the dropout).
        { kind: 'V', name: el('V', 'B4'), nodes: [i, b4], dc: 1 },
        { kind: 'R', name: el('R', 'E4'), nodes: [i, e4], resistance: 75 },
        { kind: 'Q', name: el('Q', 'DRV'), nodes: [b2, b4, e4], model: REG_MODELS.pnp.name },
        // Darlington pass transistor, 0.3 Ω current sense and the current-limit transistor.
        { kind: 'Q', name: el('Q', 'D2'), nodes: [i, b2, b1], model: REG_MODELS.npn.name },
        { kind: 'Q', name: el('Q', 'D1'), nodes: [i, b1, e1], model: REG_MODELS.power.name },
        { kind: 'R', name: el('R', 'SC'), nodes: [e1, o], resistance: 0.3 },
        { kind: 'Q', name: el('Q', 'LIM'), nodes: [b2, e1, o], model: REG_MODELS.npn.name },
      ];
      return {
        elements,
        models: [REG_MODELS.npn, REG_MODELS.pnp, REG_MODELS.power],
        saves: [],
        pinCurrents: {
          '1': { vector: input.vector, scale: 1 },
          '2': { vector: ground.vector, scale: 1 },
          '3': { vector: output.vector, scale: 1 },
        },
      };
    },
  },
  footprint: {
    default: 'TO-220-3_Vertical',
    alternatives: [],
    pinoutNote: '78xx in TO-220 (e.g. LM7805): 1 = IN, 2 = GND (also the tab), 3 = OUT',
  },
  metadata: META,
};

/** MOSFETs, op-amps and voltage regulators (macromodels built from SPICE primitives). */
export const ANALOG_IC_COMPONENTS: ComponentDefinition[] = [mosfet('NMOS'), mosfet('PMOS'), opAmp, regulator78xx];
