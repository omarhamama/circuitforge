import { describe, expect, it } from 'vitest';
import { HIGH, HIGHZ, LOW, toChar, UNKNOWN, type Logic } from './logic';
import { DigitalSimulator } from './simulator';
import type { DigitalCircuitSpec, DigitalDeviceSpec } from './spec';
import { toVcd } from './vcd';

const NS = 1000;
const nets = (...names: string[]) => names.map((name) => ({ name }));
const sim = (netNames: string[], devices: DigitalDeviceSpec[]) => new DigitalSimulator({ nets: nets(...netNames), devices } satisfies DigitalCircuitSpec);
const v = (s: DigitalSimulator, name: string) => toChar(s.valueOf(name));

describe('combinational logic', () => {
  it('AND gate: full truth table with propagation delay', () => {
    const s = sim(['a', 'b', 'y'], [
      { kind: 'input', name: 'SW1', output: 0, value: LOW },
      { kind: 'input', name: 'SW2', output: 1, value: LOW },
      { kind: 'gate', name: 'U1', fn: 'and', inputs: [0, 1], output: 2, delayPs: 10 * NS },
    ]);
    const table: [Logic, Logic, string][] = [
      [LOW, LOW, '0'],
      [LOW, HIGH, '0'],
      [HIGH, LOW, '0'],
      [HIGH, HIGH, '1'],
    ];
    let t = 0;
    for (const [a, b, y] of table) {
      s.setInput('SW1', a);
      s.setInput('SW2', b);
      s.runUntil(t + 9 * NS);
      t += 100 * NS;
      s.runUntil(t);
      expect(v(s, 'y'), `${a} AND ${b}`).toBe(y);
    }
  });

  it('output only changes after the propagation delay', () => {
    const s = sim(['a', 'y'], [
      { kind: 'input', name: 'IN', output: 0, value: LOW },
      { kind: 'gate', name: 'U1', fn: 'not', inputs: [0], output: 1, delayPs: 10 * NS },
    ]);
    s.runUntil(50 * NS);
    expect(v(s, 'y')).toBe('1');
    s.setInput('IN', HIGH);
    s.runUntil(59 * NS);
    expect(v(s, 'y')).toBe('1');
    s.runUntil(60 * NS);
    expect(v(s, 'y')).toBe('0');
  });

  it('inertial delay swallows pulses shorter than the gate delay', () => {
    const s = sim(['a', 'y'], [
      { kind: 'input', name: 'IN', output: 0, value: LOW },
      { kind: 'gate', name: 'U1', fn: 'buf', inputs: [0], output: 1, delayPs: 10 * NS },
    ]);
    s.runUntil(100 * NS);
    s.setInput('IN', HIGH);
    s.runUntil(105 * NS);
    s.setInput('IN', LOW); // 5 ns pulse < 10 ns delay
    s.runUntil(200 * NS);
    expect(s.netHistory(1).values.filter((x) => x === HIGH)).toHaveLength(0);
    s.setInput('IN', HIGH);
    s.runUntil(220 * NS);
    s.setInput('IN', LOW); // 20 ns pulse > delay passes through
    s.runUntil(300 * NS);
    expect(s.netHistory(1).times.slice(-2)).toEqual([210 * NS, 230 * NS]);
  });

  it('floating inputs read as X; unconnected nets stay Z', () => {
    const s = sim(['a', 'y', 'n'], [{ kind: 'gate', name: 'U1', fn: 'not', inputs: [0], output: 1, delayPs: 0 }]);
    s.runUntil(1000);
    expect(v(s, 'a')).toBe('Z');
    expect(v(s, 'y')).toBe('X');
    expect(v(s, 'n')).toBe('Z');
  });

  it('a zero-delay loop that cannot settle is reported as an oscillation', () => {
    const s = sim(['a', 'inhibit'], [
      { kind: 'input', name: 'INHIBIT', output: 1, value: HIGH },
      { kind: 'gate', name: 'U1', fn: 'nor', inputs: [0, 1], output: 0, delayPs: 0 },
    ]);
    expect(s.runUntil(1000).error).toBeNull();
    expect(v(s, 'a')).toBe('0');
    s.setInput('INHIBIT', LOW); // NOR(a, 0) = not a, with no delay: never settles
    const r = s.runUntil(2000);
    expect(r.error?.code).toBe('OSCILLATION');
    expect(r.error?.message).toMatch(/does not settle/);
  });

  it('a ring oscillator started from X stays X (4-state), and oscillates at 1 / (2 · delay) once initialized', () => {
    const fromX = sim(['a', 'b'], [
      { kind: 'input', name: 'EN', output: 1, value: LOW },
      { kind: 'gate', name: 'U1', fn: 'nor', inputs: [0, 1], output: 0, delayPs: 5 * NS },
    ]);
    fromX.runUntil(100 * NS);
    expect(v(fromX, 'a')).toBe('X');

    const s = sim(['a', 'b'], [
      { kind: 'input', name: 'INHIBIT', output: 1, value: HIGH },
      { kind: 'gate', name: 'U1', fn: 'nor', inputs: [0, 1], output: 0, delayPs: 5 * NS },
    ]);
    s.runUntil(20 * NS); // NOR(x, 1) = 0: the loop is now in a known state
    s.setInput('INHIBIT', LOW);
    s.runUntil(120 * NS);
    const h = s.netHistory(0);
    const edges = h.times.filter((t) => t >= 20 * NS);
    const periods = edges.slice(2).map((t, i) => t - edges[i]!);
    expect(new Set(periods)).toEqual(new Set([10 * NS]));
  });

  it('an event budget stops runaway circuits', () => {
    const s = new DigitalSimulator(
      { nets: nets('a', 'b'), devices: [{ kind: 'input', name: 'INHIBIT', output: 1, value: HIGH }, { kind: 'gate', name: 'U1', fn: 'nor', inputs: [0, 1], output: 0, delayPs: 1 }] },
      { maxEventsPerRun: 1000 },
    );
    s.runUntil(10);
    s.setInput('INHIBIT', LOW);
    const r = s.runUntil(1e9);
    expect(r.error?.code).toBe('EVENT_LIMIT');
  });
});

describe('buses and drivers', () => {
  it('tri-state buffers share a bus; contention is X; pull-up holds released bus', () => {
    const s = sim(['d1', 'e1', 'd2', 'e2', 'bus'], [
      { kind: 'input', name: 'D1', output: 0, value: HIGH },
      { kind: 'input', name: 'E1', output: 1, value: HIGH },
      { kind: 'input', name: 'D2', output: 2, value: LOW },
      { kind: 'input', name: 'E2', output: 3, value: LOW },
      { kind: 'tristate', name: 'U1', input: 0, enable: 1, enableActiveLow: false, output: 4, delayPs: 0 },
      { kind: 'tristate', name: 'U2', input: 2, enable: 3, enableActiveLow: false, output: 4, delayPs: 0 },
      { kind: 'constant', name: 'R1', output: 4, value: HIGH, strength: 'weak' },
    ]);
    s.runUntil(10);
    expect(v(s, 'bus')).toBe('1');
    s.setInput('E2', HIGH); // both drive: 1 vs 0
    s.runUntil(20);
    expect(v(s, 'bus')).toBe('X');
    s.setInput('E1', LOW);
    s.runUntil(30);
    expect(v(s, 'bus')).toBe('0');
    s.setInput('E2', LOW); // released: pull-up wins
    s.runUntil(40);
    expect(v(s, 'bus')).toBe('1');
  });
});

describe('sequential logic', () => {
  const clockedDff = (initial: Logic = LOW) =>
    sim(['d', 'clk', 'q', 'qn', 'pre', 'clr'], [
      { kind: 'input', name: 'D', output: 0, value: HIGH },
      { kind: 'input', name: 'CLK', output: 1, value: LOW },
      { kind: 'input', name: 'PRE', output: 4, value: HIGH },
      { kind: 'input', name: 'CLR', output: 5, value: HIGH },
      { kind: 'dff', name: 'U1', d: 0, clk: 1, preN: 4, clrN: 5, q: 2, qn: 3, delayPs: 2 * NS, initial },
    ]);

  it('D flip-flop captures D on the rising edge only', () => {
    const s = clockedDff();
    s.runUntil(10 * NS);
    expect([v(s, 'q'), v(s, 'qn')]).toEqual(['0', '1']);
    s.setInput('CLK', HIGH);
    s.runUntil(20 * NS);
    expect([v(s, 'q'), v(s, 'qn')]).toEqual(['1', '0']);
    s.setInput('D', LOW); // no edge: hold
    s.runUntil(30 * NS);
    expect(v(s, 'q')).toBe('1');
    s.setInput('CLK', LOW); // falling edge: hold
    s.runUntil(40 * NS);
    expect(v(s, 'q')).toBe('1');
    s.setInput('CLK', HIGH);
    s.runUntil(50 * NS);
    expect(v(s, 'q')).toBe('0');
  });

  it('asynchronous clear and preset override the clock (active low)', () => {
    const s = clockedDff(HIGH);
    s.runUntil(10 * NS);
    expect(v(s, 'q')).toBe('1');
    s.setInput('CLR', LOW);
    s.runUntil(20 * NS);
    expect(v(s, 'q')).toBe('0');
    s.setInput('CLK', HIGH); // clocking while cleared does nothing
    s.runUntil(30 * NS);
    expect(v(s, 'q')).toBe('0');
    s.setInput('PRE', LOW); // both asserted: Q = Q̅ = 1
    s.runUntil(40 * NS);
    expect([v(s, 'q'), v(s, 'qn')]).toEqual(['1', '1']);
    s.setInput('CLR', HIGH);
    s.runUntil(50 * NS);
    expect([v(s, 'q'), v(s, 'qn')]).toEqual(['1', '0']);
  });

  it('power-up state X propagates until clocked', () => {
    const s = clockedDff(UNKNOWN);
    s.runUntil(10 * NS);
    expect([v(s, 'q'), v(s, 'qn')]).toEqual(['X', 'X']);
    s.setInput('CLK', HIGH);
    s.runUntil(20 * NS);
    expect(v(s, 'q')).toBe('1');
  });

  it('JK flip-flop: hold, reset, set, toggle', () => {
    const s = sim(['j', 'k', 'clk', 'q', 'qn'], [
      { kind: 'input', name: 'J', output: 0, value: LOW },
      { kind: 'input', name: 'K', output: 1, value: LOW },
      { kind: 'input', name: 'CLK', output: 2, value: LOW },
      { kind: 'jkff', name: 'U1', j: 0, k: 1, clk: 2, preN: null, clrN: null, q: 3, qn: 4, delayPs: 0, initial: LOW },
    ]);
    let t = 0;
    const pulse = () => {
      s.setInput('CLK', HIGH);
      s.runUntil((t += 10));
      s.setInput('CLK', LOW);
      s.runUntil((t += 10));
    };
    const seq: [Logic, Logic, string][] = [
      [LOW, LOW, '0'],
      [HIGH, LOW, '1'],
      [LOW, LOW, '1'],
      [LOW, HIGH, '0'],
      [HIGH, HIGH, '1'],
      [HIGH, HIGH, '0'],
      [HIGH, HIGH, '1'],
    ];
    for (const [j, k, q] of seq) {
      s.setInput('J', j);
      s.setInput('K', k);
      s.runUntil((t += 10));
      pulse();
      expect(v(s, 'q'), `J=${j} K=${k}`).toBe(q);
    }
  });

  it('clock + 4-bit counter counts, wraps, raises terminal count, and clears', () => {
    const s = sim(['clk', 'clr', 'q0', 'q1', 'q2', 'q3', 'tc'], [
      { kind: 'clock', name: 'CLK1', output: 0, highPs: 500 * NS, lowPs: 500 * NS, delayPs: 500 * NS },
      { kind: 'input', name: 'CLR', output: 1, value: HIGH },
      { kind: 'counter', name: 'U1', clk: 0, en: null, clrN: 1, q: [2, 3, 4, 5], tc: 6, delayPs: 10 * NS, initial: 0 },
    ]);
    const count = () => [5, 4, 3, 2].map((i) => toChar(s.value(i))).join('');
    // Rising edges at 0.5, 1.5, 2.5 ... µs
    s.runUntil(400 * NS);
    expect(count()).toBe('0000');
    s.runUntil(1000 * NS);
    expect(count()).toBe('0001');
    s.runUntil(15_000 * NS); // 15 edges
    expect(count()).toBe('1111');
    expect(v(s, 'tc')).toBe('1');
    s.runUntil(16_000 * NS);
    expect(count()).toBe('0000');
    expect(v(s, 'tc')).toBe('0');
    s.runUntil(18_000 * NS);
    expect(count()).toBe('0010');
    s.setInput('CLR', LOW);
    s.runUntil(18_100 * NS);
    expect(count()).toBe('0000');
  });

  it('clock duty cycle and start delay are exact', () => {
    const s = sim(['clk'], [{ kind: 'clock', name: 'CLK1', output: 0, highPs: 300, lowPs: 700, delayPs: 100 }]);
    s.runUntil(3000);
    const h = s.netHistory(0);
    expect(h.times).toEqual([0, 100, 400, 1100, 1400, 2100, 2400]);
    expect(h.values).toEqual([LOW, HIGH, LOW, HIGH, LOW, HIGH, LOW]);
  });
});

describe('determinism and export', () => {
  const build = () =>
    sim(['clk', 'd', 'q', 'qn'], [
      { kind: 'clock', name: 'CLK1', output: 0, highPs: 50, lowPs: 50, delayPs: 50 },
      { kind: 'dff', name: 'U1', d: 3, clk: 0, preN: null, clrN: null, q: 2, qn: 3, delayPs: 7, initial: LOW },
    ]);

  it('identical circuits produce identical histories (toggle flip-flop divides by 2)', () => {
    const a = build();
    const b = build();
    a.runUntil(2000);
    b.runUntil(2000);
    expect(a.netHistory(2)).toEqual(b.netHistory(2));
    const q = a.netHistory(2);
    // Q toggles 7 ps after every rising clock edge (50, 150, 250 ...).
    expect(q.times.slice(1, 4)).toEqual([57, 157, 257]);
  });

  it('exports VCD', () => {
    const s = build();
    s.runUntil(300);
    const vcd = toVcd(
      ['clk', 'q'].map((name) => {
        const h = s.netHistory(s.spec.nets.findIndex((n) => n.name === name));
        return { name, times: h.times, values: h.values };
      }),
      { endPs: 320 },
    );
    expect(vcd).toContain('$timescale 1ps $end');
    expect(vcd).toContain('$var wire 1 ! clk $end');
    expect(vcd).toContain('#57\n1"');
    expect(vcd.trim().endsWith('#320')).toBe(true);
  });

  it('trims history to a rolling window without losing the current value', () => {
    const s = sim(['clk'], [{ kind: 'clock', name: 'CLK1', output: 0, highPs: 100, lowPs: 100, delayPs: 100 }]);
    s.runUntil(1050);
    s.trimHistory(650);
    const h = s.netHistory(0);
    expect(h.times).toEqual([650, 700, 800, 900, 1000]);
    expect(h.values).toEqual([LOW, HIGH, LOW, HIGH, LOW]);
    s.runUntil(1250);
    expect(h.times.slice(-2)).toEqual([1100, 1200]);
  });

  it('rejects malformed specs', () => {
    expect(() => sim(['a'], [{ kind: 'gate', name: 'U1', fn: 'and', inputs: [0, 5], output: 0, delayPs: 0 }])).toThrow(/unknown net/);
    expect(() => sim(['a'], [{ kind: 'clock', name: 'C', output: 0, highPs: 0, lowPs: 1, delayPs: 0 }])).toThrow(/positive/);
    expect(() =>
      sim(['a'], [
        { kind: 'constant', name: 'A', output: 0, value: HIGH, strength: 'strong' },
        { kind: 'constant', name: 'A', output: 0, value: HIGH, strength: 'strong' },
      ]),
    ).toThrow(/Duplicate/);
    void HIGHZ;
  });
});

describe('external (microcontroller) pins', () => {
  const mcu = (netNames: string[], extra: DigitalDeviceSpec[] = []) => sim(netNames, [{ kind: 'external', name: 'U1', pins: netNames.map((_, i) => i) }, ...extra]);

  it('pins start undriven and follow low / high / z exactly when told', () => {
    const s = mcu(['p0', 'led'], [{ kind: 'gate', name: 'U2', fn: 'buf', inputs: [0], output: 1, delayPs: 0 }]);
    s.runUntil(0);
    expect(v(s, 'p0')).toBe('Z');
    s.driveExternal('U1', 0, 'high', 1000);
    s.driveExternal('U1', 0, 'low', 3000);
    s.driveExternal('U1', 0, 'high', 3500);
    s.driveExternal('U1', 0, 'z', 9000);
    s.runUntil(10_000);
    // Every change lands, even several queued ahead of time (no inertial filtering).
    const h = s.netHistory(0);
    expect(h.times).toEqual([0, 1000, 3000, 3500, 9000]);
    expect(h.values.map(toChar)).toEqual(['Z', '1', '0', '1', 'Z']);
    expect(s.netHistory(1).values.map(toChar).slice(1)).toEqual(['1', '0', '1', 'X']);
  });

  it('an internal pull-up is weak: an external strong low wins, and the pin reads high when released', () => {
    const s = mcu(['btn'], [{ kind: 'input', name: 'SW1', output: 0, value: HIGHZ }]);
    s.driveExternal('U1', 0, 'pullup', 0);
    s.runUntil(100);
    expect(v(s, 'btn')).toBe('1');
    s.setInput('SW1', LOW);
    s.runUntil(200);
    expect(v(s, 'btn')).toBe('0');
    s.setInput('SW1', HIGHZ);
    s.runUntil(300);
    expect(v(s, 'btn')).toBe('1');
  });

  it('two strong drivers that disagree resolve to X', () => {
    const s = mcu(['p'], [{ kind: 'constant', name: 'GND', output: 0, value: LOW, strength: 'strong' }]);
    s.driveExternal('U1', 0, 'high', 50);
    s.runUntil(100);
    expect(v(s, 'p')).toBe('X');
  });

  it('never schedules into the past and rejects unknown pins', () => {
    const s = mcu(['p']);
    s.runUntil(5000);
    s.driveExternal('U1', 0, 'high', 1000);
    s.runUntil(5000);
    expect(s.netHistory(0).times.slice(-1)).toEqual([5000]);
    expect(() => s.driveExternal('U1', 3, 'high')).toThrow(/no pin 3/);
    expect(() => s.driveExternal('nope', 0, 'high')).toThrow(/not an external device/);
    expect(() => sim(['a'], [{ kind: 'external', name: 'U1', pins: [] }])).toThrow(/1–64 pins/);
  });
});
