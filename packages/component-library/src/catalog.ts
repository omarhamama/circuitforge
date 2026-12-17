import { parseEngineering } from '@circuitforge/core-model';
import { BUILTIN_COMPONENTS } from './definitions';
import { DIGITAL_COMPONENTS } from './digital';
import { MCU_COMPONENTS } from './microcontrollers';
import { ANALOG_IC_COMPONENTS } from './analog-ics';
import { DEVICE_COMPONENTS } from './devices';
import { LOGIC_IC_COMPONENTS } from './logic-ics';
import type { ComponentCategory, ComponentDefinition, MessageParams, ParameterDefinition } from './types';

export class ComponentLibrary {
  private readonly byId = new Map<string, ComponentDefinition>();

  constructor(definitions: ComponentDefinition[]) {
    for (const def of definitions) {
      if (this.byId.has(def.id)) throw new Error(`Duplicate component definition id "${def.id}"`);
      this.byId.set(def.id, def);
    }
  }

  /**
   * Adds parts at run time (the open project's imported parts, in the
   * browser). Ids already known are left as they are: imported ids carry a
   * hash of their content, so the same id is the same part.
   */
  register(definitions: ComponentDefinition[]): void {
    for (const def of definitions) if (!this.byId.has(def.id)) this.byId.set(def.id, def);
  }

  get(id: string): ComponentDefinition | undefined {
    return this.byId.get(id);
  }

  require(id: string): ComponentDefinition {
    const def = this.byId.get(id);
    if (!def) throw new Error(`Unknown component type "${id}"`);
    return def;
  }

  all(): ComponentDefinition[] {
    return [...this.byId.values()];
  }

  search(options: { query?: string; category?: ComponentCategory; offset?: number; limit?: number } = {}) {
    const query = (options.query ?? '').trim().toLowerCase();
    const terms = query.split(/\s+/).filter(Boolean);
    let items = this.all().filter((d) => !options.category || d.category === options.category);
    if (terms.length > 0) {
      const scored = items
        .map((d) => ({ d, score: scoreDefinition(d, terms) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.d.name.localeCompare(b.d.name));
      items = scored.map((x) => x.d);
    }
    const offset = Math.max(0, options.offset ?? 0);
    const limit = Math.min(200, Math.max(1, options.limit ?? 50));
    return { total: items.length, items: items.slice(offset, offset + limit) };
  }
}

function scoreDefinition(def: ComponentDefinition, terms: string[]): number {
  let score = 0;
  const name = def.name.toLowerCase();
  for (const term of terms) {
    let termScore = 0;
    if (name === term) termScore = 10;
    else if (name.startsWith(term)) termScore = 6;
    else if (name.includes(term)) termScore = 4;
    if (def.keywords.some((k) => k === term)) termScore = Math.max(termScore, 5);
    else if (def.keywords.some((k) => k.includes(term))) termScore = Math.max(termScore, 2);
    if (def.referencePrefix.toLowerCase() === term) termScore = Math.max(termScore, 3);
    if (termScore === 0) return 0; // every term must match
    score += termScore;
  }
  return score;
}

export const library = new ComponentLibrary([
  ...BUILTIN_COMPONENTS,
  ...DEVICE_COMPONENTS,
  ...ANALOG_IC_COMPONENTS,
  ...DIGITAL_COMPONENTS,
  ...LOGIC_IC_COMPONENTS,
  ...MCU_COMPONENTS,
]);

export function defaultProperties(def: ComponentDefinition): Record<string, string> {
  return Object.fromEntries(def.parameters.map((p) => [p.key, p.default]));
}

/**
 * A rejected parameter value: the English message, why it was rejected and
 * the values the message mentions (for translated messages).
 */
export interface ParameterIssue {
  message: string;
  /** netName | tooLong | chooseOne | required | greaterThan | atLeast | atMost | a parse reason (parseErrorDetail) */
  reason: string;
  params: MessageParams;
}

/** Validates a parameter value; returns the problem or null. */
export function checkParameterValue(param: ParameterDefinition, raw: string): ParameterIssue | null {
  const value = raw.trim();
  const issue = (message: string, reason: string, params: MessageParams = {}): ParameterIssue => ({ message, reason, params });
  switch (param.kind) {
    case 'text':
      if (param.key === 'net' && !/^[A-Za-z0-9_+\-./]{1,48}$/.test(value)) {
        return issue('Net names may contain letters, digits and _ + - . / (max 48)', 'netName');
      }
      return value.length > 256 ? issue('Value is too long', 'tooLong') : null;
    case 'enum': {
      if (param.options?.some((o) => o.value === value)) return null;
      const options = `${param.options?.map((o) => o.label).join(', ')}`;
      return issue(`Choose one of: ${options}`, 'chooseOne', { options });
    }
    case 'quantity': {
      if (value === '') return param.optional ? null : issue(`${param.label} is required`, 'required', { label: param.label });
      const parsed = parseEngineering(value, param.unit ?? '');
      if (!parsed.ok) {
        const detail = parseErrorDetail(parsed.error);
        return issue(parsed.error, detail.reason, detail.params);
      }
      const v = parsed.value;
      if (param.min !== undefined && (param.minExclusive ? v <= param.min : v < param.min)) {
        return issue(`${param.label} must be ${param.minExclusive ? 'greater than' : 'at least'} ${param.min}`, param.minExclusive ? 'greaterThan' : 'atLeast', { label: param.label, min: param.min });
      }
      if (param.max !== undefined && v > param.max) return issue(`${param.label} must be at most ${param.max}`, 'atMost', { label: param.label, max: param.max });
      return null;
    }
  }
}

/** Validates a parameter value; returns an error message or null. */
export function validateParameterValue(param: ParameterDefinition, raw: string): string | null {
  return checkParameterValue(param, raw)?.message ?? null;
}

const PARSE_ERRORS: [RegExp, string, string[]][] = [
  [/^Value is empty$/, 'empty', []],
  [/^Value is too long$/, 'tooLong', []],
  [/^Unknown prefix "(.*)"$/s, 'unknownPrefix', ['prefix']],
  [/^"(.*)" is not a number$/s, 'notNumber', ['input']],
  [/^Unexpected "(.*)" in "(.*)" \(unit: (.*)\)$/s, 'unexpectedUnit', ['rest', 'input', 'unit']],
  [/^Unexpected "(.*)" in "(.*)"$/s, 'unexpected', ['rest', 'input']],
  [/^"(.*)" is out of range$/s, 'outOfRange', ['input']],
];

/**
 * Why parseEngineering rejected a value, from its (English) error: a reason
 * (empty, tooLong, unknownPrefix, notNumber, unexpected, unexpectedUnit,
 * outOfRange) and the values it mentions. Unrecognized errors give "other"
 * with the message as `error`.
 */
export function parseErrorDetail(error: string): { reason: string; params: MessageParams } {
  for (const [re, reason, names] of PARSE_ERRORS) {
    const m = re.exec(error);
    if (m) return { reason, params: Object.fromEntries(names.map((name, i) => [name, m[i + 1]!])) };
  }
  return { reason: 'other', params: { error } };
}

/** Display string for the instance `value` field. */
export function displayValue(def: ComponentDefinition, properties: Record<string, string>): string {
  if (!def.primaryParameter) return '';
  const param = def.parameters.find((p) => p.key === def.primaryParameter);
  const raw = properties[def.primaryParameter] ?? param?.default ?? '';
  if (!param) return raw;
  if (param.kind === 'enum') return param.options?.find((o) => o.value === raw)?.label.split(' (')[0] ?? raw;
  if (param.kind === 'quantity' && param.unit && raw && parseEngineering(raw).ok) {
    // A bare number/prefix ("1k", "5") gets its unit appended ("1kΩ", "5V").
    return `${raw}${param.unit}`;
  }
  return raw;
}
