import { describe, expect, it } from 'vitest';
import { formatEngineering, parseEngineering } from './units';

const ok = (input: string, unit = '') => {
  const r = parseEngineering(input, unit);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

describe('parseEngineering', () => {
  it.each([
    ['1k', 'Ω', 1000],
    ['4.7k', 'Ω', 4700],
    ['4k7', 'Ω', 4700],
    ['2R2', 'Ω', 2.2],
    ['100R', 'Ω', 100],
    ['100ohm', 'Ω', 100],
    ['1kΩ', 'Ω', 1000],
    ['1M', 'Ω', 1e6],
    ['1MEG', 'Ω', 1e6],
    ['1meg', 'Ω', 1e6],
    ['1m', 'Ω', 1e-3],
    ['10uF', 'F', 1e-5],
    ['10µF', 'F', 1e-5],
    ['1fF', 'F', 1e-15],
    ['1F', 'F', 1],
    ['100mV', 'V', 0.1],
    ['-5V', 'V', -5],
    ['5', 'V', 5],
    ['1e3', '', 1000],
    ['1.5e-3', 's', 0.0015],
    [' 1 k ', 'Ω', 1000],
    ['2.2n', 'F', 2.2e-9],
    ['1MHz', 'Hz', 1e6],
    ['.5', '', 0.5],
  ])('%s (%s) = %d', (input, unit, expected) => {
    expect(ok(input, unit)).toBeCloseTo(expected, 15);
  });

  it.each([['abc'], [''], ['1kX'], ['1..2'], ['k'], ['1e999']])('rejects %j', (input) => {
    expect(parseEngineering(input, 'Ω').ok).toBe(false);
  });

  it('rejects the wrong unit', () => {
    expect(parseEngineering('5V', 'A').ok).toBe(false);
  });
});

describe('formatEngineering', () => {
  it('formats with SI prefixes', () => {
    expect(formatEngineering(0.005, 'A')).toBe('5 mA');
    expect(formatEngineering(4700, 'Ω')).toBe('4.7 kΩ');
    expect(formatEngineering(0.025, 'W')).toBe('25 mW');
    expect(formatEngineering(5, 'V')).toBe('5 V');
    expect(formatEngineering(0, 'V')).toBe('0 V');
    expect(formatEngineering(-1.234567e-6, 'A')).toBe('-1.235 µA');
  });
});
