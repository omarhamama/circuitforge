/**
 * Engineering-notation parsing and formatting for user-entered parameter
 * values ("4.7k", "10uF", "4k7", "2R2", "1MEG", "100 mV").
 *
 * SI prefixes are case-sensitive: "m" is milli and "M" is mega. SPICE's
 * convention ("M" = milli) is deliberately NOT used for user input; the
 * netlist renderer emits plain numbers so the ambiguity never reaches ngspice.
 */

/** SI prefixes as decimal exponents (applied in decimal so 5u is exactly 5e-6). */
const PREFIXES: Record<string, number> = {
  f: -15,
  p: -12,
  n: -9,
  u: -6,
  'µ': -6,
  'μ': -6,
  m: -3,
  k: 3,
  K: 3,
  M: 6,
  meg: 6,
  MEG: 6,
  Meg: 6,
  G: 9,
  T: 12,
};

/** Unit symbols (and aliases) that may trail a value. */
const UNIT_ALIASES: Record<string, string[]> = {
  'Ω': ['Ω', 'ohm', 'ohms', 'Ohm', 'Ohms', 'R'],
  F: ['F'],
  H: ['H'],
  V: ['V'],
  A: ['A'],
  Hz: ['Hz', 'hz'],
  s: ['s', 'sec'],
  W: ['W'],
  '°': ['°', 'deg'],
  '': [],
};

export type ParseResult = { ok: true; value: number } | { ok: false; error: string };

const NUMBER_RE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(.*)$/;
/** R-notation: 4k7 = 4.7k, 2R2 = 2.2, 1M5 = 1.5M, 4u7 = 4.7u */
const RKM_RE = /^(\d+)([fpnuµμmkKMGTR])(\d+)(.*)$/;

export function parseEngineering(input: string, unit = ''): ParseResult {
  const raw = input.trim().replace(/\s+/g, '');
  if (raw.length === 0) return { ok: false, error: 'Value is empty' };
  if (raw.length > 64) return { ok: false, error: 'Value is too long' };

  const rkm = RKM_RE.exec(raw);
  if (rkm) {
    const [, intPart, letter, fracPart, tail] = rkm as unknown as [string, string, string, string, string];
    const exponent = letter === 'R' ? 0 : PREFIXES[letter];
    if (exponent === undefined) return { ok: false, error: `Unknown prefix "${letter}"` };
    return finish(scale(`${intPart}.${fracPart}`, exponent), tail, unit, input);
  }

  const m = NUMBER_RE.exec(raw);
  if (!m) return { ok: false, error: `"${input}" is not a number` };
  const mantissa = m[1]!;
  let rest = m[2] ?? '';
  let exponent = 0;
  const meg = ['meg', 'MEG', 'Meg'].find((p) => rest.startsWith(p));
  if (meg) {
    exponent = 6;
    rest = rest.slice(meg.length);
  } else {
    // Only consume a prefix when what follows is empty or the unit ("10uF").
    // Prefix letters never collide with unit symbols ("1F" = 1 farad, "1f" = femto).
    const first = rest.charAt(0);
    const prefix = PREFIXES[first];
    if (first && prefix !== undefined && isUnitText(rest.slice(1), unit)) {
      exponent = prefix;
      rest = rest.slice(1);
    }
  }
  return finish(scale(mantissa, exponent), rest, unit, input);
}

/** Applies a power-of-ten exponent in decimal, avoiding binary rounding (5u -> 5e-6 exactly). */
function scale(numberText: string, exponent: number): number {
  if (exponent === 0) return Number(numberText);
  const [base, exp = '0'] = numberText.toLowerCase().split('e') as [string, string?];
  return Number(`${base}e${Number(exp) + exponent}`);
}

function isUnitText(text: string, unit: string): boolean {
  if (text.length === 0) return true;
  const aliases = UNIT_ALIASES[unit] ?? [unit];
  return aliases.includes(text);
}

function finish(value: number, rest: string, unit: string, input: string): ParseResult {
  if (!isUnitText(rest, unit)) {
    return { ok: false, error: `Unexpected "${rest}" in "${input}"${unit ? ` (unit: ${unit})` : ''}` };
  }
  if (!Number.isFinite(value)) return { ok: false, error: `"${input}" is out of range` };
  return { ok: true, value };
}

const FORMAT_PREFIXES: [number, string][] = [
  [1e12, 'T'],
  [1e9, 'G'],
  [1e6, 'M'],
  [1e3, 'k'],
  [1, ''],
  [1e-3, 'm'],
  [1e-6, 'µ'],
  [1e-9, 'n'],
  [1e-12, 'p'],
  [1e-15, 'f'],
];

/**
 * Human-readable engineering format: 0.005 -> "5 m" + unit, 4700 -> "4.7 k".
 * Used for display only; never parsed back for computation.
 */
export function formatEngineering(value: number, unit = '', significant = 4): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return `0 ${unit}`.trim();
  const abs = Math.abs(value);
  for (const [scale, prefix] of FORMAT_PREFIXES) {
    if (abs >= scale * 0.9995) {
      const scaled = value / scale;
      return `${trimNumber(scaled, significant)} ${prefix}${unit}`.trim();
    }
  }
  return `${value.toExponential(significant - 1)} ${unit}`.trim();
}

function trimNumber(x: number, significant: number): string {
  const s = Number(x.toPrecision(significant));
  return String(s);
}
