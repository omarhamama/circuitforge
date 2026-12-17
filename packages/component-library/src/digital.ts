import { HIGH, HIGHZ, LOW, UNKNOWN, type GateFunction, type Logic } from '@circuitforge/digital-simulator';
import type { ComponentDefinition, ComponentMetadata, DigitalMapping, ParameterDefinition, PinDefinition, SymbolPrimitive } from './types';

/**
 * Digital parts, simulated by @circuitforge/digital-simulator. Power pins are
 * implicit (as in most logic simulators); logic levels for the digital→analog
 * interface come from the project's digital settings.
 */

const META: ComponentMetadata = {
  symbolSource: 'CircuitForge original symbol',
  modelSource: 'CircuitForge 4-state logic model (ideal timing, no setup/hold checks)',
};

type XY = [number, number];
const r2 = (v: number) => Math.round(v * 100) / 100;

function pin(number: string, name: string, x: number, y: number, toward: PinDefinition['toward'], length: number, electrical: PinDefinition['electrical']): PinDefinition {
  return { number, name, position: { x, y }, toward, length: r2(length), electrical };
}

function quad(p0: XY, p1: XY, p2: XY, steps = 10): XY[] {
  const out: XY[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = (1 - t) ** 2;
    const b = 2 * (1 - t) * t;
    const c = t ** 2;
    out.push([r2(a * p0[0] + b * p1[0] + c * p2[0]), r2(a * p0[1] + b * p1[1] + c * p2[1])]);
  }
  return out;
}

/** OR-style concave back edge, from top (y = -15) to bottom (y = 15). */
function orBack(shift = 0, steps = 10): XY[] {
  const out: XY[] = [];
  for (let i = 0; i <= steps; i++) {
    const y = -15 + (30 * i) / steps;
    out.push([r2(-15 + 5 * (1 - (y / 15) ** 2) + shift), r2(y)]);
  }
  return out;
}
const orBackX = (y: number) => -15 + 5 * (1 - (y / 15) ** 2);

function andBody(): SymbolPrimitive {
  const arc: XY[] = [];
  for (let a = -90; a <= 90; a += 10) arc.push([r2(15 * Math.cos((a * Math.PI) / 180)), r2(15 * Math.sin((a * Math.PI) / 180))]);
  return { type: 'polyline', points: [[-15, 15], [-15, -15], ...arc], closed: true, fill: 'body' };
}

function orBody(): SymbolPrimitive {
  const top = quad([-15, -15], [5, -15], [20, 0]);
  const bottom = quad([20, 0], [5, 15], [-15, 15]).slice(1);
  const back = orBack().reverse().slice(1, -1);
  return { type: 'polyline', points: [...top, ...bottom, ...back], closed: true, fill: 'body' };
}

const delayParam = (def = '10n'): ParameterDefinition => ({
  key: 'delay',
  label: 'Propagation delay',
  kind: 'quantity',
  unit: 's',
  default: def,
  min: 0,
  max: 1,
  description: 'Inertial delay: input pulses shorter than this are filtered out.',
  affectsSimulation: true,
});

const powerUpParam: ParameterDefinition = {
  key: 'initial',
  label: 'Power-up state',
  kind: 'enum',
  default: '0',
  options: [
    { value: '0', label: '0 (cleared)' },
    { value: '1', label: '1 (set)' },
    { value: 'X', label: 'Unknown (X) until clocked or reset' },
  ],
  affectsSimulation: true,
};

const logicOf = (v: string): Logic => (v === '1' ? HIGH : v === 'X' ? UNKNOWN : v === 'Z' ? HIGHZ : LOW);

function gate(id: string, name: string, fn: GateFunction, shape: 'and' | 'or' | 'xor', inverted: boolean): ComponentDefinition {
  const primitives: SymbolPrimitive[] = [shape === 'and' ? andBody() : orBody()];
  if (shape === 'xor') primitives.push({ type: 'polyline', points: orBack(-5) });
  const tip = shape === 'and' ? 15 : 20;
  if (inverted) primitives.push({ type: 'circle', cx: tip + 3, cy: 0, r: 3, fill: 'body' });
  const inputEnd = shape === 'and' ? -15 : shape === 'or' ? orBackX(10) : orBackX(10) - 5;
  const outputEnd = inverted ? tip + 6 : tip;
  const digital: DigitalMapping = {
    description: `4-state ${fn.toUpperCase()} with inertial delay`,
    outputs: ['Y'],
    build: (ctx) => [{ kind: 'gate', name: ctx.reference, fn, inputs: [ctx.net('A'), ctx.net('B')], output: ctx.net('Y'), delayPs: ctx.picoseconds('delay') }],
  };
  return {
    id,
    name,
    category: 'logic',
    description: `Two-input ${name.replace(' gate', '')} gate.`,
    keywords: [fn, 'gate', 'logic', 'digital', name.toLowerCase()],
    kind: 'device',
    referencePrefix: 'U',
    symbol: { primitives, referencePosition: { x: 0, y: -22 }, valuePosition: { x: 0, y: 24 }, hideValue: true },
    // Input pin lines run from x = -30 to the gate's back edge; the output from x = 30 to its tip.
    pins: [pin('A', 'A', -30, -10, 'right', 30 + inputEnd, 'input'), pin('B', 'B', -30, 10, 'right', 30 + inputEnd, 'input'), pin('Y', 'Y', 30, 0, 'left', 30 - outputEnd, 'output')],
    parameters: [delayParam()],
    primaryParameter: null,
    simulation: null,
    digital,
    // One gate per package, generic single-gate pinout (as 74LVC1G08/1G32/1G00/1G02/1G86).
    footprint: {
      default: 'SOT-23-5',
      alternatives: [],
      pinMap: { 'SOT-23-5': { A: '1', B: '2', Y: '4' } },
      supplyPads: { 'SOT-23-5': { '3': 'GND', '5': 'SUPPLY' } },
      pinoutNote: 'Single-gate SOT-23-5 pinout (A=1, B=2, GND=3, Y=4, VCC=5), e.g. 74LVC1G08',
    },
    metadata: META,
  };
}

function inverterLike(id: string, name: string, fn: 'not' | 'buf'): ComponentDefinition {
  const primitives: SymbolPrimitive[] = [{ type: 'polyline', points: [[-15, -12], [-15, 12], [fn === 'not' ? 12 : 15, 0]], closed: true, fill: 'body' }];
  if (fn === 'not') primitives.push({ type: 'circle', cx: 15, cy: 0, r: 3, fill: 'body' });
  return {
    id,
    name,
    category: 'logic',
    description: fn === 'not' ? 'Logic inverter.' : 'Non-inverting logic buffer.',
    keywords: fn === 'not' ? ['not', 'inverter', 'logic', 'digital'] : ['buffer', 'buf', 'logic', 'digital'],
    kind: 'device',
    referencePrefix: 'U',
    symbol: { primitives, referencePosition: { x: 0, y: -20 }, valuePosition: { x: 0, y: 20 }, hideValue: true },
    pins: [pin('A', 'A', -30, 0, 'right', 15, 'input'), pin('Y', 'Y', 30, 0, 'left', fn === 'not' ? 12 : 15, 'output')],
    parameters: [delayParam()],
    primaryParameter: null,
    simulation: null,
    digital: {
      description: `4-state ${fn === 'not' ? 'inverter' : 'buffer'} with inertial delay`,
      outputs: ['Y'],
      build: (ctx) => [{ kind: 'gate', name: ctx.reference, fn, inputs: [ctx.net('A')], output: ctx.net('Y'), delayPs: ctx.picoseconds('delay') }],
    },
    footprint: {
      default: 'SOT-23-5',
      alternatives: [],
      pinMap: { 'SOT-23-5': { A: '2', Y: '4' } },
      supplyPads: { 'SOT-23-5': { '3': 'GND', '5': 'SUPPLY' } },
      pinoutNote: fn === 'not' ? '74LVC1G04 pinout (NC=1, A=2, GND=3, Y=4, VCC=5)' : '74LVC1G34 pinout (NC=1, A=2, GND=3, Y=4, VCC=5)',
    },
    metadata: META,
  };
}

const triState: ComponentDefinition = {
  id: 'tristate_buffer',
  name: 'Tri-state buffer',
  category: 'logic',
  description: 'Buffer with active-high enable; the output is high-impedance (Z) when disabled. Several can share a bus.',
  keywords: ['tristate', 'tri-state', 'buffer', 'bus', 'enable', 'high impedance'],
  kind: 'device',
  referencePrefix: 'U',
  symbol: {
    primitives: [{ type: 'polyline', points: [[-15, -12], [-15, 12], [15, 0]], closed: true, fill: 'body' }],
    referencePosition: { x: -22, y: -18 },
    valuePosition: { x: 0, y: 20 },
    hideValue: true,
  },
  pins: [pin('A', 'A', -30, 0, 'right', 15, 'input'), pin('EN', 'EN', 0, -20, 'down', 14, 'input'), pin('Y', 'Y', 30, 0, 'left', 15, 'output')],
  parameters: [delayParam()],
  primaryParameter: null,
  simulation: null,
  digital: {
    description: '4-state tri-state buffer (Z when disabled, X when enable is unknown)',
    outputs: ['Y'],
    build: (ctx) => [{ kind: 'tristate', name: ctx.reference, input: ctx.net('A'), enable: ctx.net('EN'), enableActiveLow: false, output: ctx.net('Y'), delayPs: ctx.picoseconds('delay') }],
  },
  footprint: {
    default: 'SOT-23-5',
    alternatives: [],
    pinMap: { 'SOT-23-5': { EN: '1', A: '2', Y: '4' } },
    supplyPads: { 'SOT-23-5': { '3': 'GND', '5': 'SUPPLY' } },
    pinoutNote: '74LVC1G126 pinout (OE=1, A=2, GND=3, Y=4, VCC=5)',
  },
  metadata: META,
};

/** Small text with an overline (active-low pin names). */
function barLabel(text: string, x: number, y: number, size = 7, align: 'left' | 'center' | 'right' = 'center'): SymbolPrimitive[] {
  const w = text.length * size * 0.6;
  const x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
  return [
    { type: 'text', x, y, text, size, align },
    { type: 'polyline', points: [[r2(x0), r2(y - size * 0.75)], [r2(x0 + w), r2(y - size * 0.75)]], width: 0.8 },
  ];
}

const label = (text: string, x: number, y: number, align: 'left' | 'center' | 'right' = 'center', size = 7): SymbolPrimitive => ({ type: 'text', x, y, text, size, align });
const clockWedge = (x: number, y: number): SymbolPrimitive => ({ type: 'polyline', points: [[x, y - 5], [x + 6, y], [x, y + 5]] });
const bubble = (cx: number, cy: number): SymbolPrimitive => ({ type: 'circle', cx, cy, r: 3, fill: 'body' });

function flipFlop(kind: 'dff' | 'jkff'): ComponentDefinition {
  const isD = kind === 'dff';
  const inputs = isD
    ? [pin('D', 'D', -40, -20, 'right', 20, 'input'), pin('CLK', 'CLK', -40, 20, 'right', 20, 'input')]
    : [pin('J', 'J', -40, -20, 'right', 20, 'input'), pin('CLK', 'CLK', -40, 0, 'right', 20, 'input'), pin('K', 'K', -40, 20, 'right', 20, 'input')];
  const clkY = isD ? 20 : 0;
  return {
    id: isD ? 'd_flipflop' : 'jk_flipflop',
    name: isD ? 'D flip-flop' : 'JK flip-flop',
    category: 'sequential',
    description: isD
      ? 'Rising-edge D flip-flop with active-low asynchronous preset and clear (like one half of a 74HC74). Unconnected PRE/CLR are inactive.'
      : 'Rising-edge JK flip-flop (00 hold, 01 reset, 10 set, 11 toggle) with active-low asynchronous preset and clear.',
    keywords: isD ? ['flip-flop', 'flipflop', 'dff', 'd', 'register', 'latch', '74hc74'] : ['flip-flop', 'flipflop', 'jk', 'toggle', '74hc109'],
    kind: 'device',
    referencePrefix: 'U',
    symbol: {
      primitives: [
        { type: 'rect', x: -20, y: -30, w: 40, h: 60, fill: 'body' },
        ...(isD ? [label('D', -16, -20, 'left', 8)] : [label('J', -16, -20, 'left', 8), label('K', -16, 20, 'left', 8)]),
        clockWedge(-20, clkY),
        label('Q', 16, -20, 'right', 8),
        ...barLabel('Q', 13, 20, 8),
        ...barLabel('PRE', 0, -23),
        ...barLabel('CLR', 0, 25),
        bubble(0, -33),
        bubble(0, 33),
      ],
      referencePosition: { x: 0, y: -60 },
      valuePosition: { x: 0, y: 60 },
      hideValue: true,
    },
    pins: [
      ...inputs,
      { ...pin('PRE', 'PRE', 0, -50, 'down', 14, 'input'), optional: true },
      { ...pin('CLR', 'CLR', 0, 50, 'up', 14, 'input'), optional: true },
      { ...pin('Q', 'Q', 40, -20, 'left', 20, 'output'), optional: true },
      { ...pin('QN', 'Q̅', 40, 20, 'left', 20, 'output'), optional: true },
    ],
    parameters: [delayParam('15n'), powerUpParam],
    primaryParameter: null,
    simulation: null,
    digital: {
      description: `4-state ${isD ? 'D' : 'JK'} flip-flop, rising edge, async PRE/CLR`,
      outputs: ['Q', 'QN'],
      build: (ctx) => {
        const common = {
          name: ctx.reference,
          clk: ctx.net('CLK'),
          preN: ctx.optionalNet('PRE'),
          clrN: ctx.optionalNet('CLR'),
          q: ctx.net('Q'),
          qn: ctx.net('QN'),
          delayPs: ctx.picoseconds('delay'),
          initial: logicOf(ctx.text('initial')),
        };
        return isD ? [{ kind: 'dff', d: ctx.net('D'), ...common }] : [{ kind: 'jkff', j: ctx.net('J'), k: ctx.net('K'), ...common }];
      },
    },
    // D: 74LVC1G74 (VSSOP-8). No single-unit JK package exists, so the JK flip-flop has no footprint yet.
    footprint: isD
      ? {
          default: 'VSSOP-8_2.3x2mm_P0.5mm',
          alternatives: ['SOIC-8_3.9x4.9mm_P1.27mm'],
          pinMap: {
            'VSSOP-8_2.3x2mm_P0.5mm': { CLK: '1', D: '2', QN: '3', Q: '5', CLR: '6', PRE: '7' },
            'SOIC-8_3.9x4.9mm_P1.27mm': { CLK: '1', D: '2', QN: '3', Q: '5', CLR: '6', PRE: '7' },
          },
          supplyPads: { 'VSSOP-8_2.3x2mm_P0.5mm': { '4': 'GND', '8': 'SUPPLY' }, 'SOIC-8_3.9x4.9mm_P1.27mm': { '4': 'GND', '8': 'SUPPLY' } },
          unconnectedTies: { PRE: 'SUPPLY', CLR: 'SUPPLY' },
          pinoutNote: '74LVC1G74 pinout (CLK=1, D=2, Q̅=3, GND=4, Q=5, CLR̅=6, PRE̅=7, VCC=8)',
        }
      : null,
    metadata: META,
  };
}

const counter: ComponentDefinition = {
  id: 'counter_4bit',
  name: '4-bit counter',
  category: 'sequential',
  description: 'Synchronous 4-bit binary up-counter: counts on rising CLK edges while EN is high; active-low asynchronous clear; TC is high while the count is 15. Unconnected EN counts, unconnected CLR is inactive.',
  keywords: ['counter', 'binary', '4-bit', 'divider', '74hc161', 'sequential'],
  kind: 'device',
  referencePrefix: 'U',
  symbol: {
    primitives: [
      { type: 'rect', x: -20, y: -30, w: 40, h: 70, fill: 'body' },
      clockWedge(-20, -20),
      label('EN', -16, 0, 'left'),
      ...barLabel('CLR', -10, 20),
      bubble(-23, 20),
      label('Q0', 16, -20, 'right'),
      label('Q1', 16, -10, 'right'),
      label('Q2', 16, 0, 'right'),
      label('Q3', 16, 10, 'right'),
      label('TC', 16, 30, 'right'),
      label('CTR4', 0, -24, 'center', 6),
    ],
    referencePosition: { x: 0, y: -40 },
    valuePosition: { x: 0, y: 50 },
    hideValue: true,
  },
  pins: [
    pin('CLK', 'CLK', -40, -20, 'right', 20, 'input'),
    { ...pin('EN', 'EN', -40, 0, 'right', 20, 'input'), optional: true },
    { ...pin('CLR', 'CLR', -40, 20, 'right', 14, 'input'), optional: true },
    pin('Q0', 'Q0', 40, -20, 'left', 20, 'output'),
    pin('Q1', 'Q1', 40, -10, 'left', 20, 'output'),
    pin('Q2', 'Q2', 40, 0, 'left', 20, 'output'),
    pin('Q3', 'Q3', 40, 10, 'left', 20, 'output'),
    pin('TC', 'TC', 40, 30, 'left', 20, 'output'),
  ].map((p) => ({ ...p, optional: true })),
  parameters: [delayParam('20n'), { ...powerUpParam, options: [{ value: '0', label: '0' }, { value: 'X', label: 'Unknown (X) until cleared' }] }],
  primaryParameter: null,
  simulation: null,
  digital: {
    description: '4-state synchronous 4-bit counter',
    outputs: ['Q0', 'Q1', 'Q2', 'Q3', 'TC'],
    build: (ctx) => [
      {
        kind: 'counter',
        name: ctx.reference,
        clk: ctx.net('CLK'),
        en: ctx.optionalNet('EN'),
        clrN: ctx.optionalNet('CLR'),
        q: ['Q0', 'Q1', 'Q2', 'Q3'].map((p) => ctx.net(p)),
        tc: ctx.net('TC'),
        delayPs: ctx.picoseconds('delay'),
        initial: ctx.text('initial') === 'X' ? null : 0,
      },
    ],
  },
  // 74HC161-style: parallel-load inputs to GND, load disabled (PE̅ = VCC), CET = VCC; EN drives CEP.
  footprint: {
    default: 'SOIC-16_3.9x9.9mm_P1.27mm',
    alternatives: ['DIP-16_W7.62mm'],
    pinMap: Object.fromEntries(
      ['SOIC-16_3.9x9.9mm_P1.27mm', 'DIP-16_W7.62mm'].map((f) => [f, { CLR: '1', CLK: '2', EN: '7', Q3: '11', Q2: '12', Q1: '13', Q0: '14', TC: '15' }]),
    ),
    supplyPads: Object.fromEntries(
      ['SOIC-16_3.9x9.9mm_P1.27mm', 'DIP-16_W7.62mm'].map((f) => [
        f,
        { '3': 'GND', '4': 'GND', '5': 'GND', '6': 'GND', '8': 'GND', '9': 'SUPPLY', '10': 'SUPPLY', '16': 'SUPPLY' } as Record<string, 'GND' | 'SUPPLY'>,
      ]),
    ),
    unconnectedTies: { EN: 'SUPPLY', CLR: 'SUPPLY' },
    pinoutNote: '74HC161 pinout (MR̅=1, CP=2, CEP=7, GND=8, PE̅=9, CET=10, Q3–Q0=11–14, TC=15, VCC=16)',
  },
  metadata: META,
};

const clock: ComponentDefinition = {
  id: 'clock_source',
  name: 'Clock generator',
  category: 'digital-io',
  description: 'Digital clock: low until the start delay, then high for duty × period and low for the rest of each period.',
  keywords: ['clock', 'oscillator', 'square', 'clk', 'timer', 'digital'],
  kind: 'device',
  referencePrefix: 'CLK',
  symbol: {
    primitives: [
      { type: 'rect', x: -15, y: -12, w: 30, h: 24, fill: 'body' },
      { type: 'polyline', points: [[-10, 5], [-6, 5], [-6, -5], [0, -5], [0, 5], [6, 5], [6, -5], [10, -5]] },
    ],
    referencePosition: { x: 0, y: -20 },
    valuePosition: { x: 0, y: 21 },
  },
  pins: [pin('Y', 'Y', 30, 0, 'left', 15, 'output')],
  parameters: [
    { key: 'frequency', label: 'Frequency', kind: 'quantity', unit: 'Hz', default: '1', min: 0, minExclusive: true, max: 1e9, affectsSimulation: true },
    { key: 'duty', label: 'Duty cycle (0–1)', kind: 'quantity', unit: '', default: '0.5', min: 0, minExclusive: true, max: 1, affectsSimulation: true },
    { key: 'delay', label: 'Start delay', kind: 'quantity', unit: 's', default: '0', min: 0, affectsSimulation: true },
  ],
  primaryParameter: 'frequency',
  simulation: null,
  digital: {
    description: 'Ideal digital clock',
    outputs: ['Y'],
    build: (ctx) => {
      const period = Math.round(1e12 / ctx.quantity('frequency'));
      const high = Math.min(period - 1, Math.max(1, Math.round(period * ctx.quantity('duty'))));
      return [{ kind: 'clock', name: ctx.reference, output: ctx.net('Y'), highPs: high, lowPs: period - high, delayPs: ctx.picoseconds('delay') }];
    },
  },
  footprint: {
    // Simulation part: on a real board the clock comes from outside (an oscillator module or a generator).
    default: 'PinHeader_1x02_P2.54mm_Vertical',
    alternatives: ['TerminalBlock_1x02_P5.08mm'],
    optional: true,
    pinMap: { 'PinHeader_1x02_P2.54mm_Vertical': { Y: '1' }, 'TerminalBlock_1x02_P5.08mm': { Y: '1' } },
    supplyPads: { 'PinHeader_1x02_P2.54mm_Vertical': { '2': 'GND' }, 'TerminalBlock_1x02_P5.08mm': { '2': 'GND' } },
    pinoutNote: 'External clock input: pad 1 = clock, pad 2 = GND',
  },
  metadata: META,
};

const logicSwitch: ComponentDefinition = {
  id: 'logic_switch',
  name: 'Logic switch',
  category: 'digital-io',
  description: 'Toggle switch that drives a solid 0 or 1. Click it while a live logic simulation runs to flip it.',
  keywords: ['switch', 'toggle', 'input', 'logic', 'digital', 'dip'],
  kind: 'device',
  referencePrefix: 'SW',
  symbol: {
    primitives: [{ type: 'rect', x: -15, y: -10, w: 30, h: 20, fill: 'body' }],
    conditional: [
      { param: 'state', value: '0', primitives: [{ type: 'rect', x: -11, y: -6, w: 10, h: 12, fill: 'stroke' }, label('0', 6, 0, 'center', 9)] },
      { param: 'state', value: '1', primitives: [{ type: 'rect', x: 1, y: -6, w: 10, h: 12, fill: 'stroke' }, label('1', -6, 0, 'center', 9)] },
    ],
    referencePosition: { x: 0, y: -18 },
    valuePosition: { x: 0, y: 18 },
    hideValue: true,
  },
  pins: [pin('Y', 'Y', 30, 0, 'left', 15, 'output')],
  parameters: [
    {
      key: 'state',
      label: 'State',
      kind: 'enum',
      default: '0',
      options: [
        { value: '0', label: '0 (low)' },
        { value: '1', label: '1 (high)' },
      ],
      affectsSimulation: true,
    },
  ],
  primaryParameter: 'state',
  simulation: null,
  digital: {
    description: 'Interactive logic source',
    outputs: ['Y'],
    build: (ctx) => [{ kind: 'input', name: ctx.reference, output: ctx.net('Y'), value: logicOf(ctx.text('state')) }],
  },
  interaction: { kind: 'toggle', param: 'state', values: ['0', '1'] },
  // Physical equivalent: an SPDT slide switch between VCC and GND.
  footprint: {
    default: 'SW_Slide_SPDT_P2.54mm',
    alternatives: [],
    pinMap: { 'SW_Slide_SPDT_P2.54mm': { Y: '2' } },
    supplyPads: { 'SW_Slide_SPDT_P2.54mm': { '1': 'SUPPLY', '3': 'GND' } },
    pinoutNote: 'SPDT slide switch: common = output, throws to VCC and GND',
  },
  metadata: META,
};

const pushButton: ComponentDefinition = {
  id: 'logic_button',
  name: 'Push button (logic)',
  category: 'digital-io',
  description:
    'Momentary button: outputs the released level, and the opposite level while you hold it down during a live logic simulation. "Open" makes it a button to ground that floats when released — use it with a pull-up (a microcontroller INPUT_PULLUP pin or a pull-up part).',
  keywords: ['button', 'push', 'momentary', 'input', 'logic', 'digital'],
  kind: 'device',
  referencePrefix: 'SW',
  symbol: {
    primitives: [
      { type: 'rect', x: -15, y: -10, w: 30, h: 20, fill: 'body' },
      { type: 'circle', cx: 0, cy: 0, r: 6, fill: 'stroke' },
    ],
    referencePosition: { x: 0, y: -18 },
    valuePosition: { x: 0, y: 18 },
  },
  pins: [pin('Y', 'Y', 30, 0, 'left', 15, 'output')],
  parameters: [
    {
      key: 'released',
      label: 'Level when released',
      kind: 'enum',
      default: '0',
      options: [
        { value: '0', label: '0 (pressed = 1)' },
        { value: '1', label: '1 (pressed = 0)' },
        { value: 'Z', label: 'Open (pressed = 0, to ground)' },
      ],
      affectsSimulation: true,
    },
  ],
  primaryParameter: 'released',
  simulation: null,
  digital: {
    description: 'Interactive momentary logic source',
    outputs: ['Y'],
    build: (ctx) => [{ kind: 'input', name: ctx.reference, output: ctx.net('Y'), value: logicOf(ctx.text('released')) }],
  },
  interaction: { kind: 'momentary', param: 'released' },
  // A real momentary button also needs a pull resistor, so this ideal part has no footprint.
  footprint: null,
  metadata: META,
};

function constant(level: '0' | '1'): ComponentDefinition {
  return {
    id: level === '1' ? 'logic_high' : 'logic_low',
    name: level === '1' ? 'Logic HIGH' : 'Logic LOW',
    category: 'digital-io',
    description: `Ties a net to logic ${level}.`,
    keywords: level === '1' ? ['high', 'one', 'tie', 'constant', 'vcc'] : ['low', 'zero', 'tie', 'constant'],
    kind: 'device',
    referencePrefix: 'TIE',
    symbol: { primitives: [{ type: 'rect', x: -10, y: -8, w: 20, h: 16, fill: 'body' }, label(level, 0, 0, 'center', 10)], referencePosition: { x: 0, y: -16 }, valuePosition: { x: 0, y: 16 }, hideReference: true, hideValue: true },
    pins: [pin('Y', 'Y', 20, 0, 'left', 10, 'output')],
    parameters: [],
    primaryParameter: null,
    simulation: null,
    digital: { description: 'Constant logic level', outputs: ['Y'], build: (ctx) => [{ kind: 'constant', name: ctx.reference, output: ctx.net('Y'), value: level === '1' ? HIGH : LOW, strength: 'strong' }] },
    footprint: null,
    pcbTie: level === '1' ? 'SUPPLY' : 'GND',
    metadata: META,
  };
}

function pull(direction: 'up' | 'down'): ComponentDefinition {
  const up = direction === 'up';
  const base: XY[] = [[0, -14], [-5, -11], [5, -5], [-5, 1], [5, 7], [0, 10]];
  const zig = base.map(([x, y]): XY => [x, up ? y : -y]);
  return {
    id: up ? 'pull_up' : 'pull_down',
    name: up ? 'Pull-up resistor (logic)' : 'Pull-down resistor (logic)',
    category: 'digital-io',
    description: `Weakly pulls a net ${up ? 'high' : 'low'}; any active output overrides it. Keeps released buses and open inputs at a defined level.`,
    keywords: [up ? 'pull-up' : 'pull-down', 'pullup', 'pulldown', 'resistor', 'weak', 'bus'],
    kind: 'device',
    referencePrefix: 'RP',
    symbol: {
      primitives: [{ type: 'polyline', points: zig }, up ? { type: 'polyline', points: [[-7, -14], [7, -14]] } : { type: 'polyline', points: [[-7, 14], [7, 14]] }, label(up ? '1' : '0', 10, up ? -14 : 14, 'left', 7)],
      referencePosition: { x: -14, y: 0 },
      valuePosition: { x: 14, y: 0 },
      hideValue: true,
    },
    pins: [pin('Y', 'Y', 0, up ? 20 : -20, up ? 'up' : 'down', 10, 'passive')],
    parameters: [],
    primaryParameter: null,
    simulation: null,
    digital: { description: 'Weak (resistive) logic driver', outputs: ['Y'], build: (ctx) => [{ kind: 'constant', name: ctx.reference, output: ctx.net('Y'), value: up ? HIGH : LOW, strength: 'weak' }] },
    footprint: { default: 'R_0805_2012Metric', alternatives: [], pinMap: { R_0805_2012Metric: { Y: '1' } }, supplyPads: { R_0805_2012Metric: { '2': up ? 'SUPPLY' : 'GND' } } },
    metadata: META,
  };
}

export const INDICATOR_COLORS: Record<string, string> = { red: '#ff3b30', green: '#34c759', yellow: '#ffcc00', blue: '#0a84ff' };

const colorParam: ParameterDefinition = {
  key: 'color',
  label: 'Color',
  kind: 'enum',
  default: 'red',
  options: Object.keys(INDICATOR_COLORS).map((c) => ({ value: c, label: c[0]!.toUpperCase() + c.slice(1) })),
  affectsSimulation: false,
};

const lamp: ComponentDefinition = {
  id: 'logic_indicator',
  name: 'Logic indicator',
  category: 'digital-io',
  description: 'Lights when its input is 1 during logic simulation (an ideal logic probe: it draws no current). Shows X in red and Z hollow.',
  keywords: ['indicator', 'led', 'lamp', 'probe', 'output', 'logic', 'digital'],
  kind: 'device',
  referencePrefix: 'L',
  symbol: {
    primitives: [{ type: 'circle', cx: 0, cy: 0, r: 9, fill: 'body' }, { type: 'polyline', points: [[-6, -6], [6, 6]], width: 0.6 }, { type: 'polyline', points: [[-6, 6], [6, -6]], width: 0.6 }],
    referencePosition: { x: 0, y: -17 },
    valuePosition: { x: 0, y: 17 },
    hideValue: true,
  },
  pins: [pin('A', 'A', -30, 0, 'right', 21, 'input')],
  parameters: [colorParam],
  primaryParameter: null,
  simulation: null,
  digital: { description: 'Logic probe (input only)', outputs: [], build: () => [] },
  indicator: { kind: 'lamp', pin: 'A', center: { x: 0, y: 0 }, radius: 9, colorParam: 'color' },
  footprint: null,
  metadata: META,
};

/** Seven-segment display, one input per segment (active high, like a common-cathode part). */
const SEGMENTS: Record<string, XY[] | 'dp'> = {
  a: [[-5, -22], [9, -22]],
  b: [[11, -20], [11, -2]],
  c: [[11, 2], [11, 20]],
  d: [[-5, 22], [9, 22]],
  e: [[-7, 2], [-7, 20]],
  f: [[-7, -20], [-7, -2]],
  g: [[-5, 0], [9, 0]],
  dp: 'dp',
};

const segmentPrimitive = (key: string): SymbolPrimitive => {
  const seg = SEGMENTS[key]!;
  return seg === 'dp' ? { type: 'circle', cx: 15, cy: 23, r: 1.6, fill: 'stroke' } : { type: 'polyline', points: seg, width: 2.6 };
};

const sevenSegment: ComponentDefinition = {
  id: 'seven_segment',
  name: 'Seven-segment display',
  category: 'digital-io',
  description: 'Logic-level seven-segment display: a segment lights when its input is 1 (ideal, draws no current).',
  keywords: ['seven segment', '7-segment', 'display', 'digit', 'output', 'logic'],
  kind: 'device',
  referencePrefix: 'DS',
  symbol: {
    primitives: [
      { type: 'rect', x: -20, y: -35, w: 44, h: 80, fill: 'body' },
      ...Object.keys(SEGMENTS).map((k, i) => label(k, -17, -30 + i * 10, 'left', 6)),
    ],
    referencePosition: { x: 2, y: -43 },
    valuePosition: { x: 0, y: 53 },
    hideValue: true,
  },
  pins: Object.keys(SEGMENTS).map((k, i) => ({ ...pin(k.toUpperCase(), k, -40, -30 + i * 10, 'right', 20, 'input'), optional: true })),
  parameters: [colorParam],
  primaryParameter: null,
  simulation: null,
  digital: { description: 'Logic display (inputs only)', outputs: [], build: () => [] },
  indicator: { kind: 'segments', colorParam: 'color', segments: Object.keys(SEGMENTS).map((k) => ({ pin: k.toUpperCase(), primitives: [segmentPrimitive(k)] })) },
  footprint: null,
  metadata: META,
};

export const DIGITAL_COMPONENTS: ComponentDefinition[] = [
  gate('and_gate', 'AND gate', 'and', 'and', false),
  gate('nand_gate', 'NAND gate', 'nand', 'and', true),
  gate('or_gate', 'OR gate', 'or', 'or', false),
  gate('nor_gate', 'NOR gate', 'nor', 'or', true),
  gate('xor_gate', 'XOR gate', 'xor', 'xor', false),
  gate('xnor_gate', 'XNOR gate', 'xnor', 'xor', true),
  inverterLike('not_gate', 'NOT gate (inverter)', 'not'),
  inverterLike('buffer_gate', 'Buffer', 'buf'),
  triState,
  flipFlop('dff'),
  flipFlop('jkff'),
  counter,
  clock,
  logicSwitch,
  pushButton,
  constant('1'),
  constant('0'),
  pull('up'),
  pull('down'),
  lamp,
  sevenSegment,
];
