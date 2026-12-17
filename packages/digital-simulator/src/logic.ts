/**
 * Four-state logic: 0, 1, X (unknown) and Z (high impedance), stored as small
 * integers so nets and drivers can live in typed arrays.
 */

export const LOW = 0;
export const HIGH = 1;
export const UNKNOWN = 2;
export const HIGHZ = 3;
export type Logic = 0 | 1 | 2 | 3;

export const LOGIC_CHARS = ['0', '1', 'X', 'Z'] as const;
export type LogicChar = (typeof LOGIC_CHARS)[number];

export function toChar(v: Logic): LogicChar {
  return LOGIC_CHARS[v];
}

export function parseLogic(c: string): Logic {
  const i = LOGIC_CHARS.indexOf(c.toUpperCase() as LogicChar);
  if (i < 0) throw new Error(`"${c}" is not a logic value (0, 1, X, Z)`);
  return i as Logic;
}

/** How an input sees a net: a floating (Z) input is undefined. */
export function asInput(v: Logic): Logic {
  return v === HIGHZ ? UNKNOWN : v;
}

export function not(a: Logic): Logic {
  const v = asInput(a);
  return v === LOW ? HIGH : v === HIGH ? LOW : UNKNOWN;
}

export function and(values: readonly Logic[]): Logic {
  let unknown = false;
  for (const raw of values) {
    const v = asInput(raw);
    if (v === LOW) return LOW; // a controlling 0 wins over X
    if (v !== HIGH) unknown = true;
  }
  return unknown ? UNKNOWN : HIGH;
}

export function or(values: readonly Logic[]): Logic {
  let unknown = false;
  for (const raw of values) {
    const v = asInput(raw);
    if (v === HIGH) return HIGH; // a controlling 1 wins over X
    if (v !== LOW) unknown = true;
  }
  return unknown ? UNKNOWN : LOW;
}

export function xor(values: readonly Logic[]): Logic {
  let acc = 0;
  for (const raw of values) {
    const v = asInput(raw);
    if (v !== LOW && v !== HIGH) return UNKNOWN;
    acc ^= v;
  }
  return acc as Logic;
}

export type GateFunction = 'and' | 'or' | 'nand' | 'nor' | 'xor' | 'xnor' | 'not' | 'buf';

export function evaluateGate(fn: GateFunction, inputs: readonly Logic[]): Logic {
  switch (fn) {
    case 'and':
      return and(inputs);
    case 'or':
      return or(inputs);
    case 'nand':
      return not(and(inputs));
    case 'nor':
      return not(or(inputs));
    case 'xor':
      return xor(inputs);
    case 'xnor':
      return not(xor(inputs));
    case 'not':
      return not(inputs[0] ?? UNKNOWN);
    case 'buf':
      return asInput(inputs[0] ?? UNKNOWN);
  }
}

/** Driver strengths. A driver putting out Z has no strength. */
export const STRENGTH_NONE = 0;
export const STRENGTH_WEAK = 1;
export const STRENGTH_STRONG = 2;

/**
 * Resolves the drivers of one net: strong drivers win (X if they disagree),
 * then weak (pull) drivers, otherwise the net floats at Z.
 */
export function resolve(values: readonly Logic[], strengths: readonly number[]): Logic {
  let strong: Logic | -1 = -1;
  let weak: Logic | -1 = -1;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    const s = v === HIGHZ ? STRENGTH_NONE : strengths[i]!;
    if (s === STRENGTH_STRONG) strong = strong === -1 || strong === v ? v : UNKNOWN;
    else if (s === STRENGTH_WEAK) weak = weak === -1 || weak === v ? v : UNKNOWN;
  }
  if (strong !== -1) return strong;
  if (weak !== -1) return weak;
  return HIGHZ;
}
