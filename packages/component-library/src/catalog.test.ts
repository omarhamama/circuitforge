import { describe, expect, it } from 'vitest';
import { parseEngineering } from '@circuitforge/core-model';
import { checkParameterValue, library, parseErrorDetail, validateParameterValue } from './catalog';
import type { ParameterDefinition } from './types';

const param = (key: string, componentType: string): ParameterDefinition => library.require(componentType).parameters.find((p) => p.key === key)!;

/** The English parse errors, rebuilt from reason + params (as the interface's templates do). */
const PARSE_TEMPLATES: Record<string, (p: Record<string, string | number>) => string> = {
  empty: () => 'Value is empty',
  tooLong: () => 'Value is too long',
  unknownPrefix: (p) => `Unknown prefix "${p.prefix}"`,
  notNumber: (p) => `"${p.input}" is not a number`,
  unexpected: (p) => `Unexpected "${p.rest}" in "${p.input}"`,
  unexpectedUnit: (p) => `Unexpected "${p.rest}" in "${p.input}" (unit: ${p.unit})`,
  outOfRange: (p) => `"${p.input}" is out of range`,
  other: (p) => String(p.error),
};

describe('parseErrorDetail', () => {
  it.each([
    ['', 'Ω', 'empty'],
    ['9'.repeat(65), 'Ω', 'tooLong'],
    ['abc', 'Ω', 'notNumber'],
    ['4q', '', 'unexpected'],
    ['4q', 'Ω', 'unexpectedUnit'],
    ['1e999', 'V', 'outOfRange'],
  ])('classifies %j (unit %j) as %s and keeps the values it mentions', (input, unit, reason) => {
    const parsed = parseEngineering(input, unit);
    expect(parsed.ok).toBe(false);
    const error = (parsed as { error: string }).error;
    const detail = parseErrorDetail(error);
    expect(detail.reason).toBe(reason);
    expect(PARSE_TEMPLATES[detail.reason]!(detail.params)).toBe(error);
  });

  it('keeps unknown errors as they are', () => {
    expect(parseErrorDetail('Something else')).toEqual({ reason: 'other', params: { error: 'Something else' } });
    expect(parseErrorDetail('Unknown prefix "Q"')).toEqual({ reason: 'unknownPrefix', params: { prefix: 'Q' } });
  });
});

describe('checkParameterValue', () => {
  it.each([
    ['resistor', 'resistance', '-5', 'greaterThan', 'Resistance must be greater than 0'],
    ['resistor', 'resistance', '', 'required', 'Resistance is required'],
    ['resistor', 'resistance', 'abc', 'notNumber', '"abc" is not a number'],
    ['potentiometer', 'position', '2', 'atMost', 'Wiper position (0–1) must be at most 1'],
    ['and_gate', 'delay', '-1', 'atLeast', 'Propagation delay must be at least 0'],
    ['power_port', 'net', 'bad net!', 'netName', 'Net names may contain letters, digits and _ + - . / (max 48)'],
    ['resistor', 'tolerance', 'x'.repeat(300), 'tooLong', 'Value is too long'],
    ['switch_spst', 'state', 'ajar', 'chooseOne', 'Choose one of: Open, Closed'],
  ])('%s.%s = %j: %s', (type, key, raw, reason, message) => {
    const issue = checkParameterValue(param(key, type), raw);
    expect(issue?.reason).toBe(reason);
    expect(issue?.message).toBe(message);
    expect(validateParameterValue(param(key, type), raw)).toBe(message);
  });

  it('accepts valid values', () => {
    expect(checkParameterValue(param('resistance', 'resistor'), '4k7')).toBeNull();
    expect(validateParameterValue(param('state', 'switch_spst'), 'open')).toBeNull();
  });
});
