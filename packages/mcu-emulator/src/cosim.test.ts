import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HIGH, HIGHZ, LOW, toChar, type DigitalDeviceSpec } from '@circuitforge/digital-simulator';
import { ARDUINO_UNO } from './boards';
import { MixedSimulator } from './cosim';
import { HexFormatError, parseIntelHex } from './hex';

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../../../tests/fixtures/firmware/${name}`, import.meta.url)), 'utf8');
const MS = 1e9;
const pin = (name: string) => ARDUINO_UNO.pins.findIndex((p) => p.name === name);

/** An Uno whose 20 header pins are nets 0…19, plus extra devices on those nets. */
function uno(hex: string, extra: DigitalDeviceSpec[] = []) {
  const nets = ARDUINO_UNO.pins.map((p) => ({ name: p.name }));
  const devices: DigitalDeviceSpec[] = [{ kind: 'external', name: 'U1', pins: nets.map((_, i) => i) }, ...extra];
  return new MixedSimulator({ nets, devices }, [{ device: 'U1', board: 'uno', hex }]);
}

/** Times (ms) at which a net changed, and its values. */
const history = (sim: MixedSimulator, net: number) => {
  const h = sim.digital.netHistory(net);
  return { ms: h.times.map((t) => t / MS), values: h.values.map(toChar).join('') };
};

describe('Intel HEX', () => {
  it('loads the image into erased (0xFF) flash', () => {
    const img = parseIntelHex(':0400000001020304F2\n:00000001FF\n', 16);
    expect([...img.bytes]).toEqual([1, 2, 3, 4, ...Array(12).fill(0xff)]);
    expect(img.size).toBe(4);
  });

  it('rejects broken or oversized images', () => {
    expect(() => parseIntelHex(':0400000001020304F3\n:00000001FF\n', 16)).toThrow(HexFormatError);
    expect(() => parseIntelHex(':0400000001020304F2\n', 16)).toThrow(/end-of-file/);
    expect(() => parseIntelHex(':0400100001020304E2\n:00000001FF\n', 16)).toThrow(/beyond/);
    expect(() => parseIntelHex('MZ\x90\x00', 16)).toThrow(/not an Intel HEX/);
  });
});

describe('ATmega328P firmware in the circuit (real compiled images)', () => {
  it('blink.ino: D13 toggles every 500 ms from delay() on Timer0, and Serial prints "ready"', () => {
    const sim = uno(fixture('blink.hex'));
    sim.runUntil(2100 * MS);
    const { ms, values } = history(sim, pin('D13'));
    // Z at reset, pinMode → low, then high/low every 500 ms: edges at ≈ 0, 500, 1000, 1500, 2000 ms.
    expect(values).toBe('Z010101');
    const edges = ms.slice(2);
    for (let i = 1; i < edges.length; i++) expect(edges[i]! - edges[i - 1]!).toBeCloseTo(500, 0);
    expect(sim.takeSerial('U1').chunks.map((c) => c.text).join('')).toBe('ready\r\n');
  });

  it('button.ino: INPUT_PULLUP reads high while released; pressing (strong low) lights D13', () => {
    const sim = uno(fixture('button.hex'), [{ kind: 'input', name: 'SW1', output: pin('D2'), value: HIGHZ }]);
    sim.runUntil(5 * MS);
    expect(toChar(sim.digital.value(pin('D2')))).toBe('1'); // the MCU's weak pull-up
    expect(toChar(sim.digital.value(pin('D13')))).toBe('0');
    expect(sim.pinDrives('U1')[pin('D2')]!.drive).toBe('pullup');
    sim.setInput('SW1', LOW);
    sim.runUntil(6 * MS);
    expect(toChar(sim.digital.value(pin('D13')))).toBe('1');
    sim.setInput('SW1', HIGHZ);
    sim.runUntil(7 * MS);
    expect(toChar(sim.digital.value(pin('D13')))).toBe('0');
  });

  it('echo.ino: bytes sent to the USART come back upper-cased at 115200 baud', () => {
    const sim = uno(fixture('echo.hex'));
    sim.runUntil(2 * MS);
    sim.serialWrite('U1', 'hello');
    sim.runUntil(5 * MS);
    const { chunks } = sim.takeSerial('U1');
    expect(chunks.map((c) => c.text).join('')).toBe('HELLO');
    // 10 bits per byte at 115200 baud ≈ 87 µs per character.
    expect(chunks[0]!.timePs).toBeGreaterThan(2 * MS);
  });

  it('pwm.ino: analogWrite(9, 64) is a 25 % duty cycle at ≈ 490 Hz on D9', () => {
    const sim = uno(fixture('pwm.hex'));
    sim.runUntil(60 * MS);
    const h = sim.digital.netHistory(pin('D9'));
    const start = h.times.findIndex((t, i) => i > 0 && t > 10 * MS && h.values[i] === HIGH);
    let high = 0;
    let periods = 0;
    let first = 0;
    let last = 0;
    for (let i = start; i + 2 < h.times.length; i += 2) {
      if (h.values[i] !== HIGH || h.values[i + 1] !== LOW) break;
      high += h.times[i + 1]! - h.times[i]!;
      if (periods === 0) first = h.times[i]!;
      last = h.times[i + 2]!;
      periods++;
    }
    expect(periods).toBeGreaterThan(20);
    expect(high / (last - first)).toBeCloseTo(64 / 255, 2);
    expect(periods / ((last - first) / 1e12)).toBeCloseTo(490.2, 0);
  });

  it('adc.ino: analogRead(A0) sees the logic level of its net (1023 tied high, 0 tied low)', () => {
    const high = uno(fixture('adc.hex'), [{ kind: 'constant', name: 'VCC', output: pin('A0'), value: HIGH, strength: 'strong' }]);
    high.runUntil(150 * MS);
    expect(high.takeSerial('U1').chunks.map((c) => c.text).join('').trim().split(/\r\n/)).toEqual(['1023', '1023']);
    const low = uno(fixture('adc.hex'), [{ kind: 'constant', name: 'GND', output: pin('A0'), value: LOW, strength: 'strong' }]);
    low.runUntil(150 * MS);
    expect(low.takeSerial('U1').chunks.map((c) => c.text).join('').trim().split(/\r\n/)).toEqual(['0', '0']);
  });

  it('blink_avr.c (bare avr-libc): PB5 toggles every 250 ms from _delay_ms busy loops', () => {
    const sim = uno(fixture('blink_avr.hex'));
    sim.runUntil(1100 * MS);
    const { ms, values } = history(sim, pin('D13'));
    // DDRB |= PB5 drives it low, the first toggle follows at once, then every 250 ms.
    expect(values).toBe('Z010101');
    for (let i = 3; i < ms.length; i++) expect(ms[i]! - ms[i - 1]!).toBeCloseTo(250, 0);
  });

  it('is deterministic: the same firmware and inputs give identical histories', () => {
    const run = () => {
      const sim = uno(fixture('blink.hex'));
      sim.runUntil(1200 * MS);
      return sim.digital.netHistory(pin('D13')).times.join(',');
    };
    expect(run()).toBe(run());
  });

  it('reports CPU state for the debugger and refuses mismatched circuits', () => {
    const sim = uno(fixture('blink.hex'));
    sim.runUntil(1 * MS);
    const s = sim.cpuState('U1');
    expect(s.cycles).toBeGreaterThanOrEqual(16_000);
    expect(s.sp).toBeGreaterThan(0x100);
    expect(s.registers).toHaveLength(32);
    expect(s.ports.B.ddr & 0x20).toBe(0x20); // pinMode(13, OUTPUT)
    const nets = [{ name: 'a' }];
    expect(() => new MixedSimulator({ nets, devices: [{ kind: 'external', name: 'U1', pins: [0] }] }, [{ device: 'U1', board: 'uno', hex: fixture('blink.hex') }])).toThrow(/20 pins/);
    expect(() => uno('garbage')).toThrow(HexFormatError);
  });
});
