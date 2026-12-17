import { describe, expect, it } from 'vitest';
import { DigitalSimulator, HIGH, LOW, toChar, type Logic } from '@circuitforge/digital-simulator';
import { produce } from 'immer';
import { buildDigitalCircuit } from '../digital';
import { runErc } from '../erc';
import { buildCircuitIR } from '../netlist';
import { renderSpice } from '../spice';
import { TestCircuit, library } from './helpers';

/**
 * The 74HC logic ICs against their datasheet function tables (TI CD74HC138,
 * CD74HC4511, SN74HC595, CD74HC283, CD74HC157) and typical delays, simulated
 * through the schematic → logic build, so the internal nets and the defaults
 * of unconnected control inputs are exercised too.
 */

const NS = 1000;
const bit = (v: number, i: number): Logic => (((v >> i) & 1) as Logic);

/** One IC with a logic switch on each listed input and a label on each listed output. */
function bench(type: string, inputs: string[], outputs: string[], properties: Record<string, string> = {}) {
  const c = new TestCircuit();
  const id = c.part(type, 0, 0, 0, properties);
  const ic = c.sheet.components.find((x) => x.id === id)!;
  const at = (pin: string) => ic.pins.find((p) => p.number === pin)!.position;
  const switches: Record<string, string> = {};
  inputs.forEach((pin, i) => {
    switches[pin] = c.part('logic_switch', -400, -300 + i * 30);
    c.label(`IN_${pin}`, -370, -300 + i * 30);
    c.label(`IN_${pin}`, at(pin).x, at(pin).y);
  });
  for (const pin of outputs) c.label(`OUT_${pin}`, at(pin).x, at(pin).y);
  const build = buildDigitalCircuit(c.doc, c.connectivity(), library);
  expect(build.diagnostics).toEqual([]);
  const sim = new DigitalSimulator(build.spec!);
  let t = 0;
  const net = (name: string) => {
    const index = build.netIndex[`net:${name}`];
    if (index === undefined) throw new Error(`no net ${name}`);
    return index;
  };
  return {
    c,
    build,
    sim,
    get t() {
      return t;
    },
    set(values: Record<string, Logic>) {
      for (const [pin, v] of Object.entries(values)) sim.setInput(build.interactive[switches[pin]!]!, v);
    },
    run(ns = 200) {
      t += ns * NS;
      const r = sim.runUntil(t);
      expect(r.error).toBeNull();
    },
    out: (pin: string) => toChar(sim.value(net(`OUT_${pin}`))),
    outs: (pins: string[]) => pins.map((p) => toChar(sim.value(net(`OUT_${p}`)))).join(''),
    /** Time of the last change of an output, in ns after `from` (ps). */
    delay: (pin: string, from: number) => {
      const h = sim.netHistory(net(`OUT_${pin}`));
      return (h.times[h.times.length - 1]! - from) / NS;
    },
  };
}

describe('74HC138 3-to-8 decoder', () => {
  const Y = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `Y${i}`);

  it('function table: all 64 address and enable combinations', () => {
    const b = bench('decoder_74hc138', ['A0', 'A1', 'A2', 'E1', 'E2', 'E3'], Y);
    for (let v = 0; v < 64; v++) {
      const addr = v & 7;
      const [e1, e2, e3] = [bit(v, 3), bit(v, 4), bit(v, 5)];
      b.set({ A0: bit(v, 0), A1: bit(v, 1), A2: bit(v, 2), E1: e1, E2: e2, E3: e3 });
      b.run();
      const enabled = e1 === LOW && e2 === LOW && e3 === HIGH;
      const expected = Y.map((_, n) => (enabled && n === addr ? '0' : '1')).join('');
      expect(b.outs(Y), `A=${addr} E1=${e1} E2=${e2} E3=${e3}`).toBe(expected);
    }
  });

  it('unconnected enables leave the decoder enabled', () => {
    const b = bench('decoder_74hc138', ['A0', 'A1', 'A2'], Y);
    b.set({ A0: HIGH, A1: LOW, A2: HIGH });
    b.run();
    expect(b.outs(Y)).toBe('11111011');
  });

  it('address and enable to output: 13 ns (datasheet typical at 5 V)', () => {
    const b = bench('decoder_74hc138', ['A0', 'A1', 'A2', 'E3'], Y);
    b.set({ A0: LOW, A1: LOW, A2: LOW, E3: HIGH });
    b.run();
    let from = b.t;
    b.set({ A0: HIGH });
    b.run();
    expect([b.delay('Y0', from), b.delay('Y1', from)]).toEqual([13, 13]);
    from = b.t;
    b.set({ E3: LOW });
    b.run();
    expect(b.delay('Y1', from)).toBe(13);
  });
});

/** CD74HC4511 function table, segments a–g (D0 = least significant bit). */
const SEVEN_SEGMENT: Record<number, string> = {
  0: '1111110',
  1: '0110000',
  2: '1101101',
  3: '1111001',
  4: '0110011',
  5: '1011011',
  6: '0011111',
  7: '1110000',
  8: '1111111',
  9: '1110011',
};
const digit = (code: number) => SEVEN_SEGMENT[code] ?? '0000000';
const SEG = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
const D = ['D0', 'D1', 'D2', 'D3'];
const code = (n: number) => Object.fromEntries(D.map((p, i) => [p, bit(n, i)]));

describe('74HC4511 BCD to 7-segment decoder', () => {
  it('all 16 codes: digits 0–9 (6 and 9 without tails), 10–15 blank', () => {
    const b = bench('bcd_decoder_74hc4511', D, SEG);
    for (let n = 0; n < 16; n++) {
      b.set(code(n));
      b.run();
      expect(b.outs(SEG), `code ${n}`).toBe(digit(n));
    }
  });

  it('LT low lights every segment (even blanked), BI low blanks, for every code', () => {
    const b = bench('bcd_decoder_74hc4511', [...D, 'BI', 'LT'], SEG);
    for (let n = 0; n < 16; n++) {
      b.set({ ...code(n), BI: HIGH, LT: LOW });
      b.run();
      expect(b.outs(SEG), `lamp test, code ${n}`).toBe('1111111');
      b.set({ BI: LOW });
      b.run();
      expect(b.outs(SEG), `lamp test over blanking, code ${n}`).toBe('1111111');
      b.set({ LT: HIGH });
      b.run();
      expect(b.outs(SEG), `blanking, code ${n}`).toBe('0000000');
      b.set({ BI: HIGH });
      b.run();
      expect(b.outs(SEG), `code ${n}`).toBe(digit(n));
    }
  });

  it('LE high holds the digit present when LE went high; LE low is transparent', () => {
    const b = bench('bcd_decoder_74hc4511', [...D, 'LE'], SEG);
    b.set({ ...code(3), LE: LOW });
    b.run();
    expect(b.outs(SEG)).toBe(digit(3));
    b.set({ LE: HIGH });
    b.run();
    for (const n of [5, 8, 12, 0]) {
      b.set(code(n));
      b.run();
      expect(b.outs(SEG), `holding 3 while D = ${n}`).toBe(digit(3));
    }
    b.set({ LE: LOW });
    b.run();
    expect(b.outs(SEG)).toBe(digit(0));
    // Blanking and lamp test act on the held digit too.
    b.set({ ...code(7) });
    b.run();
    b.set({ LE: HIGH });
    b.run();
    b.set(code(1));
    b.run();
    expect(b.outs(SEG)).toBe(digit(7));
  });

  it('a latch closed at power-up holds an unknown digit until LE goes low', () => {
    const b = bench('bcd_decoder_74hc4511', [...D, 'LE'], SEG);
    b.set({ ...code(4), LE: HIGH });
    b.run();
    expect(b.outs(SEG)).toBe('XXXXXXX');
    b.set({ LE: LOW });
    b.run();
    expect(b.outs(SEG)).toBe(digit(4));
  });

  it('delays match the datasheet typicals at 5 V: data 25 ns, LE 23 ns, BI 18 ns, LT 13 ns', () => {
    const b = bench('bcd_decoder_74hc4511', [...D, 'LE', 'BI', 'LT'], SEG);
    b.set({ ...code(1), LE: LOW, BI: HIGH, LT: HIGH });
    b.run();
    let from = b.t;
    b.set(code(7)); // segment a turns on
    b.run();
    expect(b.delay('a', from)).toBe(25);
    b.set({ LE: HIGH });
    b.run();
    b.set(code(1));
    b.run();
    from = b.t;
    b.set({ LE: LOW }); // the latch opens: back to 1, segment a turns off
    b.run();
    expect(b.delay('a', from)).toBe(23);
    from = b.t;
    b.set({ BI: LOW });
    b.run();
    expect(b.delay('b', from)).toBe(18);
    from = b.t;
    b.set({ LT: LOW });
    b.run();
    expect(b.delay('b', from)).toBe(13);
  });
});

describe('74HC595 shift register', () => {
  const Q = ['QA', 'QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH'];
  const IN = ['SER', 'SRCLK', 'SRCLR', 'RCLK', 'OE'];

  function shifter(properties: Record<string, string> = {}, inputs = IN) {
    const b = bench('shift_register_74hc595', inputs, [...Q, 'QHS'], properties);
    const pulse = (pin: string) => {
      b.set({ [pin]: HIGH });
      b.run(100);
      b.set({ [pin]: LOW });
      b.run(100);
    };
    /** Shifts the bits in, first bit first (it ends up in QH). */
    const shift = (bits: string) => {
      for (const c of bits) {
        b.set({ SER: c === '1' ? HIGH : LOW });
        b.run(100);
        pulse('SRCLK');
      }
    };
    return { b, pulse, shift };
  }

  it('shifts on SRCLK, shows the latches only after RCLK, and drives QH′ from the last stage', () => {
    const { b, pulse, shift } = shifter();
    b.set({ SRCLR: HIGH, OE: LOW, SRCLK: LOW, RCLK: LOW });
    b.run();
    expect(b.outs([...Q, 'QHS'])).toBe('000000000');
    shift('10110010');
    // Shifted, not latched yet: the outputs still show the power-up 0s, QH′ shows the first bit.
    expect(b.outs(Q)).toBe('00000000');
    expect(b.out('QHS')).toBe('1');
    pulse('RCLK');
    // First bit shifted is in QH: QA..QH read the sequence backwards.
    expect(b.outs(Q)).toBe('01001101');
    // Shifting more changes the shift register (QH′) but not the latched outputs.
    shift('0');
    expect(b.out('QHS')).toBe('0');
    expect(b.outs(Q)).toBe('01001101');
    pulse('RCLK');
    expect(b.outs(Q)).toBe('00100110');
  });

  it('OE high puts QA–QH in high impedance; QH′ keeps driving', () => {
    const { b, pulse, shift } = shifter();
    b.set({ SRCLR: HIGH, OE: LOW });
    b.run();
    shift('11110000');
    pulse('RCLK');
    expect(b.outs(Q)).toBe('00001111');
    b.set({ OE: HIGH });
    b.run();
    expect(b.outs(Q)).toBe('ZZZZZZZZ');
    expect(b.out('QHS')).toBe('1');
    b.set({ OE: LOW });
    b.run();
    expect(b.outs(Q)).toBe('00001111');
  });

  it('SRCLR low clears the shift register at once; the latches keep their value until RCLK', () => {
    const { b, pulse, shift } = shifter();
    b.set({ SRCLR: HIGH, OE: LOW });
    b.run();
    shift('11111111');
    pulse('RCLK');
    expect(b.outs([...Q, 'QHS'])).toBe('111111111');
    b.set({ SRCLR: LOW });
    b.run();
    expect(b.out('QHS')).toBe('0');
    expect(b.outs(Q)).toBe('11111111');
    shift('1'); // shifting is blocked while cleared
    expect(b.out('QHS')).toBe('0');
    pulse('RCLK');
    expect(b.outs(Q)).toBe('00000000');
  });

  it('with SRCLK and RCLK tied together the outputs are one clock behind (datasheet note)', () => {
    const c = new TestCircuit();
    c.part('shift_register_74hc595', 0, 0); // SER (-50,-40), SRCLK (-50,-20), RCLK (-50,10), QA (50,-40), QB (50,-30)
    const ser = c.part('logic_switch', -400, -300); // Y (-370,-300)
    const clk = c.part('logic_switch', -400, -270);
    c.label('SER', -370, -300);
    c.label('SER', -50, -40);
    c.label('CLK', -370, -270);
    c.label('CLK', -50, -20);
    c.label('CLK', -50, 10);
    c.label('QA', 50, -40);
    c.label('QB', 50, -30);
    const build = buildDigitalCircuit(c.doc, c.connectivity(), library);
    expect(build.diagnostics).toEqual([]);
    const sim = new DigitalSimulator(build.spec!);
    const q = () => ['QA', 'QB'].map((n) => toChar(sim.value(build.netIndex[`net:${n}`]!))).join('');
    let t = 0;
    const step = (bit: Logic) => {
      sim.setInput(build.interactive[ser]!, bit);
      sim.runUntil((t += 100 * NS));
      sim.setInput(build.interactive[clk]!, HIGH);
      sim.runUntil((t += 100 * NS));
      sim.setInput(build.interactive[clk]!, LOW);
      sim.runUntil((t += 100 * NS));
    };
    step(HIGH);
    expect(q()).toBe('00'); // the latches took the stages before they shifted
    step(LOW);
    expect(q()).toBe('10');
    step(LOW);
    expect(q()).toBe('01');
  });

  it('unconnected SRCLR and OE: never cleared, outputs enabled', () => {
    const { b, pulse, shift } = shifter({}, ['SER', 'SRCLK', 'RCLK']);
    b.run();
    shift('1');
    pulse('RCLK');
    expect(b.outs(Q)).toBe('10000000');
  });

  it('power-up state X: unknown until every stage has been shifted, then latched', () => {
    const { b, pulse, shift } = shifter({ initial: 'X' });
    b.set({ SRCLR: HIGH, OE: LOW });
    b.run();
    expect(b.outs(Q)).toBe('XXXXXXXX');
    shift('1010');
    pulse('RCLK');
    expect(b.outs(Q)).toBe('0101XXXX');
    shift('0011');
    pulse('RCLK');
    expect(b.outs(Q)).toBe('11000101');
  });

  it('delays: SRCLK to QH′ 17 ns, RCLK to QA 17 ns, OE to QA 15 ns (datasheet typicals)', () => {
    const { b, shift } = shifter();
    b.set({ SRCLR: HIGH, OE: LOW });
    b.run();
    shift('1111111');
    b.set({ SER: HIGH });
    b.run();
    let from = b.t;
    b.set({ SRCLK: HIGH });
    b.run();
    expect(b.delay('QHS', from)).toBe(17);
    from = b.t;
    b.set({ RCLK: HIGH });
    b.run();
    expect(b.delay('QA', from)).toBe(17);
    from = b.t;
    b.set({ OE: HIGH });
    b.run();
    expect(b.delay('QA', from)).toBe(15);
  });

  it('several 595 outputs may share a bus (tri-state): no multiple-driver warning', () => {
    const c = new TestCircuit();
    c.part('shift_register_74hc595', 0, 0);
    c.part('shift_register_74hc595', 0, 200);
    c.label('BUS', 50, -40); // U1.QA
    c.label('BUS', 50, 160); // U2.QA
    const build = buildDigitalCircuit(c.doc, c.connectivity(), library);
    expect(build.diagnostics.map((d) => d.code)).not.toContain('MULTIPLE_DRIVERS');
  });
});

describe('74HC283 4-bit adder', () => {
  const A = ['A1', 'A2', 'A3', 'A4'];
  const B = ['B1', 'B2', 'B3', 'B4'];
  const OUT = ['S1', 'S2', 'S3', 'S4', 'C4'];

  it('all 512 input combinations: Σ + 16·C4 = A + B + C0', () => {
    const b = bench('adder_74hc283', [...A, ...B, 'C0'], OUT);
    for (let v = 0; v < 512; v++) {
      const a = v & 15;
      const bb = (v >> 4) & 15;
      const c0 = bit(v, 8);
      b.set({ ...Object.fromEntries(A.map((p, i) => [p, bit(a, i)])), ...Object.fromEntries(B.map((p, i) => [p, bit(bb, i)])), C0: c0 });
      b.run(100);
      const sum = a + bb + c0;
      const expected = OUT.map((_, i) => String(bit(sum, i))).join('');
      expect(b.outs(OUT), `${a} + ${bb} + ${c0}`).toBe(expected);
    }
  });

  it('unconnected C0 adds 0', () => {
    const b = bench('adder_74hc283', [...A, ...B], OUT);
    b.set({ A1: HIGH, A2: HIGH, A3: HIGH, A4: HIGH, B1: HIGH, B2: LOW, B3: LOW, B4: LOW }); // 15 + 1
    b.run();
    expect(b.outs(OUT)).toBe('00001');
  });

  it('carry delays: C0 to Σ1..Σ4 13/15/16/19 ns and to C4 16 ns, A1 to Σ4 18 ns (datasheet typicals)', () => {
    const b = bench('adder_74hc283', [...A, ...B, 'C0'], OUT);
    b.set({ A1: HIGH, A2: HIGH, A3: HIGH, A4: HIGH, B1: LOW, B2: LOW, B3: LOW, B4: LOW, C0: LOW });
    b.run();
    let from = b.t;
    b.set({ C0: HIGH }); // 15 + 0 + 1 = 16: the carry ripples through every bit
    b.run();
    expect(OUT.map((p) => b.delay(p, from))).toEqual([13, 15, 16, 19, 16]);
    b.set({ C0: LOW, B1: HIGH, A1: LOW }); // 14 + 1
    b.run();
    from = b.t;
    b.set({ A1: HIGH }); // 15 + 1: A1 generates the carry
    b.run();
    expect(b.delay('S4', from)).toBe(18);
  });
});

describe('74HC157 quad 2-input multiplexer', () => {
  const CH = [1, 2, 3, 4];
  const DATA = CH.flatMap((n) => [`${n}I0`, `${n}I1`]);
  const Y = CH.map((n) => `${n}Y`);

  it('function table: every select, enable and data combination (1024)', () => {
    const b = bench('mux_74hc157', [...DATA, 'S', 'E'], Y);
    for (let v = 0; v < 1024; v++) {
      const s = bit(v, 8);
      const e = bit(v, 9);
      b.set({ ...Object.fromEntries(DATA.map((p, i) => [p, bit(v, i)])), S: s, E: e });
      b.run(50);
      const expected = CH.map((_, k) => (e === HIGH ? '0' : String(bit(v, 2 * k + s)))).join('');
      expect(b.outs(Y), `S=${s} E=${e} data=${(v & 255).toString(2)}`).toBe(expected);
    }
  });

  it('unconnected E is enabled', () => {
    const b = bench('mux_74hc157', [...DATA, 'S'], Y);
    b.set({ '1I0': HIGH, '2I1': HIGH, '3I0': HIGH, '4I1': HIGH, S: LOW });
    b.run();
    expect(b.outs(Y)).toBe('1010');
    b.set({ S: HIGH });
    b.run();
    expect(b.outs(Y)).toBe('0101');
  });

  it('delays: data 10 ns, E 11 ns, S 12 ns (datasheet typicals at 5 V)', () => {
    const b = bench('mux_74hc157', [...DATA, 'S', 'E'], ['1Y']);
    b.set({ '1I0': LOW, '1I1': HIGH, S: LOW, E: LOW });
    b.run();
    let from = b.t;
    b.set({ '1I0': HIGH });
    b.run();
    expect(b.delay('1Y', from)).toBe(10);
    from = b.t;
    b.set({ E: HIGH });
    b.run();
    expect(b.delay('1Y', from)).toBe(11);
    b.set({ E: LOW, '1I0': LOW });
    b.run();
    from = b.t;
    b.set({ S: HIGH });
    b.run();
    expect(b.delay('1Y', from)).toBe(12);
  });
});

describe('internal nets', () => {
  it('stay private to each instance and out of the schematic net list', () => {
    const c = new TestCircuit();
    c.part('mux_74hc157', 0, 0);
    c.part('mux_74hc157', 0, 200);
    const build = buildDigitalCircuit(c.doc, c.connectivity(), library);
    const schematicNets = new Set(c.connectivity().nets.map((n) => n.id));
    expect(build.nets.every((n) => schematicNets.has(n.netId))).toBe(true);
    const internal = build.spec!.nets.slice(build.nets.length);
    expect(internal.length).toBeGreaterThan(0);
    expect(internal.every((n) => n.internal && /^U[12]:/.test(n.name))).toBe(true);
    expect(build.spec!.nets.slice(0, build.nets.length).some((n) => n.internal)).toBe(false);
    // Each instance has its own copy of every internal net.
    const names = internal.map((n) => n.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => n.startsWith('U1:')).length).toBe(names.filter((n) => n.startsWith('U2:')).length);
  });
});

describe('duplicate references', () => {
  it('two composed parts with one reference are reported once, by reference', () => {
    const c = new TestCircuit();
    const a = c.part('decoder_74hc138', 0, 0);
    c.part('decoder_74hc138', 0, 200);
    c.doc = produce(c.doc, (d) => {
      d.schematic.sheets[0]!.components.find((x) => x.id !== a)!.reference = 'U1';
    });
    const build = buildDigitalCircuit(c.doc, c.connectivity(), library);
    expect(build.diagnostics.filter((d) => d.code === 'DUPLICATE_REFERENCE').map((d) => d.message)).toEqual(['Two digital parts are named U1']);
    expect(build.spec).toBeNull();
  });
});

describe('counter → 74HC4511 → seven-segment display', () => {
  /**
   * CLK1 → U1 (counter) Q0–Q3 → U2 (4511) D0–D3, U2 a–g → DS1 a–g by straight
   * wires. A NAND of Q1 and Q3 clears the counter at 10 (a decade counter).
   */
  function chain() {
    const c = new TestCircuit();
    c.part('clock_source', -250, -30, 0, { frequency: '1k', delay: '1m' }); // Y (-220,-30); rising edges at 1, 2, 3 … ms
    c.part('counter_4bit', -150, -10); // CLK (-190,-30), CLR (-190,10), Q0–Q3 (-110,-30…0)
    c.part('bcd_decoder_74hc4511', 0, 0); // D0–D3 (-50,-30…0), a–g (50,-30…30)
    c.part('seven_segment', 130, 0); // A–G (90,-30…30)
    c.part('nand_gate', -150, 100); // A (-180,90), B (-180,110), Y (-120,100)
    c.wire([-220, -30], [-190, -30]);
    for (let i = 0; i < 4; i++) c.wire([-110, -30 + i * 10], [-50, -30 + i * 10]);
    for (let i = 0; i < 7; i++) c.wire([50, -30 + i * 10], [90, -30 + i * 10]);
    c.label('CNT1', -110, -20);
    c.label('CNT1', -180, 90);
    c.label('CNT3', -110, 0);
    c.label('CNT3', -180, 110);
    c.label('RST', -120, 100);
    c.label('RST', -190, 10);
    return c;
  }

  it('builds with no problems; the display inputs are the decoder outputs', () => {
    const c = chain();
    const conn = c.connectivity();
    expect(runErc(c.doc, conn, library)).toEqual([]);
    const build = buildDigitalCircuit(c.doc, conn, library);
    expect(build.diagnostics).toEqual([]);
    for (const s of SEG) expect(c.net(`DS1.${s.toUpperCase()}`)).toBe(c.net(`U2.${s}`));
  });

  it('counts 0–9 and wraps, shown on the display', () => {
    const c = chain();
    const conn = c.connectivity();
    const build = buildDigitalCircuit(c.doc, conn, library);
    const sim = new DigitalSimulator(build.spec!);
    const ds1 = c.ref('DS1');
    const segment = (s: string) => build.netIndex[conn.pinNet.get(ds1.pins.find((p) => p.number === s.toUpperCase())!.id)!]!;
    const shown = () => SEG.map((s) => toChar(sim.value(segment(s)))).join('');
    for (let k = 0; k <= 25; k++) {
      const r = sim.runUntil(Math.round((k + 0.5) * 1e9)); // halfway between rising edges
      expect(r.error).toBeNull();
      expect(shown(), `after ${k} clock edges`).toBe(digit(k % 10));
    }
  });
});

describe('74HC4511 segment into an analog load (digital → analog interface)', () => {
  it.each([
    [0, 5],
    [1, 0],
  ])('code %i: segment a drives 1 kΩ at %i V through the interface', (n, volts) => {
    const c = new TestCircuit();
    c.part('bcd_decoder_74hc4511', 0, 0); // D0–D3 (-50,-30…0), a (50,-30)
    for (let i = 0; i < 4; i++) c.part((n >> i) & 1 ? 'logic_high' : 'logic_low', -70, -30 + i * 10); // Y on D0–D3
    c.part('resistor', 80, -30); // (50,-30) – (110,-30)
    c.part('ground', 110, -30);
    c.doc = produce(c.doc, (d) => {
      d.simulation.activeAnalysis = 'op';
    });
    const { ir, diagnostics } = buildCircuitIR(c.doc, c.connectivity(), library);
    expect(diagnostics).toEqual([]);
    expect(renderSpice(ir!)).toContain(`V_DA1 X_DA1 0 DC ${volts}`);
  });

  it('a power-up-unknown latch is an error on the bridge, not a guessed voltage', () => {
    const c = new TestCircuit();
    c.part('bcd_decoder_74hc4511', 0, 0);
    for (let i = 0; i < 4; i++) c.part('logic_low', -70, -30 + i * 10);
    c.part('logic_high', -70, 20); // LE high from power-up: the latch never opens
    c.part('resistor', 80, -30);
    c.part('ground', 110, -30);
    c.doc = produce(c.doc, (d) => {
      d.simulation.activeAnalysis = 'op';
    });
    const { diagnostics } = buildCircuitIR(c.doc, c.connectivity(), library);
    expect(diagnostics.map((d) => d.code)).toContain('BRIDGE_UNKNOWN');
  });
});
