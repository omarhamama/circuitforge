import { describe, expect, it } from 'vitest';
import { evaluateGate, HIGH, HIGHZ, LOW, parseLogic, resolve, STRENGTH_STRONG as S, STRENGTH_WEAK as W, toChar, UNKNOWN, type GateFunction, type Logic } from './logic';

const V: Logic[] = [LOW, HIGH, UNKNOWN, HIGHZ];
const c = (v: Logic) => toChar(v);

/** Expected 2-input truth tables over 0, 1, X, Z (Z inputs read as X). */
const TABLES: Record<string, string[]> = {
  // rows: a = 0,1,X,Z ; columns: b = 0,1,X,Z
  and: ['0000', '01XX', '0XXX', '0XXX'],
  or: ['01XX', '1111', 'X1XX', 'X1XX'],
  xor: ['01XX', '10XX', 'XXXX', 'XXXX'],
  nand: ['1111', '10XX', '1XXX', '1XXX'],
  nor: ['10XX', '0000', 'X0XX', 'X0XX'],
  xnor: ['10XX', '01XX', 'XXXX', 'XXXX'],
};

describe('four-state gates', () => {
  for (const [fn, rows] of Object.entries(TABLES)) {
    it(`${fn} truth table over 0/1/X/Z`, () => {
      V.forEach((a, i) => V.forEach((b, j) => expect(c(evaluateGate(fn as GateFunction, [a, b])), `${c(a)} ${fn} ${c(b)}`).toBe(rows[i]![j])));
    });
  }

  it('not and buffer', () => {
    expect(V.map((v) => c(evaluateGate('not', [v]))).join('')).toBe('10XX');
    expect(V.map((v) => c(evaluateGate('buf', [v]))).join('')).toBe('01XX');
  });

  it('wide gates reduce over every input', () => {
    expect(evaluateGate('and', [HIGH, HIGH, HIGH, HIGH])).toBe(HIGH);
    expect(evaluateGate('and', [HIGH, UNKNOWN, LOW])).toBe(LOW);
    expect(evaluateGate('xor', [HIGH, HIGH, HIGH])).toBe(HIGH);
  });

  it('parses and prints values', () => {
    expect(['0', '1', 'x', 'Z'].map(parseLogic)).toEqual([LOW, HIGH, UNKNOWN, HIGHZ]);
    expect(() => parseLogic('2')).toThrow();
  });
});

describe('driver resolution', () => {
  it('resolves strong, weak and floating drivers', () => {
    expect(resolve([], [])).toBe(HIGHZ);
    expect(resolve([HIGHZ, HIGHZ], [S, S])).toBe(HIGHZ);
    expect(resolve([HIGH, HIGHZ], [S, S])).toBe(HIGH);
    expect(resolve([HIGH, LOW], [S, S])).toBe(UNKNOWN);
    expect(resolve([HIGH, HIGH], [S, S])).toBe(HIGH);
    expect(resolve([LOW, HIGH], [S, W])).toBe(LOW); // strong overrides a pull-up
    expect(resolve([HIGHZ, HIGH], [S, W])).toBe(HIGH); // pull-up holds a released bus
    expect(resolve([HIGH, LOW], [W, W])).toBe(UNKNOWN);
    expect(resolve([UNKNOWN, LOW], [S, S])).toBe(UNKNOWN);
  });
});
