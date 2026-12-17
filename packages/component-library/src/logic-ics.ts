import { HIGH, LOW, UNKNOWN, type DigitalDeviceSpec, type GateFunction, type Logic } from '@circuitforge/digital-simulator';
import type { ComponentDefinition, ComponentMetadata, DigitalContext, FootprintMapping, ParameterDefinition, PinDefinition, SupplyTie, SymbolPrimitive } from './types';

/**
 * 74HC-series logic ICs, each the whole real chip with its standard 16-pin
 * pinout. The logic model of each is composed from the simulator's
 * primitives (gates, latches, flip-flops, tri-state buffers) joined by nets
 * private to the instance, the way the datasheet's logic diagram builds it.
 * Gate delays are split so the pin-to-pin delays match the datasheet's
 * typical values (stated in each description). VCC (pin 16) and GND (pin 8)
 * are hidden supply pads; control inputs left unconnected act inactive in
 * simulation and are tied to that level on the board.
 */

const META = (partNumber: string, datasheet: string): ComponentMetadata => ({
  partNumber,
  datasheetUrl: `https://www.ti.com/lit/ds/symlink/${datasheet}.pdf`,
  symbolSource: 'CircuitForge original symbol',
  modelSource: 'CircuitForge 4-state logic model (ideal timing, no setup/hold checks)',
});

const ns = (v: number) => Math.round(v * 1000);
const levelOf = (tie: SupplyTie): Logic => (tie === 'GND' ? LOW : HIGH);

// ---------------------------------------------------------------------------
// Symbols: a labelled rectangle, inputs on the left and outputs on the right.

interface IcPin {
  /** Schematic pin number (ASCII mnemonic; the pad comes from the pin map). */
  number: string;
  name: string;
  /** Text inside the box (default: the name). */
  text?: string;
  side: 'left' | 'right';
  y: number;
  electrical: 'input' | 'output';
  activeLow?: boolean;
  clock?: boolean;
  optional?: boolean;
}

/** Box half-width and pin tip x (pins are 20 long, 14 with an inversion bubble). */
const HALF = 30;
const PIN_X = 50;

const text = (s: string, x: number, y: number, align: 'left' | 'center' | 'right', size = 7): SymbolPrimitive => ({ type: 'text', x, y, text: s, size, align });
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Pin name with an overline (active-low pins), kept close to its own text so stacked pins stay readable. */
function barText(s: string, x: number, y: number, align: 'left' | 'right', size = 7): SymbolPrimitive[] {
  const w = s.length * size * 0.6;
  const x0 = align === 'left' ? x : x - w;
  const bar = r2(y - size * 0.62);
  return [text(s, x, y, align, size), { type: 'polyline', points: [[r2(x0), bar], [r2(x0 + w), bar]], width: 0.8 }];
}

function icSymbol(title: string, top: number, bottom: number, pins: IcPin[]): { symbol: ComponentDefinition['symbol']; pins: PinDefinition[] } {
  // The part number sits at the bottom of the box, below the last pin row.
  const primitives: SymbolPrimitive[] = [{ type: 'rect', x: -HALF, y: top, w: 2 * HALF, h: bottom - top, fill: 'body' }, text(title, 0, bottom - 5, 'center', 6)];
  const defs: PinDefinition[] = [];
  for (const p of pins) {
    const left = p.side === 'left';
    const sign = left ? -1 : 1;
    if (p.activeLow) primitives.push({ type: 'circle', cx: sign * (HALF + 3), cy: p.y, r: 3, fill: 'body' });
    if (p.clock) primitives.push({ type: 'polyline', points: [[-HALF, p.y - 5], [-HALF + 6, p.y], [-HALF, p.y + 5]] });
    const label = p.text ?? p.name;
    const x = left ? -HALF + (p.clock ? 8 : 3) : HALF - 3;
    const align = left ? 'left' : 'right';
    primitives.push(...(p.activeLow ? barText(label, x, p.y, align) : [text(label, x, p.y, align)]));
    defs.push({
      number: p.number,
      name: p.name,
      position: { x: sign * PIN_X, y: p.y },
      toward: left ? 'right' : 'left',
      length: PIN_X - HALF - (p.activeLow ? 6 : 0),
      electrical: p.electrical,
      ...(p.optional ? { optional: true } : {}),
    });
  }
  return { symbol: { primitives, referencePosition: { x: 0, y: top - 8 }, valuePosition: { x: 0, y: bottom + 8 }, hideValue: true }, pins: defs };
}

// ---------------------------------------------------------------------------
// Footprints: every part comes in SOIC-16 (default) and DIP-16.

const PACKAGES = ['SOIC-16_3.9x9.9mm_P1.27mm', 'DIP-16_W7.62mm'] as const;

function package16(pads: Record<string, string>, ties: Record<string, SupplyTie>, pinoutNote: string): FootprintMapping {
  return {
    default: PACKAGES[0],
    alternatives: [PACKAGES[1]],
    pinMap: Object.fromEntries(PACKAGES.map((f) => [f, pads])),
    supplyPads: Object.fromEntries(PACKAGES.map((f) => [f, { '8': 'GND', '16': 'SUPPLY' } as Record<string, SupplyTie>])),
    unconnectedTies: ties,
    pinoutNote,
  };
}

// ---------------------------------------------------------------------------
// Building blocks for the logic models.

class Builder {
  readonly devices: DigitalDeviceSpec[] = [];
  constructor(
    readonly ctx: DigitalContext,
    private readonly ties: Record<string, SupplyTie>,
  ) {}

  private name(local: string): string {
    return `${this.ctx.reference}:${local}`;
  }

  net(local: string): number {
    return this.ctx.internal(local);
  }

  pin(number: string): number {
    return this.ctx.net(number);
  }

  /** An optional control input: its net, or — left unconnected — a net held at the level the board ties it to. */
  control(number: string): number {
    const net = this.ctx.optionalNet(number);
    if (net !== null) return net;
    const tied = this.ctx.internal(`tie_${number}`);
    this.devices.push({ kind: 'constant', name: this.name(`tie_${number}`), output: tied, value: levelOf(this.ties[number]!), strength: 'strong' });
    return tied;
  }

  gate(local: string, fn: GateFunction, inputs: number[], output: number, delayNs: number): number {
    this.devices.push({ kind: 'gate', name: this.name(local), fn, inputs, output, delayPs: ns(delayNs) });
    return output;
  }

  /** A gate driving a new internal net of the same name. */
  wire(local: string, fn: GateFunction, inputs: number[], delayNs: number): number {
    return this.gate(local, fn, inputs, this.net(local), delayNs);
  }

  push(device: DigitalDeviceSpec): void {
    this.devices.push({ ...device, name: this.name(device.name) });
  }
}

// ---------------------------------------------------------------------------
// 74HC138 — 3-to-8 line decoder / demultiplexer

const TIES_138: Record<string, SupplyTie> = { E1: 'GND', E2: 'GND', E3: 'SUPPLY' };

const decoder138: ComponentDefinition = (() => {
  const { symbol, pins } = icSymbol('74HC138', -50, 50, [
    ...[0, 1, 2].map((i): IcPin => ({ number: `A${i}`, name: `A${i}`, side: 'left', y: -40 + i * 10, electrical: 'input' })),
    { number: 'E1', name: 'E1', side: 'left', y: 10, electrical: 'input', activeLow: true, optional: true },
    { number: 'E2', name: 'E2', side: 'left', y: 20, electrical: 'input', activeLow: true, optional: true },
    { number: 'E3', name: 'E3', side: 'left', y: 30, electrical: 'input', optional: true },
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i): IcPin => ({ number: `Y${i}`, name: `Y${i}`, side: 'right', y: -40 + i * 10, electrical: 'output', activeLow: true, optional: true })),
  ]);
  return {
    id: 'decoder_74hc138',
    name: '74HC138 3-to-8 decoder',
    category: 'logic-ics',
    description:
      '3-to-8 line decoder/demultiplexer (74HC138). While enabled (E1 and E2 low, E3 high), the output Y0–Y7 selected by A2 A1 A0 goes low and the others stay high; otherwise all outputs are high. Outputs and E1, E2 are active low; unconnected enables are enabled. Typical delay at 5 V (TI CD74HC138, 15 pF): 13 ns from address to output; the enables are modelled with the same delay.',
    keywords: ['74hc138', '138', 'decoder', 'demultiplexer', 'demux', '3-to-8', '1-of-8', 'address', 'chip select', 'logic ic'],
    kind: 'device',
    referencePrefix: 'U',
    symbol,
    pins,
    parameters: [],
    primaryParameter: null,
    simulation: null,
    digital: {
      description: 'Gate-level 4-state model: input buffers and inverters (4 ns) feeding eight 6-input NAND gates (9 ns)',
      outputs: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `Y${i}`),
      build: (ctx) => {
        const b = new Builder(ctx, TIES_138);
        const addr = [0, 1, 2].map((i) => b.pin(`A${i}`));
        const high = addr.map((net, i) => b.wire(`a${i}`, 'buf', [net], 4));
        const low = addr.map((net, i) => b.wire(`na${i}`, 'not', [net], 4));
        const enable = [b.wire('ne1', 'not', [b.control('E1')], 4), b.wire('ne2', 'not', [b.control('E2')], 4), b.wire('e3', 'buf', [b.control('E3')], 4)];
        for (let n = 0; n < 8; n++) {
          const select = [0, 1, 2].map((bit) => ((n >> bit) & 1 ? high[bit]! : low[bit]!));
          b.gate(`y${n}`, 'nand', [...enable, ...select], b.pin(`Y${n}`), 9);
        }
        return b.devices;
      },
    },
    footprint: package16(
      { A0: '1', A1: '2', A2: '3', E1: '4', E2: '5', E3: '6', Y7: '7', Y6: '9', Y5: '10', Y4: '11', Y3: '12', Y2: '13', Y1: '14', Y0: '15' },
      TIES_138,
      '74HC138 pinout (A0=1, A1=2, A2=3, E1̅=4, E2̅=5, E3=6, Y7̅=7, GND=8, Y6̅–Y0̅=9–15, VCC=16)',
    ),
    metadata: META('74HC138', 'cd74hc138'),
  };
})();

// ---------------------------------------------------------------------------
// 74HC4511 — BCD to 7-segment latch / decoder / driver

const TIES_4511: Record<string, SupplyTie> = { LE: 'GND', BI: 'SUPPLY', LT: 'SUPPLY' };

/** Which BCD digits light each segment (datasheet function table: 6 and 9 have no tails, 10–15 blank). */
const BCD_SEGMENTS: Record<string, number[]> = {
  a: [0, 2, 3, 5, 7, 8, 9],
  b: [0, 1, 2, 3, 4, 7, 8, 9],
  c: [0, 1, 3, 4, 5, 6, 7, 8, 9],
  d: [0, 2, 3, 5, 6, 8],
  e: [0, 2, 6, 8],
  f: [0, 4, 5, 6, 8, 9],
  g: [2, 3, 4, 5, 6, 8, 9],
};

const decoder4511: ComponentDefinition = (() => {
  const segments = Object.keys(BCD_SEGMENTS);
  const { symbol, pins } = icSymbol('74HC4511', -40, 50, [
    ...[0, 1, 2, 3].map((i): IcPin => ({ number: `D${i}`, name: `D${i}`, side: 'left', y: -30 + i * 10, electrical: 'input' })),
    { number: 'LE', name: 'LE', side: 'left', y: 20, electrical: 'input', optional: true },
    { number: 'BI', name: 'BI', side: 'left', y: 30, electrical: 'input', activeLow: true, optional: true },
    { number: 'LT', name: 'LT', side: 'left', y: 40, electrical: 'input', activeLow: true, optional: true },
    // Same order and spacing as the seven-segment display's inputs, so straight wires connect them.
    ...segments.map((s, i): IcPin => ({ number: s, name: s, side: 'right', y: -30 + i * 10, electrical: 'output', optional: true })),
  ]);
  return {
    id: 'bcd_decoder_74hc4511',
    name: '74HC4511 BCD to 7-segment decoder',
    category: 'logic-ics',
    description:
      'BCD to 7-segment latch/decoder/driver (74HC4511). Segment outputs a–g are active high, for a common-cathode display (wire them straight to the seven-segment display). D0 is the least significant bit; codes 10–15 blank the display, and 6 and 9 are shown without tails. LT low lights every segment, BI low blanks the display, and LE high holds the digit present when LE went high. Unconnected LE is transparent; unconnected BI and LT are inactive. Typical delays at 5 V (TI CD74HC4511, 15 pF): data 25 ns, LE 23 ns, BI 18 ns, LT 13 ns.',
    keywords: ['74hc4511', '4511', 'bcd', 'seven segment', '7-segment', 'decoder', 'driver', 'latch', 'display', 'digit'],
    kind: 'device',
    referencePrefix: 'U',
    symbol,
    pins,
    parameters: [],
    primaryParameter: null,
    simulation: null,
    digital: {
      description: 'Gate-level 4-state model: input buffers, four transparent latches (unknown until loaded), a BCD minterm decoder, and blanking and lamp-test gates',
      outputs: segments,
      build: (ctx) => {
        const b = new Builder(ctx, TIES_4511);
        const le = b.control('LE');
        const bi = b.control('BI');
        const lt = b.control('LT');
        const q: number[] = [];
        const nq: number[] = [];
        for (let i = 0; i < 4; i++) {
          const d = b.wire(`d${i}`, 'buf', [b.pin(`D${i}`)], 2);
          q.push(b.net(`q${i}`));
          nq.push(b.net(`nq${i}`));
          // Transparent while LE is low; holds while LE is high.
          b.push({ kind: 'latch', name: `latch${i}`, d, en: le, enActiveLow: true, q: q[i]!, qn: nq[i]!, delayPs: ns(2), initial: UNKNOWN });
        }
        const minterm = Array.from({ length: 10 }, (_, digit) => b.wire(`m${digit}`, 'and', [0, 1, 2, 3].map((bit) => ((digit >> bit) & 1 ? q[bit]! : nq[bit]!)), 2));
        for (const s of segments) {
          const lit = b.wire(`s_${s}`, 'or', BCD_SEGMENTS[s]!.map((digit) => minterm[digit]!), 1);
          const blanked = b.wire(`bl_${s}`, 'nand', [bi, lit], 5); // low = segment on
          b.gate(`lt_${s}`, 'nand', [lt, blanked], b.pin(s), 13); // LT low forces every segment on
        }
        return b.devices;
      },
    },
    footprint: package16(
      { D1: '1', D2: '2', LT: '3', BI: '4', LE: '5', D3: '6', D0: '7', e: '9', d: '10', c: '11', b: '12', a: '13', g: '14', f: '15' },
      TIES_4511,
      '74HC4511 pinout (D1=1, D2=2, LT̅=3, BI̅=4, LE=5, D3=6, D0=7, GND=8, e=9, d=10, c=11, b=12, a=13, g=14, f=15, VCC=16)',
    ),
    metadata: META('74HC4511', 'cd74hc4511'),
  };
})();

// ---------------------------------------------------------------------------
// 74HC595 — 8-bit shift register with output latches

const TIES_595: Record<string, SupplyTie> = { SRCLR: 'SUPPLY', OE: 'GND' };
const Q595 = ['QA', 'QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH'];

const powerUp595: ParameterDefinition = {
  key: 'initial',
  label: 'Power-up state',
  kind: 'enum',
  default: '0',
  options: [
    { value: '0', label: '0 (cleared)' },
    { value: 'X', label: 'Unknown (X) until shifted in or cleared' },
  ],
  description: 'Contents of the shift register and the output latches at power-up.',
  affectsSimulation: true,
};

const shift595: ComponentDefinition = (() => {
  const { symbol, pins } = icSymbol('74HC595', -50, 60, [
    { number: 'SER', name: 'SER', side: 'left', y: -40, electrical: 'input' },
    { number: 'SRCLK', name: 'SRCLK', side: 'left', y: -20, electrical: 'input', clock: true },
    { number: 'SRCLR', name: 'SRCLR', side: 'left', y: -10, electrical: 'input', activeLow: true, optional: true },
    { number: 'RCLK', name: 'RCLK', side: 'left', y: 10, electrical: 'input', clock: true },
    { number: 'OE', name: 'OE', side: 'left', y: 30, electrical: 'input', activeLow: true, optional: true },
    ...Q595.map((q, i): IcPin => ({ number: q, name: q, side: 'right', y: -40 + i * 10, electrical: 'output', optional: true })),
    { number: 'QHS', name: "QH'", text: 'QH′', side: 'right', y: 50, electrical: 'output', optional: true },
  ]);
  return {
    id: 'shift_register_74hc595',
    name: '74HC595 shift register',
    category: 'sequential',
    description:
      "8-bit serial-in shift register with output latches (74HC595). Each rising SRCLK shifts SER into the first stage (QH' is the last stage, for chaining the next 595); a rising RCLK copies the shift register into the latches, which drive QA–QH while OE is low (high impedance while OE is high). SRCLR low clears the shift register. Unconnected SRCLR is inactive and unconnected OE enables the outputs. Typical delays (TI SN74HC595, 4.5 V, 50 pF): SRCLK to QH' 17 ns, RCLK to QA–QH 17 ns, OE to outputs 15 ns.",
    keywords: ['74hc595', '595', 'shift register', 'serial in parallel out', 'sipo', 'latch', 'output expander', 'spi', 'sequential'],
    kind: 'device',
    referencePrefix: 'U',
    symbol,
    pins,
    parameters: [powerUp595],
    primaryParameter: null,
    simulation: null,
    digital: {
      description: '4-state model: 8 shift flip-flops (rising SRCLK, async clear), 8 storage flip-flops (rising RCLK) and 8 tri-state output buffers',
      outputs: [...Q595, 'QHS'],
      build: (ctx) => {
        const b = new Builder(ctx, TIES_595);
        const initial: Logic = ctx.text('initial') === 'X' ? UNKNOWN : LOW;
        const srclk = b.pin('SRCLK');
        const rclk = b.pin('RCLK');
        const clear = ctx.optionalNet('SRCLR'); // unconnected = never cleared
        const oe = b.control('OE');
        let data = b.pin('SER');
        for (let i = 0; i < 8; i++) {
          const stage = b.net(`s${i}`);
          b.push({ kind: 'dff', name: `sr${i}`, d: data, clk: srclk, preN: null, clrN: clear, q: stage, qn: b.net(`ns${i}`), delayPs: ns(15), initial });
          const latch = b.net(`r${i}`);
          b.push({ kind: 'dff', name: `st${i}`, d: stage, clk: rclk, preN: null, clrN: null, q: latch, qn: b.net(`nr${i}`), delayPs: ns(2), initial });
          b.push({ kind: 'tristate', name: `oe${i}`, input: latch, enable: oe, enableActiveLow: true, output: b.pin(Q595[i]!), delayPs: ns(15) });
          data = stage;
        }
        b.gate('qhs', 'buf', [data], b.pin('QHS'), 2);
        return b.devices;
      },
    },
    footprint: package16(
      { QB: '1', QC: '2', QD: '3', QE: '4', QF: '5', QG: '6', QH: '7', QHS: '9', SRCLR: '10', SRCLK: '11', RCLK: '12', OE: '13', SER: '14', QA: '15' },
      TIES_595,
      '74HC595 pinout (QB–QH=1–7, GND=8, QH′=9, SRCLR̅=10, SRCLK=11, RCLK=12, OE̅=13, SER=14, QA=15, VCC=16)',
    ),
    metadata: META('74HC595', 'sn74hc595'),
  };
})();

// ---------------------------------------------------------------------------
// 74HC283 — 4-bit binary full adder with fast carry

const TIES_283: Record<string, SupplyTie> = { C0: 'GND' };

const adder283: ComponentDefinition = (() => {
  const bits = [1, 2, 3, 4];
  const { symbol, pins } = icSymbol('74HC283', -70, 50, [
    ...bits.map((i): IcPin => ({ number: `A${i}`, name: `A${i}`, side: 'left', y: -70 + i * 10, electrical: 'input' })),
    ...bits.map((i): IcPin => ({ number: `B${i}`, name: `B${i}`, side: 'left', y: -20 + i * 10, electrical: 'input' })),
    { number: 'C0', name: 'C0', side: 'left', y: 40, electrical: 'input', optional: true },
    ...bits.map((i): IcPin => ({ number: `S${i}`, name: `Σ${i}`, side: 'right', y: -70 + i * 10, electrical: 'output', optional: true })),
    { number: 'C4', name: 'C4', side: 'right', y: 40, electrical: 'output', optional: true },
  ]);
  return {
    id: 'adder_74hc283',
    name: '74HC283 4-bit adder',
    category: 'logic-ics',
    description:
      '4-bit binary full adder with fast carry (74HC283): Σ1–Σ4 with carry out C4 is A + B + C0, where A1, B1 and Σ1 are the least significant bits. Chain adders by wiring C4 to the next C0. Unconnected C0 is 0. Typical delays at 5 V (TI CD74HC283, 15 pF): C0 to Σ 13–19 ns, A/B to Σ 18 ns, to C4 16 ns.',
    keywords: ['74hc283', '283', 'adder', 'full adder', 'binary', 'arithmetic', 'carry', 'sum', 'alu'],
    kind: 'device',
    referencePrefix: 'U',
    symbol,
    pins,
    parameters: [],
    primaryParameter: null,
    simulation: null,
    digital: {
      description: 'Gate-level 4-state model: propagate (XOR) and generate (AND) gates, two-level carry lookahead, and sum XOR gates',
      outputs: ['S1', 'S2', 'S3', 'S4', 'C4'],
      build: (ctx) => {
        const b = new Builder(ctx, TIES_283);
        const p = bits.map((i) => b.wire(`p${i}`, 'xor', [b.pin(`A${i}`), b.pin(`B${i}`)], 3));
        const g = bits.map((i) => b.wire(`g${i}`, 'and', [b.pin(`A${i}`), b.pin(`B${i}`)], 3));
        const c0 = b.wire('c0', 'buf', [b.control('C0')], 4);
        // carry[k] into bit k (k = 0 is C0): G(k-1) + P(k-1)·G(k-2) + … + P(k-1)…P0·C0
        const carry: number[] = [c0];
        const orDelay = [3, 3, 3, 9];
        for (let k = 1; k <= 4; k++) {
          const terms: number[] = [g[k - 1]!];
          for (let j = k - 2; j >= -1; j--) {
            const props = p.slice(j + 1, k);
            terms.push(b.wire(`t${k}_${j + 1}`, 'and', [...props, j >= 0 ? g[j]! : c0], 3));
          }
          carry.push(k === 4 ? b.gate('c4', 'or', terms, b.pin('C4'), orDelay[3]!) : b.wire(`c${k}`, 'or', terms, orDelay[k - 1]!));
        }
        const sumDelay = [9, 5, 6, 9];
        bits.forEach((i, k) => b.gate(`sum${i}`, 'xor', [p[k]!, carry[k]!], b.pin(`S${i}`), sumDelay[k]!));
        return b.devices;
      },
    },
    footprint: package16(
      { S2: '1', B2: '2', A2: '3', S1: '4', A1: '5', B1: '6', C0: '7', C4: '9', S4: '10', B4: '11', A4: '12', S3: '13', A3: '14', B3: '15' },
      TIES_283,
      '74HC283 pinout (Σ2=1, B2=2, A2=3, Σ1=4, A1=5, B1=6, C0=7, GND=8, C4=9, Σ4=10, B4=11, A4=12, Σ3=13, A3=14, B3=15, VCC=16)',
    ),
    metadata: META('74HC283', 'cd74hc283'),
  };
})();

// ---------------------------------------------------------------------------
// 74HC157 — quad 2-input multiplexer

const TIES_157: Record<string, SupplyTie> = { E: 'GND' };
const CHANNELS = [1, 2, 3, 4];

const mux157: ComponentDefinition = (() => {
  const { symbol, pins } = icSymbol('74HC157', -70, 50, [
    ...CHANNELS.flatMap((n): IcPin[] => [
      { number: `${n}I0`, name: `${n}I0`, side: 'left', y: -80 + n * 20, electrical: 'input' },
      { number: `${n}I1`, name: `${n}I1`, side: 'left', y: -70 + n * 20, electrical: 'input' },
    ]),
    { number: 'S', name: 'S', side: 'left', y: 30, electrical: 'input' },
    { number: 'E', name: 'E', side: 'left', y: 40, electrical: 'input', activeLow: true, optional: true },
    ...CHANNELS.map((n): IcPin => ({ number: `${n}Y`, name: `${n}Y`, side: 'right', y: -80 + n * 20, electrical: 'output', optional: true })),
  ]);
  return {
    id: 'mux_74hc157',
    name: '74HC157 quad 2-input multiplexer',
    category: 'logic-ics',
    description:
      'Quad 2-input multiplexer with common select and enable (74HC157): each output nY follows nI0 while S is low and nI1 while S is high. E is active low: E high forces every output low, and an unconnected E is enabled. Typical delays at 5 V (TI CD74HC157, 15 pF): data 10 ns, E 11 ns, S 12 ns.',
    keywords: ['74hc157', '157', 'multiplexer', 'mux', 'data selector', 'selector', '2-to-1', 'quad'],
    kind: 'device',
    referencePrefix: 'U',
    symbol,
    pins,
    parameters: [],
    primaryParameter: null,
    simulation: null,
    digital: {
      description: 'Gate-level 4-state model: select and enable inverters (2 ns, 1 ns), AND gates (4 ns) and OR gates (6 ns)',
      outputs: CHANNELS.map((n) => `${n}Y`),
      build: (ctx) => {
        const b = new Builder(ctx, TIES_157);
        const s = b.pin('S');
        const sLow = b.wire('ns', 'not', [s], 2);
        const sHigh = b.wire('s', 'buf', [s], 2);
        const enabled = b.wire('ne', 'not', [b.control('E')], 1);
        for (const n of CHANNELS) {
          const from0 = b.wire(`a${n}`, 'and', [enabled, sLow, b.pin(`${n}I0`)], 4);
          const from1 = b.wire(`b${n}`, 'and', [enabled, sHigh, b.pin(`${n}I1`)], 4);
          b.gate(`y${n}`, 'or', [from0, from1], b.pin(`${n}Y`), 6);
        }
        return b.devices;
      },
    },
    footprint: package16(
      { S: '1', '1I0': '2', '1I1': '3', '1Y': '4', '2I0': '5', '2I1': '6', '2Y': '7', '3Y': '9', '3I1': '10', '3I0': '11', '4Y': '12', '4I1': '13', '4I0': '14', E: '15' },
      TIES_157,
      '74HC157 pinout (S=1, 1I0=2, 1I1=3, 1Y=4, 2I0=5, 2I1=6, 2Y=7, GND=8, 3Y=9, 3I1=10, 3I0=11, 4Y=12, 4I1=13, 4I0=14, E̅=15, VCC=16)',
    ),
    metadata: META('74HC157', 'cd74hc157'),
  };
})();

/** 74HC-series logic ICs composed from the logic simulator’s primitives. */
export const LOGIC_IC_COMPONENTS: ComponentDefinition[] = [decoder138, decoder4511, shift595, adder283, mux157];
