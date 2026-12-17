import { describe, expect, it } from 'vitest';
import { HIGH, LOW, toChar, UNKNOWN, type Logic } from './logic';
import { DigitalSimulator } from './simulator';
import { mapDeviceNets, type DigitalCircuitSpec, type DigitalDeviceSpec } from './spec';

const NS = 1000;
const nets = (...names: string[]) => names.map((name) => ({ name }));
const sim = (netNames: string[], devices: DigitalDeviceSpec[]) => new DigitalSimulator({ nets: nets(...netNames), devices } satisfies DigitalCircuitSpec);
const v = (s: DigitalSimulator, name: string) => toChar(s.valueOf(name));

describe('transparent D latch', () => {
  const latch = (enActiveLow: boolean, initial: Logic = LOW) =>
    sim(['d', 'en', 'q', 'qn'], [
      { kind: 'input', name: 'D', output: 0, value: LOW },
      { kind: 'input', name: 'EN', output: 1, value: enActiveLow ? LOW : HIGH },
      { kind: 'latch', name: 'U1', d: 0, en: 1, enActiveLow, q: 2, qn: 3, delayPs: 5 * NS, initial },
    ]);

  it('follows D while enabled, after its delay', () => {
    const s = latch(false);
    s.runUntil(20 * NS);
    expect([v(s, 'q'), v(s, 'qn')]).toEqual(['0', '1']);
    s.setInput('D', HIGH);
    s.runUntil(24 * NS);
    expect(v(s, 'q')).toBe('0');
    s.runUntil(25 * NS);
    expect([v(s, 'q'), v(s, 'qn')]).toEqual(['1', '0']);
    s.setInput('D', LOW);
    s.runUntil(40 * NS);
    expect(v(s, 'q')).toBe('0');
  });

  it('holds the value present when the enable goes inactive (level-sensitive, not edge)', () => {
    const s = latch(false);
    s.setInput('D', HIGH);
    s.runUntil(20 * NS);
    s.setInput('EN', LOW); // close the latch with D = 1
    s.runUntil(30 * NS);
    s.setInput('D', LOW);
    s.runUntil(60 * NS);
    expect(v(s, 'q')).toBe('1');
    s.setInput('EN', HIGH); // open again: transparent, Q follows D = 0 at once
    s.runUntil(70 * NS);
    expect(v(s, 'q')).toBe('0');
  });

  it('active-low enable: transparent while EN is low, holds while high', () => {
    const s = latch(true);
    s.setInput('D', HIGH);
    s.runUntil(20 * NS);
    expect(v(s, 'q')).toBe('1');
    s.setInput('EN', HIGH);
    s.runUntil(30 * NS);
    s.setInput('D', LOW);
    s.runUntil(50 * NS);
    expect(v(s, 'q')).toBe('1');
  });

  it('powers up in its initial state; an unknown enable only keeps a D equal to the held value', () => {
    const s = sim(['d', 'en', 'q'], [
      { kind: 'input', name: 'D', output: 0, value: HIGH },
      { kind: 'input', name: 'EN', output: 1, value: LOW },
      { kind: 'latch', name: 'U1', d: 0, en: 1, enActiveLow: false, q: 2, qn: null, delayPs: 0, initial: HIGH },
    ]);
    s.runUntil(10);
    expect(v(s, 'q')).toBe('1');
    s.setInput('EN', UNKNOWN); // D = held value: still certain
    s.runUntil(20);
    expect(v(s, 'q')).toBe('1');
    s.setInput('D', LOW); // may or may not have passed: unknown
    s.runUntil(30);
    expect(v(s, 'q')).toBe('X');
    s.setInput('EN', HIGH);
    s.runUntil(40);
    expect(v(s, 'q')).toBe('0');
  });

  it('a power-up X stays until the latch is opened', () => {
    const s = latch(false, UNKNOWN);
    s.setInput('EN', LOW);
    s.runUntil(10 * NS);
    expect(v(s, 'q')).toBe('X');
    s.setInput('EN', HIGH);
    s.runUntil(20 * NS);
    expect(v(s, 'q')).toBe('0');
  });

  it('rejects a latch on an unknown net', () => {
    expect(() => sim(['a'], [{ kind: 'latch', name: 'U1', d: 0, en: 0, enActiveLow: false, q: 0, qn: 4, delayPs: 0, initial: LOW }])).toThrow(/unknown net/);
    expect(() => sim(['a'], [{ kind: 'latch', name: 'U1', d: 0, en: 0, enActiveLow: false, q: 0, qn: null, delayPs: -1, initial: LOW }])).toThrow(/non-negative/);
  });
});

describe('internal nets', () => {
  it('simulate like any net but keep no history', () => {
    const s = new DigitalSimulator({
      nets: [{ name: 'a' }, { name: 'U1:n', internal: true }, { name: 'y' }],
      devices: [
        { kind: 'input', name: 'IN', output: 0, value: LOW },
        { kind: 'gate', name: 'U1:1', fn: 'not', inputs: [0], output: 1, delayPs: NS },
        { kind: 'gate', name: 'U1:2', fn: 'not', inputs: [1], output: 2, delayPs: NS },
      ],
    });
    s.runUntil(10 * NS);
    s.setInput('IN', HIGH);
    s.runUntil(20 * NS);
    expect([v(s, 'a'), v(s, 'U1:n'), v(s, 'y')]).toEqual(['1', '0', '1']);
    expect(s.netHistory(1).times).toEqual([0]);
    expect(s.netHistory(2).values.map(toChar)).toEqual(['Z', 'X', '0', '1']); // the visible net still records every change
  });
});

describe('mapDeviceNets', () => {
  it('renumbers every net of every device kind and keeps null pins', () => {
    const f = (n: number) => n + 100;
    const devices: DigitalDeviceSpec[] = [
      { kind: 'gate', name: 'G', fn: 'and', inputs: [0, 1], output: 2, delayPs: 0 },
      { kind: 'tristate', name: 'T', input: 0, enable: 1, enableActiveLow: true, output: 2, delayPs: 0 },
      { kind: 'dff', name: 'D', d: 0, clk: 1, preN: null, clrN: 2, q: 3, qn: 4, delayPs: 0, initial: LOW },
      { kind: 'jkff', name: 'J', j: 0, k: 1, clk: 2, preN: 3, clrN: null, q: 4, qn: 5, delayPs: 0, initial: LOW },
      { kind: 'latch', name: 'L', d: 0, en: 1, enActiveLow: false, q: 2, qn: null, delayPs: 0, initial: LOW },
      { kind: 'counter', name: 'C', clk: 0, en: null, clrN: 1, q: [2, 3], tc: null, delayPs: 0, initial: 0 },
      { kind: 'clock', name: 'K', output: 0, highPs: 1, lowPs: 1, delayPs: 0 },
      { kind: 'constant', name: 'H', output: 1, value: HIGH, strength: 'weak' },
      { kind: 'input', name: 'I', output: 2, value: LOW },
      { kind: 'external', name: 'E', pins: [3, 4] },
    ];
    const mapped = devices.map((d) => mapDeviceNets(d, f));
    expect(mapped[0]).toMatchObject({ inputs: [100, 101], output: 102 });
    expect(mapped[1]).toMatchObject({ input: 100, enable: 101, output: 102 });
    expect(mapped[2]).toMatchObject({ d: 100, clk: 101, preN: null, clrN: 102, q: 103, qn: 104 });
    expect(mapped[3]).toMatchObject({ j: 100, k: 101, clk: 102, preN: 103, clrN: null, q: 104, qn: 105 });
    expect(mapped[4]).toMatchObject({ d: 100, en: 101, q: 102, qn: null });
    expect(mapped[5]).toMatchObject({ clk: 100, en: null, clrN: 101, q: [102, 103], tc: null });
    expect(mapped.slice(6, 9).map((d) => (d as { output: number }).output)).toEqual([100, 101, 102]);
    expect(mapped[9]).toMatchObject({ pins: [103, 104] });
    // Everything else is unchanged, and the input is not modified.
    expect(mapped.map((d) => d.name)).toEqual(devices.map((d) => d.name));
    expect(devices[0]).toMatchObject({ inputs: [0, 1], output: 2 });
  });
});
